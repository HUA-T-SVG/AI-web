'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls } from 'ai';
import type { CheckPlan, Clarification, Issue } from '@/agent/shared/schemas';
import { PHASES, type PhaseId } from '@/agent/shared/phases';
import { normalizeLlmError } from '@/agent/shared/errors';
import { buildDataSummary } from '@/agent/shared/summary';
import { buildConfirmedPlanInstruction, buildSummaryBlock, SUMMARY_CLOSE, SUMMARY_OPEN } from '@/agent/shared/prompt';
import type { Dataset, DatasetProfile, RangeRule } from '@/core';
import { Copy, Layers, ScanSearch, ShieldCheck, Sparkles } from 'lucide-react';
import { executeToolCall } from '@/ui/lib/toolExecutors';
import {
  dedupeParts,
  derivePhase,
  describeToolPart,
  presentToolError,
  findDanglingToolCalls,
  hasStuckToolCall,
  repairDanglingToolCalls,
  retryPlanFor,
} from '@/ui/lib/agentPhase';
import { useDatasetStore } from '@/ui/stores/datasetStore';
import { usePlanStore } from '@/ui/stores/planStore';
import { useProvenanceStore } from '@/ui/stores/provenanceStore';
import { activeRangeRules, useRangeRuleStore } from '@/ui/stores/rangeRuleStore';
import type { BatchPolicy } from '@/ui/lib/batchPolicy';
import { createEvidenceLedger, type EvidenceLedger } from '@/ui/lib/conclusionEvidence';
import { pendingCleaningCount, useReviewStore } from '@/ui/stores/reviewStore';
import { TOOL_INPUT_SCHEMAS } from '@/agent/shared/toolSchemas';
import type { ClarificationToolOutput } from '@/agent/shared/outbound';
import type { RecommendedChart } from '@/ui/lib/recommendedCharts';
import {
  CLARIFICATION_STEP_VIOLATION_TEXT,
  clarificationSharesStep,
  clarificationUsedInCurrentRun,
  pendingClarificationOf,
} from '@/ui/lib/clarifications';
import { ClarificationPanel } from '@/ui/components/ClarificationPanel';
import { CheckPlanPanel } from '@/ui/components/CheckPlanPanel';
import { IssueReview } from '@/ui/components/IssueReview';
import { RecommendedChartCard } from '@/ui/components/RecommendedChartCard';
import { Badge } from '@/ui/components/base/Badge';
import { Button, buttonStyles } from '@/ui/components/base/Button';
import { Notice } from '@/ui/components/base/Notice';
import { Spinner } from '@/ui/components/base/Spinner';
import { cn } from '@/ui/lib/cn';

/** 当前支持的工具。与 src/agent/toolSchemas.ts 的键一一对应。 */
const SUPPORTED_TOOLS = [
  'plan_checks',
  'run_checks',
  'describe_column',
  'submit_issue',
  'query_rules',
  'ask_clarification',
  'recommend_chart',
] as const;

const summaryCache = new WeakMap<Dataset, { fileName: string; block: string }>();
type SupportedTool = (typeof SUPPORTED_TOOLS)[number];

/** 首次进入时的意图入口：点一下填进输入框，不替用户直接发送 */
const QUICK_INTENTS = [
  { label: '全面检查', prompt: '全面检查这份数据', icon: ScanSearch, ai: false },
  { label: '缺失与重复', prompt: '重点检查缺失与重复', icon: Layers, ai: false },
  { label: '同义写法', prompt: '有没有需要归并的同义写法', icon: Copy, ai: false },
  { label: '推荐图表', prompt: '全面检查并推荐图表', icon: Sparkles, ai: true },
] as const;

function isSupportedTool(name: string): name is SupportedTool {
  return (SUPPORTED_TOOLS as readonly string[]).includes(name);
}

/**
 * 工具部分的宽松视图。
 *
 * 消息里的工具部分是按工具名区分的一个联合类型，逐个写死分支会重复三遍
 * 同样的渲染逻辑。这里只取渲染真正用到的那几个字段 —— 服务端新增工具时
 * 界面也不会因为没同步类型而崩，只是显示通用文案。
 */
interface ToolPartView {
  type: string;
  toolCallId?: string;
  state?: string;
  output?: unknown;
  errorText?: string;
}

/**
 * 渲染一段文本，并把数据摘要收进可折叠区。
 *
 * 摘要是随用户消息一起发出去的（阶段 1 的产出），但它有二十来行，
 * 默认展开会把整屏占满，用户连自己问的是什么都要翻半天才看得见。
 *
 * 收起来而不是隐藏：点开就能看到「这次到底发出去了什么」—— 只有行列数、
 * 缺失率、取值范围这类统计量，没有一条原始记录。这既是隐私承诺的证据，
 * 也是演示时最有说服力的一处。
 */
function TextPart({ text, onDark = false }: { text: string; onDark?: boolean }) {
  const start = text.indexOf(SUMMARY_OPEN);
  const end = text.indexOf(SUMMARY_CLOSE);

  if (start === -1 || end === -1) {
    return (
      <p className={cn('whitespace-pre-wrap text-sm leading-relaxed', onDark ? 'text-white' : 'text-ink')}>
        {text}
      </p>
    );
  }

  const question = text.slice(0, start).trim();
  const block = text.slice(start, end + SUMMARY_CLOSE.length);

  return (
    <>
      <p className={cn('whitespace-pre-wrap text-sm leading-relaxed', onDark ? 'text-white' : 'text-ink')}>
        {question}
      </p>
      <details
        className={cn(
          'mt-2 rounded-2xl px-3 py-2',
          onDark ? 'border border-white/10 bg-white/[0.06]' : 'border border-line bg-canvas/60',
        )}
      >
        <summary
          className={cn(
            'cursor-pointer text-[11px] max-md:min-h-11',
            onDark ? 'text-white/60' : 'text-ink-muted',
          )}
        >
          本次发给模型的摘要（只有统计量，个人标识字段原文已隐藏）
        </summary>
        <pre
          className={cn(
            'mt-2 overflow-x-auto whitespace-pre-wrap font-sans text-[11px] leading-relaxed',
            onDark ? 'text-white/55' : 'text-ink-muted',
          )}
        >
          {block}
        </pre>
      </details>
    </>
  );
}

function SummaryPreview({ summaryPreview }: { summaryPreview: string }) {
  return (
    <details className="rounded-2xl border border-line bg-canvas/60 px-3.5 py-2.5">
      <summary className="cursor-pointer text-[11px] font-medium text-ink max-md:min-h-11">
        本次会发送的摘要（只有统计量，不含行级记录）
      </summary>
      <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">
        包含列名、类型、缺失率、唯一值数与普通类别列取值（最多 20 项/列）；姓名、学号、联系方式等疑似个人信息字段只发取值个数，原文不出本机。
      </p>
      <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap text-[11px] leading-relaxed text-ink-muted">
        {summaryPreview}
      </pre>
    </details>
  );
}

