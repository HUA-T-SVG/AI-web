import type { Dataset, DatasetProfile, QualityIssue, RangeRule } from '@/core';
import { listChecks } from '@/core';
import { TOOL_INPUT_SCHEMAS, type ToolName } from '@/agent/shared/toolSchemas';
import { normalizeIssueDisposition, type CheckPlan, type Issue } from '@/agent/shared/schemas';
import { columnDetailForModel, issueForModel, ruleHitForModel } from '@/agent/shared/outbound';
import { loadRuleIndex, RuleIndexUnavailableError } from '@/knowledge/loadRules';
import { retrieveRules } from '@/knowledge/retrieve';
import { runChecksInWorker } from '@/ui/lib/workerChecks';
import { runSynonymCheckInWorker } from '@/ui/lib/workerSynonyms';
import { embedder } from '@/embedding/instance';
import { MODEL_ID } from '@/embedding/loadModel';
import type { EvidenceLedger } from './conclusionEvidence';
import { isEditableAction, validateReviewAction } from './actionParams';
import { validateEvidenceAction } from './actionEvidence';
import { confirmedValueMeaning, ruleRelationship, summarizeBatchPolicy, type BatchPolicy } from './batchPolicy';
import { missingCodePolicyError, validateBatchAction } from './batchAction';
import {
  buildRecommendedChart,
  type RecommendChartInput,
  type RecommendedChart,
} from './recommendedCharts';
import type { z } from 'zod';

export interface ToolContext {
  dataset: Dataset;
  profile: DatasetProfile;
  rangeRules?: readonly RangeRule[];
  batchPolicy?: BatchPolicy;
  evidence?: EvidenceLedger;
  awaitingPolicy?: (columns: readonly string[]) => boolean;
  /** 交互分析必须传入；空数组表示用户尚未确认。离线评测可以省略。 */
  approvedChecks?: readonly CheckPlan['checks'][number][];
  /**
   * 本轮分析里已经成功提交的问题条数（默认 0）。
   *
   * 工具契约（`submit_issue` 的描述与系统指令）都写「最多 8 条」，但执行器原本
   * 只校验 checkId 与列名 —— 实测出现过一次提交 9 条。这里把上限落成运行时约束：
   * 调用方负责传入当前条数（界面取审阅列表长度，评测取自己的计数）。
   */
  submittedIssueCount?: number;
}

export type ToolResult =
  | { ok: true; output: unknown; chart?: RecommendedChart }
  | { ok: false; error: string };

const missingMeaningQuestion = {
  questions: [{ question: '这个编码在本批数据中表示缺失，还是有效值？请核对数据字典或原始记录。',
    options: ['有效值，保留原值', '缺失占位码', '尚未核实'] }],
};

function needsReview(issue: Issue, text: string, clarification?: Issue['clarification']): Issue {
  return normalizeIssueDisposition({ ...issue, disposition: 'needs_clarification', description: text, clarification })!;
}

type RunChecksInput = z.infer<typeof TOOL_INPUT_SCHEMAS.run_checks>;
type DescribeColumnInput = z.infer<typeof TOOL_INPUT_SCHEMAS.describe_column>;
type SubmitIssueInput = z.infer<typeof TOOL_INPUT_SCHEMAS.submit_issue>;
type PlanChecksInput = z.infer<typeof TOOL_INPUT_SCHEMAS.plan_checks>;
type QueryRulesInput = z.infer<typeof TOOL_INPUT_SCHEMAS.query_rules>;

function unknownColumnsError(unknown: string[], known: Set<string>): string {
  return `数据里没有名为「${unknown.join('、')}」的列。现有列：${[...known].join('、')}`;
}

/** runAllChecks 在单个检查失败时会产出这个诊断问题，它不是「可用检查项」之一 */
const DIAGNOSTIC_CHECK_ID = 'check-failed';

/**
 * 一轮分析最多提交的问题条数，与工具描述 / 系统指令里的「最多 8 条」同一口径。
 * 上限本身有代价（每条一轮），但它也是载荷与轮次的防线 —— 第 9 条必须被拒绝。
 */
export const MAX_SUBMIT_ISSUES = 8;

/** 与 core/checks/index.ts 的排序口径一致：高 → 中 → 低 */
const SEVERITY_RANK: Record<QualityIssue['severity'], number> = { high: 0, medium: 1, low: 2 };

/**
 * 在浏览器内执行一次工具调用。
 *
 * 这一层有两个身份，都很关键：
 *
 * **它是安全边界。** 参数由大模型生成，列名与检查项标识都可能是它编出来的；
 * 放它们进 core 会抛异常，而异常穿过流式通道后只剩下「An error occurred」——
 * 用户既不知道哪一步错了，也不知道该怎么办。所以每种失败都返回一句
 * 说清「什么不对 + 现有的是什么」的中文，让模型下一轮能自己纠正。
 *
 * **它也是出站边界。** 工具结果会经 addToolOutput 回填进 UI 消息，下次请求
 * 随 messages 上行 —— 那是原始数据离开浏览器的第二条通道。所以返回值一律
 * 经 outbound.ts 白名单重建，绝不把 core 的原始结构直接交出去。
 *
 * 为什么是 async：`query_rules` 要检索规则库，而检索得先算查询向量 ——
 * 那是异步的。同步签名会让这一个工具无法实现，或者逼出一个「同步版 + 异步版」
 * 的双份校验逻辑，而校验逻辑的重复正是这一层最不该出现的东西。
 */