function AnalysisStepper({ phaseIndex, busy }: { phaseIndex: number; busy: boolean }) {
  return (
    <div className="overflow-x-auto pb-1">
      <ol className="relative grid min-w-[620px] grid-cols-6" aria-label="分析步骤">
        <span
          className="pointer-events-none absolute left-[5px] right-[5px] top-[5px] h-px bg-line"
          aria-hidden="true"
        />
        <span
          className="pointer-events-none absolute left-[5px] top-[5px] h-px bg-[#8e887e]"
          style={{ width: `${(phaseIndex / (PHASES.length - 1)) * 100}%` }}
          aria-hidden="true"
        />
        {PHASES.map((item, index) => {
          const state = index < phaseIndex ? 'done' : index === phaseIndex ? 'active' : 'pending';
          return (
            <li
              key={item.id}
              aria-current={state === 'active' ? 'step' : undefined}
              className="relative z-10 flex min-w-0 flex-col gap-2 pr-2"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'h-[11px] w-[11px] rounded-full border',
                  state === 'done'
                    ? 'border-brand-600 bg-brand-600'
                    : state === 'active'
                      ? 'border-ai-500 bg-ai-500 shadow-[0_0_0_3px_#f6f4f0,0_0_0_6px_rgba(255,105,0,0.12)]'
                      : 'border-line-strong bg-canvas shadow-[0_0_0_3px_#f6f4f0]',
                  busy && state === 'active' ? 'animate-pulse' : '',
                )}
              />
              <span
                className={cn(
                  'truncate text-[11px] leading-none',
                  state === 'active'
                    ? 'font-semibold text-ink'
                    : state === 'done'
                      ? 'text-ink-muted'
                      : 'text-ink-muted',
                )}
              >
                {item.label}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ToolPart({
  part,
  waiting,
  chart,
}: {
  part: ToolPartView;
  waiting?: boolean;
  chart?: RecommendedChart;
}) {
  const label = describeToolPart(part.type);

  if (part.type === 'tool-recommend_chart' && part.state === 'output-available') {
    return chart ? (
      <RecommendedChartCard chart={chart} />
    ) : (
      <p className="rounded-2xl bg-canvas px-3.5 py-2.5 text-xs text-ink-muted">
        图表数据只保留在当前浏览器会话中；请让 AI 重新推荐一次。
      </p>
    );
  }

  // 提交问题这一项要说清提交的是哪条问题。三张一模一样的「提交问题清单 · 完成」
  // 卡片等于什么都没说，用户不知道刚才发生了什么
  const submittedTitle =
    part.type === 'tool-submit_issue' &&
    typeof part.output === 'object' &&
    part.output !== null &&
    'title' in part.output
      ? String((part.output as { title: unknown }).title)
      : null;

  switch (part.state) {
    case 'input-streaming':
      return (
        <p className="flex w-fit items-center gap-2 rounded-full bg-canvas/70 px-3 py-1.5 text-[11px] text-ink-muted">
          <Spinner />
          {label}…
        </p>
      );
    case 'input-available':
      // 追问的 input-available 是暂停点，等的是人不是机器 —— 转圈会让用户
      // 以为是程序在忙，而实际上界面在等他输入
      if (part.type === 'tool-ask_clarification' || waiting) {
        return (
          <p className="w-fit rounded-full bg-ai-50 px-3 py-1.5 text-[11px] text-ai-800">
            {label} · 已向你提问，等待回答
          </p>
        );
      }
      return (
        <p className="flex w-fit items-center gap-2 rounded-full bg-canvas/70 px-3 py-1.5 text-[11px] text-ink-muted">
          <Spinner />
          {label}…
        </p>
      );
    case 'output-available': {
      const count =
        typeof part.output === 'object' && part.output !== null && 'count' in part.output
          ? (part.output as { count: number }).count
          : null;
      return (
        <p className="w-fit rounded-full bg-canvas/70 px-3 py-1.5 text-[11px] text-ink-muted">
          {label} · 完成
          {count === null ? '' : `，发现 ${count} 条问题`}
          {submittedTitle === null ? '' : `：${submittedTitle}`}
        </p>
      );
    }
    case 'output-error': {
      const error = presentToolError(part.errorText);
      // 模型填错参数被执行器拦下 ≠ 产品失败：这类错误下一轮会自动纠正。
      // 标成红色失败会让用户以为程序坏了（线上冒烟里出现过）。
      if (error.kind === 'recoverable') {
        return (
          <p
            data-testid="tool-error-recoverable"
            className="rounded-2xl border border-warning-200/70 bg-warning-50 px-3.5 py-2.5 text-xs leading-relaxed text-warning-700"
          >
            {label} · 已拦截（参数不合法，模型会自动纠正）：{error.detail}
          </p>
        );
      }
      return (
        <p
          role="alert"
          className="rounded-2xl border border-danger-200/70 bg-danger-50 px-3.5 py-2.5 text-xs leading-relaxed text-danger-700"
        >
          {label} · 失败：{error.detail}
        </p>
      );
    }
    case 'output-denied':
      return (
        <p className="rounded-2xl border border-warning-200/70 bg-warning-50 px-3.5 py-2.5 text-xs text-warning-700">
          {label} · 已拒绝执行
        </p>
      );
    default:
      return (
        <p className="flex w-fit items-center gap-2 rounded-full bg-canvas/70 px-3 py-1.5 text-[11px] text-ink-muted">
          <Spinner />
          {label}…
        </p>
      );
  }
}

export function AgentPanel() {
  const [input, setInput] = useState('');
  const [recommendedCharts, setRecommendedCharts] = useState<Record<string, RecommendedChart>>({});
  const [decisionQuestions, setDecisionQuestions] = useState<ReadonlyMap<string, Clarification>>(() => new Map());
  /** 追问里确认口径后的成功提示：告诉用户「口径已存、已用新口径重开一轮」 */
  const [policyNotice, setPolicyNotice] = useState('');
  // 停止是用户主动的动作，不是失败。单独记一笔，界面才能说「停在哪儿」而不是
  // 摆一个不动的界面让用户猜；下一次发送时清掉
  const [stopped, setStopped] = useState(false);
  const parseResult = useDatasetStore((state) => state.parseResult);
  const dataVersion = useDatasetStore((state) => state.dataVersion);
  const ruleMap = useRangeRuleStore((state) => state.rules);
  const dictionaryCodes = useRangeRuleStore((state) => state.dictionaryCodes);
  const workingDataset = useDatasetStore((state) => state.workingDataset);
  const workingProfile = useDatasetStore((state) => state.workingProfile);
  /**
   * AI 分析使用的数据快照。
   *
   * **必须是工作数据，不是最初导入的 `parseResult.dataset`**：清洗之后工作数据
   * 已经变了，若还拿原始数据分析，结论说的是旧数据、却按当前 dataVersion 记成
   * 「当前版本的结论」—— 版本保护就失效了。
   *
   * 快照在**本轮开始那一刻**固定：分析过程中即使页面状态变化，本轮所有工具调用
   * 仍对同一份数据执行，结论与 `beginRun` 记录的版本严格对应。
   */
  const analysisData: Dataset | null = workingDataset ?? parseResult?.dataset ?? null;
  const analysisProfile: DatasetProfile | null = workingProfile;
  const sourceFileName = parseResult?.meta.fileName ?? '当前数据.csv';
  const runSnapshotRef = useRef<{
    dataset: Dataset;
    profile: DatasetProfile;
    rangeRules: readonly RangeRule[];
    ruleMap: typeof ruleMap;
    dictionaryCodes: typeof dictionaryCodes;
    policy: BatchPolicy;
    evidence: EvidenceLedger;
    unresolved: Set<string>[];
    version: number;
  } | null>(null);

  const captureRunSnapshot = () => {
    if (analysisData === null || analysisProfile === null) return null;
    const { rules, dictionaryCodes: codes } = useRangeRuleStore.getState();
    const snapshot = {
      dataset: analysisData,
      profile: analysisProfile,
      rangeRules: activeRangeRules(),
      ruleMap: rules,
      dictionaryCodes: codes,
      policy: { rules, codes },
      evidence: createEvidenceLedger({ rules, codes }),
      unresolved: [],
      version: dataVersion,
    };
    runSnapshotRef.current = snapshot;
    return snapshot;
  };

  const isCurrentRun = (snapshot: NonNullable<typeof runSnapshotRef.current>) => {
    const state = useDatasetStore.getState();
    const policy = useRangeRuleStore.getState();
    return runSnapshotRef.current === snapshot && state.dataVersion === snapshot.version &&
      state.workingDataset === snapshot.dataset &&
      policy.rules === snapshot.policy.rules && policy.dictionaryCodes === snapshot.policy.codes;
  };
  const currentRunSnapshot = () => {
    const snapshot = runSnapshotRef.current;
    return snapshot && isCurrentRun(snapshot) ? snapshot : null;
  };

  useEffect(() => () => {
    runSnapshotRef.current = null;
    usePlanStore.getState().reset();
  }, []);

  const addIssue = useReviewStore((state) => state.addIssue);
  const reviewCount = useReviewStore((state) => state.items.length);
  const executedVersion = useReviewStore((state) => state.executedVersion);
  const pendingReviewCount = useReviewStore(
    (state) => pendingCleaningCount(state.items, state.clarificationHolds),
  );
  // 计划就绪 / 结论就绪时，用户在页面底部看不到变化。给一个带定位按钮的提示条，
  // 省得「分析完了吗、该点哪里」靠猜。
  const plan = usePlanStore((state) => state.plan);
  const planVersion = usePlanStore((state) => state.dataVersion);
  const planApproved = usePlanStore((state) => state.approvedChecks !== null);
  const planReady = plan !== null && planVersion === dataVersion && !planApproved;
  const scrollToTestId = (testId: string) => {
    document.querySelector(`[data-testid="${testId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  const runRuleMap = useReviewStore((state) => state.runRuleMap);
  const runDictionaryCodes = useReviewStore((state) => state.runDictionaryCodes);
  const rulesChanged = (runRuleMap !== null && runRuleMap !== ruleMap) ||
    (runDictionaryCodes !== null && runDictionaryCodes !== dictionaryCodes);
  const appliedSteps = useProvenanceStore((state) => state.steps.length);
  const dataChanged = useProvenanceStore(
    (state) => state.current !== null && state.original !== null && state.current !== state.original,
  );

  // 刻意不写 useChat<AgentUIMessage>：AI SDK 把 execute-less 工具的 UI 输出
  // 类型推导成 never，参数化之后 addToolOutput 传任何输出都通不过类型检查
  // （官方对客户端工具的示例同样不参数化）。这一层的类型收益也有限 ——
  // 工具输入本来就要经过 executeToolCall 的运行时校验，那才是真正的把关。
  const { messages, sendMessage, setMessages, addToolOutput, status, error, regenerate, stop } =
    useChat({
      transport: new DefaultChatTransport({ api: '/api/agent' }),
      // 工具结果回填齐了自动续跑下一轮。循环靠这个推进 ——
      // 所以用户不需要点「继续」，点了反而会插进一条多余的消息
      sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,

      async onToolCall({ toolCall }) {
        // 下面的早退**都必须回填结果**，一个都不能静默返回：
        // sendAutomaticallyWhen 要等每个工具调用都有结果才会续跑，
        // 少回填一个，整轮就停在那里，用户看到一个再也不动的界面。
        if (toolCall.dynamic) {
          addToolOutput({
            tool: toolCall.toolName,
            toolCallId: toolCall.toolCallId,
            state: 'output-error',
            errorText: `界面无法执行动态工具「${toolCall.toolName}」——它的输入形状在编译期不可知。请改用已登记的检查工具。`,
          });
          return;
        }

        const snapshot = currentRunSnapshot();
        if (snapshot === null) {
          // 数据只在内存 store 里，刷新页面就没了。这时不能静默停住：
          // 要说清是数据没了，而不是程序坏了
          addToolOutput({
            tool: toolCall.toolName,
            toolCallId: toolCall.toolCallId,
            state: 'output-error',
            errorText:
              '本轮分析对应的数据已失效，请基于当前数据重新开始分析。',
          });
          return;
        }

        const toolName = toolCall.toolName;
        if (!isSupportedTool(toolName)) {
          // 服务端加了新工具但界面没跟上时，回填一句可读的失败，
          // 而不是让会话停在这里等一个永远不会来的结果
          addToolOutput({
            tool: toolName,
            toolCallId: toolCall.toolCallId,
            state: 'output-error',
            errorText: `界面还不认识工具「${toolName}」，本次调用已跳过。`,
          });
          return;
        }

        if (toolName === 'ask_clarification') {
          // 追问是唯一的第三类工具：不执行计算、不产生业务结果，只把这一次
          // 工具调用变成界面的暂停点。**刻意不回填** —— 回填了 SDK 就会自动
          // 续跑，用户根本来不及回答。
          const parsed = TOOL_INPUT_SCHEMAS.ask_clarification.safeParse(toolCall.input);
          if (!parsed.success) {
            addToolOutput({
              tool: toolName,
              toolCallId: toolCall.toolCallId,
              state: 'output-error',
              errorText:
                '追问的格式不对：请按 1–3 个问题、每题 ≤120 字、选项 ≤6 个重新调用，或直接用现有信息继续。',
            });
            return;
          }
          if (clarificationUsedInCurrentRun(messages)) {
            addToolOutput({
              tool: toolName,
              toolCallId: toolCall.toolCallId,
              state: 'output-error',
              errorText:
                '本轮已经追问过一次了。请按现有信息继续分析，并把受影响的结论 confidence 调低。',
            });
            return;
          }
          return; // 暂停点：等 submitClarification 用 tool-result 回填
        }

        const planState = usePlanStore.getState();
        const result = await executeToolCall(toolName, toolCall.input, {
          // 工具执行也用本轮快照：不能摘要说清洗后的数据、检查却跑原始数据
          dataset: snapshot.dataset,
          profile: snapshot.profile,
          rangeRules: snapshot.rangeRules,
          batchPolicy: snapshot.policy,
          awaitingPolicy: (columns) => snapshot.unresolved.some((held) =>
            held.size === 0 || columns.length === 0 || columns.some((column) => held.has(column))),
          evidence: snapshot.evidence,
          approvedChecks: planState.dataVersion === snapshot.version ? planState.approvedChecks ?? [] : [],
          // 用 getState 取当下的审阅条数：同一回合内连续调用时，render 闭包里的
          // reviewCount 可能还没更新，读 store 才能保证「第 9 条」当场被拦下
          submittedIssueCount: useReviewStore.getState().items.length,
        });

        if (runSnapshotRef.current !== snapshot) return;
        if (!isCurrentRun(snapshot)) {
          addToolOutput({
            tool: toolName, toolCallId: toolCall.toolCallId, state: 'output-error',
            errorText: '本轮分析对应的数据已失效，请基于当前数据重新开始分析。',
          });
          return;
        }

        if (result.ok) {
          if (toolName === 'submit_issue') {
            // 阶段 4 的结论在这里落到审阅列表上。转型是安全的：
            // toolExecutors 已经用 issueSchema 校验过这条数据
            const issue = result.output as Issue;
            addIssue(issue, snapshot.evidence.resolve(issue));
            if (issue.disposition === 'needs_clarification') {
              snapshot.unresolved.push(new Set(issue.columns));
              if (issue.clarification && !clarificationUsedInCurrentRun(messages)) {
                const { clarification } = issue;
                setDecisionQuestions((previous) => new Map(previous).set(toolCall.toolCallId, clarification));
                return; // 用户回答或跳过后再回填，和 ask_clarification 共用面板与预算。
              }
            }
          }
          if (toolName === 'plan_checks') {
            usePlanStore.getState().setPlan(result.output as CheckPlan, snapshot.version);
          }
          if (toolName === 'recommend_chart' && result.chart) {
            // 图表数值只保存在当前浏览器会话里，不回填给模型；
            // 同一个 toolCallId 下次渲染时用这份模型重画。
            const chart = result.chart;
            setRecommendedCharts((previous) => ({ ...previous, [toolCall.toolCallId]: chart }));
          }

          // 不 await：await 会和 sendAutomaticallyWhen 抢同一个时机，
          // 容易卡住整个会话
          const output = toolName === 'submit_issue'
            ? { title: (result.output as Issue).title,
              disposition: (result.output as Issue).disposition, submitted: true } : result.output;
          addToolOutput({
            tool: toolName,
            toolCallId: toolCall.toolCallId,
            output,
          });
          return;
        }

        // 失败也必须回填。不回填的话，会话会永远停在「等待工具结果」，
        // 用户看到的是一个再也不会动的界面
        addToolOutput({
          tool: toolName,
          toolCallId: toolCall.toolCallId,
          state: 'output-error',
          errorText: result.error,
        });
      },
    });

  const derived = derivePhase(messages);
  const busy = status === 'submitted' || status === 'streaming';
  // 审阅与执行发生在会话结束之后，derivePhase 看不到这两步 —— 用两个 store 的
  // 事实把它补上：有当前一轮的建议就进入「人工确认」，已执行完的批次才到「执行与留痕」。
  // 清洗后重新分析时 beginRun 会清空 executedVersion；上一轮的 appliedSteps 不能压住
  // 新一轮的待确认 / 待核对结论。
  const openReview = reviewCount > 0 && executedVersion === null;
  const batchApplied = executedVersion !== null || appliedSteps > 0;
  const activePhase: PhaseId = openReview ? 'review' : busy ? derived : batchApplied ? 'apply' : derived;
  const phaseIndex = Math.max(
    0,
    PHASES.findIndex((item) => item.id === activePhase),
  );
  const currentPhase = PHASES.find((item) => item.id === activePhase);
  const llmError = error ? normalizeLlmError(error) : null;
  // 断在哪一步只有消息说得清，所以每次渲染现算；没有可续跑的环节时给 null
  const retryPlan = retryPlanFor(messages);

  // 追问的暂停点也从消息派生，不新增 store：与阶段同一个理由。
  // `awaitingAnswer` 才代表「等的是人」—— status 在这里回的是 ready，
  // 不能拿它当暂停判据，否则界面会以为自己没在等谁。
  const pendingClarification = rulesChanged ? null : pendingClarificationOf(messages, decisionQuestions);
  const awaitingAnswer = pendingClarification !== null && !busy;

  // 模型没守住「追问必须单独占一步」时，把整步拒掉让它重来。Prompt 只是提示，
  // 这一条才是真正的约束；回填 output-error 后 SDK 会续跑，模型收到原因自纠。
  useEffect(() => {
    if (busy || pendingClarification === null || !clarificationSharesStep(messages, pendingClarification)) return;
    void addToolOutput({
      tool: pendingClarification.tool,
      toolCallId: pendingClarification.toolCallId,
      state: 'output-error',
      errorText: CLARIFICATION_STEP_VIOLATION_TEXT,
    });
  }, [busy, pendingClarification, messages, addToolOutput]);

  const submitClarification = (output: ClarificationToolOutput) => {
    if (pendingClarification === null || currentRunSnapshot() === null) return;
    // 回填 tool-result 是唯一的续跑方式：SDK 的 sendAutomaticallyWhen 靠它判断
    void addToolOutput({
      tool: pendingClarification.tool,
      toolCallId: pendingClarification.toolCallId,
      output: pendingClarification.tool === 'submit_issue' ? {
        disposition: 'needs_clarification', clarificationResult: output,
        note: '该字段本轮仍保留为待核对。可继续检查其他字段；先更新本批口径并重新分析，方可建议清洗该字段。',
      } : output,
    });
  };

  const stopAnalysis = () => {
    void stop();
    // 停止是用户主动的，不是失败：已经产生的记录和结论都不清，
    // 只说一句「停在这儿」，免得那个不再变化的界面看起来像坏了
    setStopped(true);
  };

  /**
   * 发送前把「有调用、没结果」的工具部分补成可读的失败结果。
   *
   * 为什么必须有这一步：流在工具调用之后中断时，助手消息里留下 tool-call 却没有
   * tool-result。此时直接 sendMessage，AI SDK 在转换历史消息时会抛
   * `MissingToolResultsError`（界面上就是「Tool results are missing…」），
   * 模型根本没被调用。用户以为是模型坏了，其实是上一次中断留下的半条记录。
   *
   * 补成 output-error 而不是删掉：既让历史消息合法，也如实告诉用户/模型
   * 「这一步没跑完」。`setMessages` 是同步写 chat 状态，紧接着 sendMessage
   * 读到的就是修好的历史，不需要等 React 渲染。
   */
  const sendWithRepair = (text: string) => {
    if (findDanglingToolCalls(messages).length > 0) {
      setMessages((previous) => repairDanglingToolCalls(previous));
    }
    sendMessage({ text });
  };

  const retryFailedStep = () => {
    if (!retryPlan) return;
    // 同理：等待追问回答时不允许续跑，否则那条答复永远回填不上
    if (awaitingAnswer) return;
    if (currentRunSnapshot() === null) return;
    setStopped(false);
    // 发一条续跑指令，而不是 regenerate：那会把上一轮从头再跑一遍，
    // 已经拿到的检查结果和列画像就白费了
    sendWithRepair(retryPlan.instruction);
  };

  // 客户端工具的结果回来时，SDK 会自动续跑下一步。用户按了停止之后，
  // 这个续跑不是他要的 —— 再停一次，别让界面自己又跑起来。
  // 只有停止之后才拦：正常流程里状态同样会短暂变成 submitted / streaming
  useEffect(() => {
    if (stopped && (status === 'submitted' || status === 'streaming')) void stop();
  }, [stopped, status, stop]);
  // 启动前让用户看清「将要发送什么」：摘要按当前数据实时生成，不等到点下去才出现
  const summaryPreview = useMemo(() => {
    if (analysisData === null || analysisProfile === null) return null;
    const cached = summaryCache.get(analysisData);
    if (cached?.fileName === sourceFileName) return cached.block;
    const block = buildSummaryBlock(
      buildDataSummary({
        dataset: analysisData,
        profile: analysisProfile,
        fileName: sourceFileName,
      }),
    );
    summaryCache.set(analysisData, { fileName: sourceFileName, block });
    return block;
  }, [analysisData, analysisProfile, sourceFileName]);

  /**
   * 用当前数据与口径开一轮全新的分析。
   *
   * 抽成函数是为了让「追问里确认口径」也能复用同一条路径：口径一旦变化，
   * 旧快照与旧结论必须整体作废，不能把新口径塞进正在进行的这一轮。
   */
  const startNewAnalysis = (text: string): boolean => {
    if (summaryPreview === null) return false;
    const snapshot = captureRunSnapshot();
    if (snapshot === null) return false;
    setDecisionQuestions(new Map());
    useReviewStore.getState().beginRun(snapshot.version, snapshot.ruleMap, snapshot.dictionaryCodes);
    usePlanStore.getState().reset();
    setStopped(false);
    setPolicyNotice('');
    sendWithRepair(`${text}\n\n${summaryPreview}`);
    return true;
  };

  /**
   * 把「疑似缺失码」的追问答案直接确认为本批口径，并用新口径重开一轮。
   *
   * 只写口径与依据，不改数据；写完后必须重新分析——当前这一轮的快照是在口径
   * 确认之前冻结的，沿用只会继续显示「待核对」。
   */
  const confirmPolicyAndRestart = (choice: 'missing' | 'valid', note: string) => {
    const pending = pendingClarification;
    if (!pending?.policyContext) return;
    const { column, code } = pending.policyContext;
    const quote = note.length > 0
      ? note
      : `用户在追问中确认「${column}」的「${code}」为${choice === 'missing' ? '缺失占位码' : '有效值'}`;
    useRangeRuleStore.getState().saveDictionaryCodes([{
      column,
      code,
      quote,
      ...(choice === 'valid' ? { kind: 'valid' as const } : {}),
    }]);
    const started = startNewAnalysis(
      `本批口径已确认：「${column}」的「${code}」按${choice === 'missing' ? '缺失占位码' : '有效值'}处理。` +
      '请按当前已确认口径重新检查，重点核对这一列。',
    );
    setPolicyNotice(started
      ? `已确认本批口径并重新分析：「${column}」的「${code}」= ${choice === 'missing' ? '缺失占位码' : '有效值'}。`
      : '口径已保存；当前无法自动重新分析，请手动点「开始分析」。');
  };

  /** 审阅列表没有可执行建议时的出路：按当前口径重新要一条可试算的清洗建议。 */
  const requestCleaningSuggestion = () => {
    if (busy || awaitingAnswer) return;
    const started = startNewAnalysis(
      '请针对当前数据中已发现的「值域/缺失占位码」类问题重新给出可执行清洗建议：' +
      '先调用 run_checks（值域/缺失检查）拿到本轮 evidenceId，再调用 submit_issue 提交一条 propose_cleaning，' +
      '必须带 checkEvidenceId 与 suggestion；若涉及本批已确认的缺失码，填写 comparisonCode。' +
      '不要提交 needs_clarification，也不要重复已提交的结论。',
    );
    if (started) setPolicyNotice('已重新发起分析：先确认检查计划，再看新的清洗建议。');
  };
  const submitInput = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = input.trim();
    // 等待追问回答时禁发：用户一旦发出新消息，tool-result 就回填不上，
    // 追问会作废，还会留下半条历史
    if (!text || busy || awaitingAnswer) return;
    if (!startNewAnalysis(text)) return;
    setInput('');
  };

  // 状态徽章与步骤条是两回事：步骤条说「走到哪」，徽章说「现在能不能等人」。
  // 失败、等待人工确认、等待追问回答、刚打开还没开始，这几种状态必须各说各的，
  // 不能都叫「待开始」。
  const phaseBadge = awaitingAnswer
    ? { tone: 'medium' as const, text: '等待你回答' }
    : error
      ? { tone: 'high' as const, text: '失败' }
      : busy
        ? { tone: 'ai' as const, text: '进行中' }
        : activePhase === 'apply'
          ? { tone: 'success' as const, text: '已完成' }
          : activePhase === 'review'
            ? pendingReviewCount > 0
              ? { tone: 'medium' as const, text: '等待人工确认' }
              : { tone: 'neutral' as const, text: '待查看' }
            : messages.length === 0
              ? { tone: 'neutral' as const, text: '待开始' }
              : { tone: 'ai' as const, text: '进行中' };

  const showHero = messages.length === 0 && reviewCount === 0 && appliedSteps === 0 && !error && !stopped && !busy;

  const analysisHeadline = awaitingAnswer
    ? { before: 'AI 想先确认', count: null as number | null, after: '一件事。', description: '请先回答下方的问题，分析会接着往下走。' }
    : error
      ? { before: '分析中断了', count: null as number | null, after: '可以接着跑。', description: '已经产生的记录不会丢；在下方重新试一次即可。' }
      : stopped
        ? { before: '分析停在半路', count: null as number | null, after: '记录都还在。', description: '停在这一步之前产生的记录与结论都保留着。' }
        : busy
          ? { before: '正在检查这份数据', count: null as number | null, after: '。', description: 'AI 只读统计摘要，检查在你的浏览器里完成。' }
          : planReady
            ? { before: '计划已就绪，', count: null as number | null, after: '等你确认。', description: '确认后，AI 只能执行你勾选的检查项和字段。' }
            : pendingReviewCount > 0
              ? {
                  before: '检查完成，发现 ',
                  count: reviewCount,
                  after: ' 个问题。',
                  description: `其中 ${pendingReviewCount} 条清洗建议待确认；逐条处理后再执行。`,
                }
              : openReview
                ? { before: '本轮结论已生成', count: null as number | null, after: '，等你查看。', description: '没有待确认的清洗建议；人工核对与已处理的结论都在下方。' }
                : appliedSteps > 0
                  ? {
                      before: dataChanged ? '清洗已执行' : '处理动作已记录',
                      count: null as number | null,
                      after: '，可以去看报告了。',
                      description: dataChanged
                        ? '报告、脚本和留痕由同一次清洗生成。'
                        : '数据没有实际改动；报告与留痕仍会保留这轮决定。',
                    }
                  : reviewCount > 0
                    ? { before: '本轮结论已生成', count: null as number | null, after: '，等你查看。', description: '没有待确认的清洗建议；人工核对与已处理的结论都在下方。' }
                    : { before: '这份数据，继续往下看', count: null as number | null, after: '。', description: 'AI 已在浏览器内读完统计摘要。' };

  const railNext: {
    title: string;
    description: string;
    label: string | null;
    scrollTo?: string;
    href?: string;
  } = awaitingAnswer
    ? { title: '回答 AI 的追问', description: '回答或跳过之后，分析会自动继续；回答不会进留痕。', label: '查看追问', scrollTo: 'clarification-panel' }
    : planReady
      ? { title: '确认检查计划', description: '确认后，AI 只能执行你勾选的检查项与字段。', label: '确认计划', scrollTo: 'check-plan-panel' }
      : busy
        ? { title: '等 AI 完成这一步', description: '分析在浏览器内进行；完成后会自动继续。', label: null }
        : error
          ? { title: '接着上次的进度跑', description: '已经产生的记录不会丢；重试会从断点继续。', label: null }
          : pendingReviewCount > 0
            ? { title: '逐条确认结论', description: `${pendingReviewCount} 条清洗建议待确认；接受、修改或拒绝后再执行清洗。`, label: `确认 ${pendingReviewCount} 条问题`, scrollTo: 'issue-review' }
            : openReview
              ? { title: '查看审阅与执行', description: '结论已生成；人工核对与执行都在下方，处理完即可导出。', label: '查看审阅', scrollTo: 'issue-review' }
              : appliedSteps > 0
                ? {
                    title: '查看报告与导出',
                    description: dataChanged
                      ? '清洗已执行，报告与留痕已按当前版本生成。'
                      : '处理动作已记录；数据没有实际改动，报告与留痕仍可查看。',
                    label: '去报告与导出',
                    href: '/export',
                  }
                : reviewCount > 0
                  ? { title: '查看审阅与执行', description: '结论已生成；人工核对与执行都在下方，处理完即可导出。', label: '查看审阅', scrollTo: 'issue-review' }
                  : { title: '继续提问', description: '需要进一步核对时，在下方继续输入。', label: null };

  const hasNotices =
    rulesChanged || policyNotice !== '' || planReady || (analysisData !== null && analysisProfile === null);

  const noticeStack = hasNotices ? (
    <div className="mb-4 space-y-3">
      {rulesChanged ? (
        <Notice tone="warning">适用范围已改动。请重新开始分析，以使用当前规则。</Notice>
      ) : null}
      {policyNotice ? (
        <Notice tone="success" testId="policy-confirmed-notice">{policyNotice}</Notice>
      ) : null}
      {planReady ? (
        <Notice tone="info" testId="plan-ready-hint">
          <span className="flex flex-wrap items-center gap-2">
            检查计划已就绪，等待你确认。
            <Button size="sm" variant="secondary" onClick={() => scrollToTestId('check-plan-panel')}>
              去确认计划
            </Button>
          </span>
        </Notice>
      ) : null}
      {analysisData !== null && analysisProfile === null ? (
        <Notice tone="info" testId="analysis-profile-pending">
          正在按数据版本 v{dataVersion} 重新计算画像与检查，完成后才能开始分析。
        </Notice>
      ) : null}
    </div>
  ) : null;

  const composerForm = (
    <form
      onSubmit={submitInput}
      className={cn(showHero ? 'flex flex-col gap-3 sm:flex-row sm:items-center' : 'flex items-center gap-2')}
    >
      <label className="sr-only" htmlFor="agent-input">
        想了解这份数据的什么
      </label>
      <input
        id="agent-input"
        value={input}
        onChange={(event) => setInput(event.target.value)}
        disabled={awaitingAnswer}
        placeholder="这份数据，有什么问题？"
        className={cn(
          'min-w-0 flex-1 bg-transparent px-1 text-ink outline-none placeholder:text-ink-muted focus:outline-none max-md:min-h-11',
          showHero ? 'h-12 text-[18px]' : 'h-11 text-sm',
        )}
      />
      <Button
        type="submit"
        variant="ai"
        size={showHero ? 'lg' : 'md'}
        disabled={busy || awaitingAnswer || input.trim() === '' || analysisProfile === null}
        className={showHero ? 'h-12 shrink-0 px-6' : 'h-11 shrink-0 px-5 text-[13px]'}
      >
        {busy ? '分析中…' : '开始分析'}
      </Button>
      {/* 长分析可能跑几十秒，用户得能中途叫停；停在哪儿由下面的说明交代，
          按钮本身不改变「开始分析 / 分析中…」这套已有行为 */}
      {busy ? (
        <Button
          type="button"
          size={showHero ? 'lg' : 'md'}
          variant="secondary"
          className={showHero ? 'h-12 shrink-0 px-6' : 'h-11 shrink-0 px-5 text-[13px]'}
          onClick={stopAnalysis}
        >
          停止分析
        </Button>
      ) : null}
    </form>
  );

  return (
    <>
      {showHero ? (
        <section
          aria-labelledby="analysis-hero-title"
          className="flex min-h-[calc(100vh-190px)] flex-col pb-6 pt-8 sm:pt-12"
        >
          <h1
            id="analysis-hero-title"
            className="text-[40px] font-semibold leading-[1.15] tracking-[-0.045em] text-ink sm:text-[56px]"
          >
             先检查，再下结论<span className="text-ai-700">。</span>
          </h1>
          <p className="mt-4 max-w-[560px] text-[15px] leading-[1.8] text-ink-muted">
            原始数据不会上传。AI 只读统计摘要，检查在你的浏览器里完成。
          </p>

          {noticeStack}

          <div className="mt-8 max-w-[940px] rounded-[28px] bg-surface p-5 shadow-[0_30px_80px_rgba(20,20,20,0.085),0_0_0_1px_rgba(20,20,20,0.035)] sm:p-6">
            {composerForm}
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/80 pt-3.5 text-[11px] text-ink-muted">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                原始数据不出本机
              </span>
              <span aria-hidden="true">·</span>
              <span>AI 只读统计摘要</span>
            </div>
            {summaryPreview !== null ? (
              <div className="mt-3">
                <SummaryPreview summaryPreview={summaryPreview} />
              </div>
            ) : null}
          </div>

          <div className="mt-5 flex max-w-[940px] flex-wrap items-center gap-2">
            <span className="mr-1 text-[11.5px] text-ink-muted">可以这样开始</span>
            {QUICK_INTENTS.map((intent) => {
              const Icon = intent.icon;
              return (
                <button
                  key={intent.prompt}
                  type="button"
                  onClick={() => setInput(intent.prompt)}
                  className={cn(
                    'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs transition-colors max-md:min-h-11',
                    intent.ai
                      ? 'border-ai-200 bg-ai-50 text-ai-800 hover:bg-ai-100'
                      : 'border-line bg-surface/80 text-ink hover:bg-[#faf8f5]',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {intent.label}
                </button>
              );
            })}
          </div>

          <div className="mt-auto max-w-[940px] pt-10">
            <AnalysisStepper phaseIndex={phaseIndex} busy={busy} />
            <p className="mt-4 text-[11px] text-ink-muted">
              AI 只提建议，修改与导出由你确认。
            </p>
          </div>
        </section>
      ) : (
        <>
          <section aria-labelledby="analysis-active-title" className="pt-1">
            <h1
              id="analysis-active-title"
              className="text-[28px] font-semibold leading-[1.25] tracking-[-0.03em] text-ink sm:text-[34px]"
            >
              {analysisHeadline.before}
              {analysisHeadline.count !== null ? (
                <span className="mx-1 inline-block align-[-2px] text-[34px] leading-none text-ai-700 sm:text-[40px]">
                  {analysisHeadline.count}
                </span>
              ) : null}
              {analysisHeadline.after}
            </h1>
            <p className="mt-2.5 text-[13px] leading-relaxed text-ink-muted">{analysisHeadline.description}</p>
            <div className="mt-5">
              <AnalysisStepper phaseIndex={phaseIndex} busy={busy} />
            </div>
          </section>

          <div className="mt-6 grid items-start gap-6 min-[1400px]:grid-cols-[minmax(0,1fr)_300px]">
            <div className="min-w-0">
              {noticeStack}

              <CheckPlanPanel
                dataVersion={dataVersion}
                disabled={awaitingAnswer || busy || rulesChanged}
                onExecute={() => {
                  const snapshot = currentRunSnapshot();
                  if (awaitingAnswer || busy || !snapshot) return;
                  const checks = usePlanStore.getState().approve(snapshot.version);
                  if (checks.length === 0) return;
                  setStopped(false);
                  sendWithRepair(buildConfirmedPlanInstruction(checks));
                }}
              />

              {messages.length > 0 ? (
                <div className="space-y-5">
                  {messages.map((message) => {
                    if (message.role === 'user') {
                      return (
                        <div
                          key={message.id}
                          data-message-id={message.id}
                          data-message-role={message.role}
                          data-part-count={message.parts.length}
                          className="flex justify-end"
                        >
                          <div className="max-w-[88%] rounded-[22px] rounded-br-[8px] bg-ink px-5 py-3.5 text-white shadow-[0_12px_28px_rgba(20,20,20,0.11)]">
                            <div className="space-y-2">
                              {dedupeParts(message.parts).map((part, index) =>
                                part.type === 'text' ? (
                                  <TextPart key={index} text={part.text} onDark />
                                ) : null,
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={message.id}
                        data-message-id={message.id}
                        data-message-role={message.role}
                        data-part-count={message.parts.length}
                        className="flex items-start gap-3"
                      >
                        <span
                          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ai-50 text-ai-700"
                          aria-hidden="true"
                        >
                          <Sparkles className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="mb-2 text-[10.5px] tracking-[0.02em] text-ink-muted">分析助手</p>
                          <div className="space-y-2.5">
                            {dedupeParts(message.parts).map((part, index) => {
                              if (part.type === 'text') {
                                return <TextPart key={index} text={part.text} />;
                              }
                              if (part.type === 'step-start') {
                                return <hr key={index} className="border-line/70" aria-hidden="true" />;
                              }
                              if (part.type.startsWith('tool-') || part.type === 'dynamic-tool') {
                                const toolPart = part as ToolPartView;
                                return (
                                  <ToolPart
                                    key={index}
                                    part={toolPart}
                                    waiting={!!toolPart.toolCallId && decisionQuestions.has(toolPart.toolCallId)}
                                    chart={
                                      toolPart.toolCallId === undefined
                                        ? undefined
                                        : recommendedCharts[toolPart.toolCallId]
                                    }
                                  />
                                );
                              }
                              return null;
                            })}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {/* 追问卡片挂在消息列表之后：它正是「等你回答」的那一步。
                  key 用 toolCallId：换一次追问就换一张卡，草稿不串题 */}
              {awaitingAnswer && pendingClarification ? (
                <ClarificationPanel
                  key={pendingClarification.toolCallId}
                  questions={pendingClarification.questions}
                  policyContext={pendingClarification.policyContext}
                  onSubmit={submitClarification}
                  onConfirmPolicy={confirmPolicyAndRestart}
                  onSkip={() =>
                    submitClarification({ answers: [], skipped: true, answeredCount: 0 })
                  }
                />
              ) : null}

              {llmError ? (
                <div
                  role="alert"
                  data-testid="llm-error"
                  className="mt-4 rounded-[22px] border border-danger-200/80 bg-danger-50 px-4 py-3.5 text-sm text-danger-700"
                >
                  <p className="font-medium">{llmError.title}</p>
                  <p className="mt-0.5 text-xs">{llmError.detail}</p>
                  {llmError.retryable ? (
                    retryPlan ? (
                      <div className="mt-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={awaitingAnswer}
                          onClick={retryFailedStep}
                        >
                          {retryPlan.label}
                        </Button>
                        <p className="mt-1 text-xs">从断掉的那一步接着跑，已经产生的记录不会丢。</p>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="mt-2"
                        disabled={awaitingAnswer}
                        onClick={() => regenerate()}
                      >
                        重试一次
                      </Button>
                    )
                  ) : null}
                </div>
              ) : null}

              {/* 工具调用卡住时界面必须说一句话。不说的话，用户看到的是一个
                  再也不会动的界面，只会以为程序坏了 —— 这个形态真模型实测过：
                  单次工具调用载荷太大时输入流不完，状态永远停在 input-streaming。
                  用户自己按停止造成的同样形态不算卡住，别再吓他一次 */}
              {!error && !stopped && !awaitingAnswer && !rulesChanged && hasStuckToolCall(messages, busy) ? (
                <div
                  role="alert"
                  className="mt-4 rounded-[22px] border border-warning-200/80 bg-warning-50 px-4 py-3.5 text-sm text-warning-700"
                >
                  <p className="font-medium">模型没能把这一步发完</p>
                  <p className="mt-0.5 text-xs">
                    有一项检查的参数没收完整，分析停在了半路。重试一次通常就好了。
                  </p>
                  <Button size="sm" variant="secondary" className="mt-2" onClick={() => regenerate()}>
                    重试一次
                  </Button>
                </div>
              ) : null}

              {stopped && !busy && !error ? (
                <div
                  role="status"
                  className="mt-4 rounded-[22px] border border-line bg-surface px-4 py-3.5 text-sm text-ink"
                >
                  <p className="font-medium">已停止分析</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    停在这一步之前产生的记录与结论都保留在上面。想继续，直接输入下一步要求再发送。
                  </p>
                </div>
              ) : null}

              <div className="mt-5 rounded-[24px] bg-surface p-2.5 shadow-[0_20px_44px_rgba(20,20,20,0.07),0_0_0_1px_rgba(20,20,20,0.025)]">
                {composerForm}
              </div>
            </div>

            <aside className="hidden min-[1400px]:block" aria-label="本次分析">
              <div className="sticky top-6 rounded-[26px] bg-surface p-5 shadow-[0_22px_54px_rgba(20,20,20,0.055),0_0_0_1px_rgba(20,20,20,0.025)]">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11.5px] font-semibold tracking-[0.02em] text-ink-muted">
                    本次分析
                  </span>
                  <Badge tone={phaseBadge.tone}>{phaseBadge.text}</Badge>
                </div>

                <div className="mt-5 grid grid-cols-3 gap-2 border-b border-line/80 pb-4">
                  <div>
                    <p className="text-[24px] font-semibold leading-none tracking-[-0.04em] tabular-nums text-ink">
                      {pendingReviewCount}
                    </p>
                    <p className="mt-1.5 text-[10px] text-ink-muted">条待确认</p>
                  </div>
                  <div>
                    <p className="text-[24px] font-semibold leading-none tracking-[-0.04em] tabular-nums text-ink">
                      {reviewCount}
                    </p>
                    <p className="mt-1.5 text-[10px] text-ink-muted">条结论</p>
                  </div>
                  <div>
                    <p className="text-[24px] font-semibold leading-none tracking-[-0.04em] tabular-nums text-ink">
                      {appliedSteps}
                    </p>
                    <p className="mt-1.5 text-[10px] text-ink-muted">步已执行</p>
                  </div>
                </div>

                <div className="pt-5">
                  <p className="text-[10.5px] font-semibold tracking-[0.05em] text-ink-muted">下一步</p>
                  <h2 className="mt-2 text-[19px] font-semibold leading-snug tracking-[-0.02em] text-ink">
                    {railNext.title}
                  </h2>
                  <p className="mt-2 text-[11.5px] leading-relaxed text-ink-muted">{railNext.description}</p>
                  {railNext.label !== null ? (
                    railNext.href !== undefined ? (
                      <Link
                        href={railNext.href}
                        className={cn(buttonStyles({ variant: 'primary', size: 'sm' }), 'mt-4 w-full')}
                      >
                        {railNext.label}
                      </Link>
                    ) : (
                      <Button
                        size="sm"
                        variant="primary"
                        className="mt-4 w-full"
                        onClick={() => {
                          if (railNext.scrollTo !== undefined) scrollToTestId(railNext.scrollTo);
                        }}
                      >
                        {railNext.label}
                      </Button>
                    )
                  ) : null}
                  <div className="mt-3 flex items-center gap-1.5 text-[10px] text-ink-muted">
                    <ShieldCheck className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
                    全程可核对，每一步都有记录
                  </div>
                </div>

                {currentPhase ? (
                  <p className="mt-4 rounded-2xl bg-canvas/70 px-3 py-2 text-[10.5px] leading-relaxed text-ink-muted">
                    这一步在做什么：{currentPhase.description}
                  </p>
                ) : null}

                <div className="mt-4 border-t border-line/80 pt-3 text-[10px] leading-relaxed text-ink-muted">
                  数据版本 v{dataVersion}
                  <br />
                  所有结论只在本机呈现，确认后才会改动数据。
                </div>
              </div>
            </aside>
          </div>

          {/* 审阅列表紧跟在对话之后：它正是这次对话的产出 */}
          {!busy && !awaitingAnswer && reviewCount > 0 ? (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-[20px] bg-surface px-4 py-3.5 shadow-[0_22px_54px_rgba(20,20,20,0.045),0_0_0_1px_rgba(20,20,20,0.025)] min-[1400px]:hidden">
              <p className="text-[13px] text-ink">本轮已生成 {reviewCount} 条结论，可在下方逐条审阅。</p>
              <Button size="sm" variant="secondary" onClick={() => scrollToTestId('issue-review')}>
                去审阅
              </Button>
            </div>
          ) : null}
          <div className="mt-5">
            <IssueReview analysisPending={busy || awaitingAnswer} onRequestCleaningSuggestion={requestCleaningSuggestion} />
          </div>
        </>
      )}
    </>
  );
}