export async function executeToolCall(
  name: string,
  input: unknown,
  context: ToolContext,
): Promise<ToolResult> {
  const schema = TOOL_INPUT_SCHEMAS[name as ToolName];
  if (!schema) {
    return { ok: false, error: `不认识的工具「${name}」，本次调用已跳过。` };
  }

  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const prefix = name === 'recommend_chart'
      ? '推荐图表参数不合法：'
      : `工具「${name}」的输入不符合约定：`;
    return { ok: false, error: `${prefix}${parsed.error.message}` };
  }

  const knownColumnNames = new Set(context.dataset.columns.map((column) => column.name));
  const knownCheckIds = new Set([...listChecks().map((check) => check.id), DIAGNOSTIC_CHECK_ID]);

  switch (name as ToolName) {
    case 'plan_checks': {
      if (context.approvedChecks?.length) {
        return { ok: false, error: '本轮检查计划已经确认，请在已确认的范围内继续。' };
      }
      const plan = parsed.data as PlanChecksInput;

      // 与 run_checks 同样的校验。模型编造的 checkId 会让界面展示一份
      // 「打算执行但实际执行不了」的计划，用户按它点了确认只会得到失败。
      const unknownChecks = [...new Set(plan.checks.map((item) => item.checkId))].filter(
        (id) => !knownCheckIds.has(id),
      );
      if (unknownChecks.length > 0) {
        return {
          ok: false,
          error: `计划里有不存在的检查项：${unknownChecks.join('、')}。当前可用：${[...knownCheckIds].join('、')}`,
        };
      }

      const referenced = plan.checks.flatMap((item) => item.targetColumns);
      const unknownColumns = [...new Set(referenced)].filter(
        (column) => !knownColumnNames.has(column),
      );
      if (unknownColumns.length > 0) {
        return { ok: false, error: unknownColumnsError(unknownColumns, knownColumnNames) };
      }

      // 计划原样返回：它只含列名、检查项标识与理由，没有任何原始取值，
      // 所以本来就允许出门（与 run_checks 的结果不同，后者要过白名单重建）。
      const output: CheckPlan = plan;
      return { ok: true, output };
    }

    case 'run_checks': {
      const { checkIds, columns } = parsed.data as RunChecksInput;

      const unknownChecks = checkIds.filter((id) => !knownCheckIds.has(id));
      if (unknownChecks.length > 0) {
        return {
          ok: false,
          error: `不存在的检查项：${unknownChecks.join('、')}。当前可用：${[...knownCheckIds].join('、')}`,
        };
      }

      const unknownColumns = (columns ?? []).filter((column) => !knownColumnNames.has(column));
      if (unknownColumns.length > 0) {
        return { ok: false, error: unknownColumnsError(unknownColumns, knownColumnNames) };
      }

      const { approvedChecks } = context;
      if (approvedChecks !== undefined) {
        if (approvedChecks.length === 0) {
          return { ok: false, error: '检查计划尚未确认。请先提交计划，再暂停等待用户确认。' };
        }
        const requested = columns ?? [];
        const outside = checkIds.filter((id) => {
          const items = approvedChecks.filter((item) => item.checkId === id);
          if (items.some((item) => item.targetColumns.length === 0)) return false;
          return requested.length === 0 || requested.some((column) =>
            !items.some((item) => item.targetColumns.includes(column)));
        });
        if (outside.length > 0) {
          return {
            ok: false,
            error: `本次调用超出已确认的检查范围：${outside.join('、')}。请仅运行用户勾选的检查和字段。`,
          };
        }
      }

      // 限定列时只把这几列交给检查：行数不变，否则各列的缺失率会算错
      const target: Dataset =
        columns && columns.length > 0
          ? {
              rowCount: context.dataset.rowCount,
              columns: context.dataset.columns.filter((column) => columns.includes(column.name)),
            }
          : context.dataset;

      try {
        // 类别同义有两条路：字面/结构在普通检查 Worker，语义在独立的 synonyms Worker。
        // 检查页一直这么分工；AI 以前把 category-synonyms 塞进普通 Worker，导致语义
        // 就绪时模型也看不到「硕士／研究生」这类问题，降级时又没有提示。
        // 语义 Worker 若还在等模型，这个工具调用会等它给出 ready/degraded 再返回：
        // 没准备完就交回 L1/L2，模型会在不知道的情况下把「没查」说成「没问题」。
        const basicCheckIds = checkIds.filter((id) => id !== 'category-synonyms');
        const wantsSynonyms = checkIds.includes('category-synonyms');
        const [basicIssues, synonymOutcome] = await Promise.all([
          basicCheckIds.length > 0
            ? runChecksInWorker(target, {
                enabled: basicCheckIds,
                ...(context.rangeRules && basicCheckIds.includes('range-rules')
                  ? { rangeRules: context.rangeRules }
                  : {}),
              })
            : Promise.resolve([] as QualityIssue[]),
          wantsSynonyms ? runSynonymCheckInWorker(target) : Promise.resolve(undefined),
        ]);
        const issues = [...basicIssues, ...(synonymOutcome?.issues ?? [])]
          .sort((left, right) => SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity]);
        // 过一层白名单：core 为了让界面能展示证据，会在统计量里带上原始取值
        return {
          ok: true,
          output: {
            count: issues.length,
            ...(synonymOutcome
              ? { synonymCheck: {
                  status: synonymOutcome.degraded ? 'degraded' : 'ready',
                  ...(synonymOutcome.degradedReason
                    ? { degradedReason: synonymOutcome.degradedReason } : {}),
                  embeddedKeyCount: synonymOutcome.embeddedKeyCount,
                } }
              : {}),
            issues: issues.map((issue) => {
              const columnNumber = issue.evidence.statistics.columnNumber;
              const column = typeof columnNumber === 'number' && Number.isInteger(columnNumber)
                ? target.columns[columnNumber - 1] : undefined;
              const columnIndex = column ? context.dataset.columns.indexOf(column) : undefined;
              return {
                ...issueForModel(issue),
                ...(context.evidence && issue.checkId !== DIAGNOSTIC_CHECK_ID
                  ? { evidenceId: context.evidence.recordCheck(issue, columnIndex) } : {}),
              };
            }),
          },
        };
      } catch (error) {
        // 检查跑在 Worker 里之后，它有了「可能失败」这条路径（脚本加载失败、结果残缺）。
        // 失败必须是**本工具调用的失败**，而不是让整个工具循环崩掉 —— 模型拿到这句
        // 可读的错误还能重试，异常穿过流通道只会变成一句「An error occurred」
        return {
          ok: false,
          error: `执行检查时出错：${error instanceof Error ? error.message : String(error)}。可以重试一次；若仍失败，请让用户刷新页面。`,
        };
      }
    }

    case 'describe_column': {
      const { column } = parsed.data as DescribeColumnInput;
      const found = context.profile.columns.find((item) => item.name === column);
      if (!found) {
        return { ok: false, error: unknownColumnsError([column], knownColumnNames) };
      }
      // 列画像里的 samples 是非缺失值的前五个原文，必须换成形状才能出门
      return { ok: true, output: columnDetailForModel(found) };
    }

    case 'submit_issue': {
      const rawIssue = parsed.data as SubmitIssueInput;
      // 审阅仅显示 8 条。即使已满，也要登记明确的待核对范围，防止先前建议绕开锁定。
      const atLimit = (context.submittedIssueCount ?? 0) >= MAX_SUBMIT_ISSUES;
      if (atLimit && rawIssue.disposition !== 'needs_clarification') {
        return {
          ok: false,
          error: `本轮已提交 ${MAX_SUBMIT_ISSUES} 条问题（上限）。请直接用一段话总结「查了什么、结论是什么、还有什么没查」，不要再调用 submit_issue；多出来的会被丢弃。`,
        };
      }

      const issue = normalizeIssueDisposition(atLimit ? { ...rawIssue, clarification: undefined } : rawIssue);
      if (!issue) return { ok: false, error: '建议清洗需要填写完整的处理动作。' };
      if (['set_code_missing', 'review_keep_missing_code'].includes(issue.suggestion.action)) {
        return { ok: false, error: '请填写 comparisonCode 供用户试算；转缺失或保留占位码必须由用户选择。' };
      }

      // 检查项标识与列名都要校验：编造的值会以「已核实的检查结论」出现在
      // 审阅列表里，用户会照着它去执行清洗，而它根本没有依据
      if (!knownCheckIds.has(issue.checkId)) {
        return {
          ok: false,
          error: `不存在的检查项「${issue.checkId}」。当前可用：${[...knownCheckIds].join('、')}`,
        };
      }

      const referenced = [...issue.columns, ...issue.suggestion.columns];
      const unknownColumns = [...new Set(referenced)].filter(
        (column) => !knownColumnNames.has(column),
      );
      if (unknownColumns.length > 0) {
        return { ok: false, error: unknownColumnsError(unknownColumns, knownColumnNames) };
      }

      if (issue.disposition === 'inform_only' || issue.disposition === 'needs_clarification') {
        return { ok: true, output: issue };
      }
      const proposal = issue.disposition === 'propose_cleaning';
      const action = validateReviewAction(issue.suggestion, issue.columns, context.dataset);
      if (!action.ok) return proposal ? { ok: true, output: needsReview(issue, action.error) }
        : { ok: false, error: `${action.error} 请修正；如果无法确认处理范围，可建议人工复核。` };
      if (context.awaitingPolicy?.(issue.columns)) {
        return { ok: true, output: needsReview(issue, '该字段的口径仍待核对。本轮不会将此建议加入清洗队列。') };
      }
      let confirmedCode = false;
      if (context.batchPolicy) {
        const conflict = validateBatchAction(issue.suggestion, context.batchPolicy, context.dataset);
        if (conflict) return proposal ? { ok: true, output: needsReview(issue, conflict) } : { ok: false, error: conflict };
        const column = issue.columns.length === 1 ? issue.columns[0] : undefined;
        if (column && issue.comparisonCode) {
          const meaning = confirmedValueMeaning(context.batchPolicy.rules, context.batchPolicy.codes,
            column, issue.comparisonCode);
          if (proposal && meaning === 'valid') {
            // 已确认有效是确定的保留决定，无需让用户再次确认。
            const retained = normalizeIssueDisposition({ ...issue, disposition: 'inform_only',
              title: '本批已确认该值有效，保留原值', description: '本批已有明确的有效值定义，适用范围以本批配置为准。',
              ruleEvidenceIds: undefined })!;
            return { ok: true, output: retained };
          }
          const error = missingCodePolicyError(context.batchPolicy, column, issue.comparisonCode);
          if (error) return proposal ? { ok: true, output: needsReview(issue, error) } : { ok: false, error };
          confirmedCode = meaning === 'missing';
          if (proposal && !confirmedCode) {
            return { ok: true, output: needsReview(issue,
              `「${column}」的候选编码尚无本批已确认的缺失定义。请先核对口径；仅有范围或知识库提示不够。`,
              { questions: missingMeaningQuestion.questions.map(({ question, options }) => ({ question: `「${column}」：${question}`.slice(0, 120), options })) }) };
          }
        }
      }
      if (proposal) {
        const evidence = context.evidence?.resolve(issue);
        if (evidence?.invalidRules || (!evidence?.check && !confirmedCode)) {
          return { ok: true, output: needsReview(issue, '缺少适用且可核对的本轮证据。此条保留为待核对。') };
        }
        if (!isEditableAction(issue.suggestion.action) && !confirmedCode) {
          return { ok: true, output: needsReview(issue, '该建议仍需判断处理口径，本轮没有可执行的清洗动作。') };
        }
        if (!evidence?.check && confirmedCode) {
          return { ok: true, output: { ...issue, suggestion: {
            action: 'review_range_violations', columns: issue.columns, params: {}, rationale: '本批已确认该缺失占位码，先试算再由用户确认。',
          } } satisfies Issue };
        }
        // 证据对得上 ≠ 证据能支持这个动作：缺失值证据不能背书「按成绩去重」。
        // 不匹配时降为待核对而不是报错 —— 证据可能仍值得看，只是不能据此改数据。
        const supported = validateEvidenceAction(issue, evidence?.check);
        if (!supported.ok) return { ok: true, output: needsReview(issue, supported.reason) };
      }
      return { ok: true, output: issue };
    }

    case 'query_rules': {
      const { query, columns, subject, code } = parsed.data as QueryRulesInput;

      // 列名同样要校验：编造的列名不会命中任何规则，但会让模型以为
      // 「这个字段没有相关规则」，从而丢掉本来该检索到的领域知识
      const unknownColumns = [...new Set(columns ?? [])].filter(
        (column) => !knownColumnNames.has(column),
      );
      if (unknownColumns.length > 0) {
        return { ok: false, error: unknownColumnsError(unknownColumns, knownColumnNames) };
      }
      if (code !== undefined && columns?.length !== 1) {
        return { ok: false, error: '有待判断的编码时，请明确且只传一个字段。' };
      }

      const scopedColumns = [...new Set(columns ?? [])];
      const policy = context.batchPolicy;
      const summaries = policy ? summarizeBatchPolicy(policy, scopedColumns) : [];
      const valueMeaning = policy && code !== undefined && scopedColumns.length === 1
        ? confirmedValueMeaning(policy.rules, policy.codes, scopedColumns[0]!, code) ?? 'unknown' : undefined;
      const local = policy ? { batchPolicy: summaries, referenceOnly: true,
        ...(valueMeaning ? { queriedValueMeaning: valueMeaning } : {}) } : {};

      try {
        const index = await loadRuleIndex();

        // 学科名同样要校验，理由与列名一样：编造的学科既加不了权，又会静默退化，
        // 而模型会以为「已经按学科筛过了」。合法值只能从索引里取 —— 硬编码一份
        // 学科清单就等于第三个真相源，索引加学科时它必然漂移。
        if (subject !== undefined) {
          const knownSubjects = new Set(index.entries.flatMap((record) => record.学科));
          if (!knownSubjects.has(subject)) {
            return {
              ok: false,
              error: `规则库里没有学科「${subject}」。现有学科：${[...knownSubjects].join('、')}`,
            };
          }
        }

        const hits = await retrieveRules(query, {
          index,
          embedder,
          columns: columns ?? [],
          subject,
          // 索引后端与查询模型不配对时只走关键词路，且不会把它说成「语义相近」。
          // 当前索引是 hash 后端建的，所以这条通常是「只走稀疏路」——
          // 要真开稠密路，重建索引时得用 `--embedder bge`
          queryModel: MODEL_ID,
        });
        // 从出站和证据台账同时排除冲突候选。
        // 字段没有精确匹配的命中仍要返回，但标明「未确认适用」：
        // 「最高修习层级」和规则声明的「最高学历」是同一个字段的两种叫法，
        // 静默丢掉会让模型以为没有相关规则。这类条目没有证据编号，
        // 模型可以据此追问字段对应关系，不能拿它背书字段级结论。
        const references = hits.flatMap((hit) => {
          if (!policy) return [{ hit, columns: scopedColumns, unconfirmed: false }];
          // 没指定字段时无法核对适用字段，仍只给通用参考，避免无关问题拿到字段专用规则。
          if (!scopedColumns.length) return ruleRelationship(hit.rule, [], policy) === 'reference'
            ? [{ hit, columns: [], unconfirmed: false }] : [];
          const relations = scopedColumns.map((column) => ({
            column, status: ruleRelationship(hit.rule, [column], policy, code),
          }));
          // 一个命中可能适用于多个字段，而正文没有按列拆开。任何目标字段有冲突时不整条出站；
          // 模型仍可对另一列单独查询。
          if (relations.some(({ status }) => status === 'conflict')) return [];
          const applicable = relations.filter(({ status }) => status === 'reference').map(({ column }) => column);
          return applicable.length
            ? [{ hit, columns: applicable, unconfirmed: false }]
            : [{ hit, columns: [], unconfirmed: true }];
        });
        return {
          ok: true,
          output: { count: references.length, ...local,
            rules: references.map(({ hit, columns, unconfirmed }) => ({
            ...ruleHitForModel(hit),
            // 未确认适用的条目要列出规则声明的字段，模型才能换列重查或向用户确认。
            ...(unconfirmed
              ? { 字段适用性: '未确认适用', 适用字段: hit.rule.适用字段 } : {}),
            ...(!unconfirmed && context.evidence
              ? { evidenceId: context.evidence.recordRule(hit, columns) } : {}),
          })) },
        };
      } catch (error) {
        if (policy) return { ok: true, output: {
          count: 0, rules: [], ...local, knowledgeUnavailable: true,
        } };
        // 规则库不可用时给一句能照着做的中文，而不是让模型以为「没有相关规则」
        const reason =
          error instanceof RuleIndexUnavailableError
            ? error.message
            : `规则库读取失败（${error instanceof Error ? error.message : String(error)}）。`;
        return { ok: false, error: reason };
      }
    }

    case 'ask_clarification': {
      // 追问不执行计算：它的「执行」是界面把问题呈现给用户、等回答后以
      // tool-result 回填。这里若返回 ok，界面会当成普通工具结果直接续跑，
      // 用户永远看不到问题。
      return {
        ok: false,
        error: 'ask_clarification 由界面直接呈现给用户回答，不在工具执行器里执行。',
      };
    }

    case 'recommend_chart': {
      const built = buildRecommendedChart(
        parsed.data as RecommendChartInput,
        context.dataset,
        context.profile,
      );
      if (!built.ok) return { ok: false, error: `推荐图表参数不合法：${built.error}` };
      const chart = built.chart;
      return {
        ok: true,
        chart,
        // 图表数据只留在浏览器里；回给模型的只有「已渲染」与用户可见的标题/列名，
        // 这样工具结果不会成为原始取值或分箱计数的出站通道。
        output: {
          rendered: true,
          kind: chart.kind,
          title: chart.title,
          ...(chart.column === undefined ? {} : { column: chart.column }),
          note: '图表已在本机按本轮数据生成；工具不返回图表中的数值，请不要编造。',
        },
      };
    }
  }
}
