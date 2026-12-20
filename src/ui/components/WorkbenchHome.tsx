'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  FileText,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { Notice } from '@/ui/components/base/Notice';
import { SCENARIOS, type ScenarioId } from '@/ui/lib/scenarios';
import { deriveWorkbenchView, type WorkbenchConclusion, type WorkbenchView } from '@/ui/lib/workbench';
import { useDatasetStore } from '@/ui/stores/datasetStore';
import { useProvenanceStore } from '@/ui/stores/provenanceStore';
import { pendingCleaningItems, useReviewStore } from '@/ui/stores/reviewStore';
import styles from './WorkbenchHome.module.css';

const c = (...names: string[]) =>
  names.map((name) => (styles as Record<string, string>)[name] ?? name).join(' ');

const SCENARIO_ART: Record<ScenarioId, { kind: string; label: string }> = {
  survey: { kind: 'survey', label: '问卷' },
  experiment: { kind: 'experiment', label: '实验' },
  education: { kind: 'education', label: '教育' },
};

function LandingReportPreview() {
  return (
    <div className={c('hero-visual')} aria-hidden="true">
      <div className={c('visual-back')} />
      <div className={c('report-card')}>
        <div className={c('report-top')}>
          <div className={c('report-brand')}>
            <span className={c('report-mark')}>
              <ShieldCheck className={c('icon')} />
            </span>
            科研数据质量治理
          </div>
          <span className={c('report-pill')}>示例报告</span>
        </div>
        <h2 className={c('report-title')}>数据处理质量报告</h2>
        <div className={c('report-meta')}>研究生学习投入调查.csv · 128 行 × 8 列 · v1</div>
        <div className={c('report-stats')}>
          <div className={c('report-stat')}><strong>3</strong><span>个问题</span></div>
          <div className={c('report-stat')}><strong>8</strong><span>项检查</span></div>
          <div className={c('report-stat')}><strong>1</strong><span>张图表</span></div>
        </div>
        <div className={c('report-chart-head')}>
          <strong>缺失率最高的字段</strong>
          <span>本机计算</span>
        </div>
        <div className={c('bar-row')}>
          <span>年龄</span>
          <span className={c('bar-track')}><span className={c('bar-fill')} style={{ width: '80%' }} /></span>
          <span className={c('bar-val')}>28.6%</span>
        </div>
        <div className={c('bar-row')}>
          <span>备注</span>
          <span className={c('bar-track')}><span className={c('bar-fill', 'peach')} style={{ width: '40%' }} /></span>
          <span className={c('bar-val')}>14.3%</span>
        </div>
        <div className={c('bar-row')}>
          <span>班级</span>
          <span className={c('bar-track')}><span className={c('bar-fill', 'celadon')} style={{ width: '20%' }} /></span>
          <span className={c('bar-val')}>7.1%</span>
        </div>
        <div className={c('report-issues')}>
          <div className={c('mini-issue')}>年龄列存在缺失<span>待确认</span></div>
          <div className={c('mini-issue')}>学历列有 5 种写法<span>待确认</span></div>
        </div>
        <div className={c('report-foot')}>
          <span>报告在本机生成</span>
          <span>可导出 Word · PDF</span>
        </div>
      </div>

      <div className={c('float-card', 'float-ai')}>
        <span className={c('float-icon')}><Sparkles className={c('icon')} /></span>
        <div>
          <strong>AI 推荐图表</strong>
          <span>学历写法分布</span>
        </div>
      </div>
      <div className={c('float-card', 'float-status')}>检查完成</div>
    </div>
  );
}

function ContinueVisual({
  view,
  fileName,
  rowCount,
  columnCount,
  dataVersion,
}: {
  view: WorkbenchView;
  fileName: string;
  rowCount: number;
  columnCount: number;
  dataVersion: number;
}) {
  return (
    <div className={c('hero-visual', 'continue-visual')} aria-hidden="true">
      <div className={c('visual-back', 'continue-back')} />
      <div className={c('report-card', 'continue-card')}>
        <div className={c('report-top')}>
          <div className={c('report-brand')}>
            <span className={c('report-mark')}>
              <ShieldCheck className={c('icon')} />
            </span>
            科研数据质量治理
          </div>
          <span className={c('report-pill', view.stats.pending > 0 ? 'warn' : '')}>
            {view.statusLabel}
          </span>
        </div>

        <div className={c('continue-file')}>
          <div className={c('continue-file-icon')}>
            <FileText className={c('icon')} />
          </div>
          <div>
            <h2 className={c('continue-file-name')}>{fileName}</h2>
            <div className={c('continue-file-meta')}>
              {rowCount.toLocaleString('zh-CN')} 行 × {columnCount} 列 · 数据版本 v{dataVersion}
            </div>
          </div>
        </div>

        <div className={c('report-stats')}>
          <div className={c('report-stat')}>
            <strong>{view.stats.pending}</strong>
            <span>条待确认</span>
          </div>
          <div className={c('report-stat')}>
            <strong>{view.stats.conclusions}</strong>
            <span>条结论</span>
          </div>
          <div className={c('report-stat')}>
            <strong>{view.stats.applied}</strong>
            <span>步已执行</span>
          </div>
        </div>

        {view.conclusions.length > 0 ? (
          <div className={c('continue-issues')}>
            {view.conclusions.map((item) => (
              <div className={c('continue-issue')} key={item.id}>
                <span
                  className={c(
                    'sev',
                    item.severity === 'high' ? 'sev-high' : item.severity === 'medium' ? 'sev-mid' : 'sev-tip',
                  )}
                >
                  {item.severity === 'high' ? '严重' : item.severity === 'medium' ? '中等' : '提示'}
                </span>
                <div>
                  <strong>{item.title}</strong>
                  <small>{item.meta}</small>
                </div>
                <span className={c('issue-arrow')} aria-hidden="true">→</span>
              </div>
            ))}
          </div>
        ) : (
          <div className={c('continue-empty')}>目前没有待确认的结论。</div>
        )}

        <div className={c('continue-next')}>
          <div>
            <span>下一步</span>
            <strong>{view.primaryAction.label}</strong>
          </div>
          <span className={c('continue-round')}>
            <ArrowRight className={c('icon')} />
          </span>
        </div>
        <div className={c('continue-foot')}>报告在本机生成 · 原始数据不上传</div>
      </div>

      <div className={c('float-card', 'float-ai')}>
        <span className={c('float-icon')}><Sparkles className={c('icon')} /></span>
        <div>
          <strong>AI 分析助手</strong>
          <span>{view.stats.conclusions} 条结论已汇总</span>
        </div>
      </div>
      <div className={c('float-card', 'float-status')}>数据版本 v{dataVersion}</div>
    </div>
  );
}

function ScenarioArt({ scenarioId }: { scenarioId: ScenarioId }) {
  const art = SCENARIO_ART[scenarioId];
  return (
    <div className={c('scenario-art', art.kind)}>
      <span className={c('art-index')}>
        {String(SCENARIOS.findIndex((item) => item.id === scenarioId) + 1).padStart(2, '0')} / {art.label}
      </span>
      <div className={c('art-sheet')}>
        {scenarioId === 'survey' ? (
          <>
            <div className={c('survey-row')}>
              <span className={c('survey-radio', 'on')} />
              <span className={c('survey-line', 'w-70')} />
            </div>
            <div className={c('survey-row')}>
              <span className={c('survey-radio')} />
              <span className={c('survey-line', 'w-55')} />
            </div>
            <div className={c('survey-row')}>
              <span className={c('survey-radio')} />
              <span className={c('survey-line', 'w-80')} />
            </div>
          </>
        ) : null}
        {scenarioId === 'experiment' ? (
          <>
            <div className={c('exp-bars')}><i /><i /><i /><i /><i /><i /></div>
            <div className={c('exp-baseline')} />
          </>
        ) : null}
        {scenarioId === 'education' ? (
          <>
            <div className={c('edu-row')}><span className={c('edu-label')}>一班</span><span className={c('edu-track')}><i style={{ width: '78%' }} /></span></div>
            <div className={c('edu-row')}><span className={c('edu-label')}>二班</span><span className={c('edu-track')}><i style={{ width: '58%' }} /></span></div>
            <div className={c('edu-row')}><span className={c('edu-label')}>三班</span><span className={c('edu-track')}><i style={{ width: '88%' }} /></span></div>
          </>
        ) : null}
      </div>
      {scenarioId === 'survey' ? (
        <span className={c('art-check')}><Check className={c('icon')} /></span>
      ) : null}
    </div>
  );
}

export function WorkbenchHome() {
  const router = useRouter();
  const status = useDatasetStore((state) => state.status);
  const parseResult = useDatasetStore((state) => state.parseResult);
  const workingDataset = useDatasetStore((state) => state.workingDataset);
  const dataVersion = useDatasetStore((state) => state.dataVersion);
  const checksStatus = useDatasetStore((state) => state.checksStatus);
  const isSample = useDatasetStore((state) => state.isSample);
  const loadSample = useDatasetStore((state) => state.loadSample);
  const appliedSteps = useProvenanceStore((state) => state.steps.length);
  const dataChanged = useProvenanceStore(
    (state) => state.current !== null && state.original !== null && state.current !== state.original,
  );
  const reviewItems = useReviewStore((state) => state.items);
  const clarificationHolds = useReviewStore((state) => state.clarificationHolds);
  const executedVersion = useReviewStore((state) => state.executedVersion);

  const [samplePending, setSamplePending] = useState<ScenarioId | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const sampleErrorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    // 场景卡在首屏下方；从那里点示例失败时，错误条若留在 hero 下方会滚出视口。
    if (sampleError !== null) sampleErrorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [sampleError]);

  const pendingConclusions = useMemo<WorkbenchConclusion[]>(
    () =>
      pendingCleaningItems(reviewItems, clarificationHolds)
        .map((item) => ({
          id: item.id,
          title: item.issue.title,
          meta: item.issue.columns.length > 0 ? `涉及 ${item.issue.columns.join('、')}` : '涉及全表',
          severity: item.issue.severity,
        })),
    [reviewItems, clarificationHolds],
  );

  const dataset = workingDataset ?? parseResult?.dataset ?? null;
  const hasData = status === 'ready' && parseResult !== null && dataset !== null;
  const reviewOpen = reviewItems.length > 0 && executedVersion === null;
  const view = deriveWorkbenchView({
    hasData,
    checksStatus,
    pendingReviewCount: pendingConclusions.length,
    reviewCount: reviewItems.length,
    reviewOpen,
    appliedSteps,
    dataChanged,
    pendingConclusions,
  });

  const leftHero = {
    fileName: parseResult?.meta.fileName ?? '',
    rowCount: dataset?.rowCount ?? 0,
    columnCount: dataset?.columns.length ?? 0,
  };

  const openSample = async (scenarioId: ScenarioId) => {
    if (samplePending !== null) return;
    setSampleError(null);
    setSamplePending(scenarioId);
    try {
      await loadSample(scenarioId);
      router.push('/check');
    } catch (cause) {
      setSampleError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSamplePending(null);
    }
  };

  return (
    <div className={c('wb')} data-testid="workbench" data-mode={view ? 'continue' : 'home'}>
      {view ? (
        <>
          <header className={c('topbar')}>
            <div className={c('crumbs')}>
              <span className={c('crumb-dot')} aria-hidden="true" />
              <span className={c('crumb-current')}>工作台</span>
            </div>
            <div className={c('topbar-right')}>
              <div className={c('data-chip')} aria-label="当前数据">
                <FileText className={c('icon')} />
                <span className={c('file-name')}>{leftHero.fileName}</span>
                <span className={c('chip-sep')} aria-hidden="true" />
                <span>{leftHero.rowCount.toLocaleString('zh-CN')} 行 × {leftHero.columnCount} 列</span>
                <span>v{dataVersion}</span>
                {isSample ? (
                  <>
                    <span className={c('chip-sep')} aria-hidden="true" />
                    <span>示例数据</span>
                  </>
                ) : null}
                <span className={c('chip-sep')} aria-hidden="true" />
                <span className={c('status', view.statusTone === 'done' ? 'done' : 'pending')}>
                  <span className={c('status-dot')} />
                  {view.statusLabel}
                </span>
              </div>
              <Link href="/import" className={c('text-btn')}>
                <RefreshCw className={c('icon')} />
                导入新文件
              </Link>
            </div>
          </header>

          <section className={c('hero')} aria-labelledby="home-title">
            <div className={c('hero-copy')}>
              <div className={c('hero-kicker')}>继续上次处理</div>
              <h1 id="home-title">
                {view.headline.before}
                {view.headline.count !== null ? (
                  <span className={c('h1-count')}>{view.headline.count}</span>
                ) : null}
                {view.headline.after}
                {view.headline.secondLine !== undefined ? (
                  <>
                    <br />
                    {view.headline.secondLine}
                  </>
                ) : null}
              </h1>
              <p className={c('hero-sub')} style={{ whiteSpace: 'pre-line' }}>
                {view.description}
              </p>
              <div className={c('hero-actions')}>
                <Link href={view.primaryAction.href} className={c('btn', 'btn-dark')}>
                  {view.primaryAction.label}
                  <ArrowRight className={c('icon')} />
                </Link>
                <Link href={view.secondaryAction.href} className={c('btn', 'btn-soft')}>
                  <FileText className={c('icon')} />
                  {view.secondaryAction.label}
                </Link>
              </div>
              <div className={c('hero-meta')}>
                <span><ShieldCheck className={c('icon')} />数据版本 v{dataVersion}</span>
                <span><Check className={c('icon')} />所有结论只在本机呈现</span>
              </div>
            </div>
            <ContinueVisual
              view={view}
              fileName={leftHero.fileName}
              rowCount={leftHero.rowCount}
              columnCount={leftHero.columnCount}
              dataVersion={dataVersion}
            />
          </section>
        </>
      ) : (
        <>
          <header className={c('topbar')}>
            <div className={c('crumbs')}>
              <span className={c('crumb-dot')} aria-hidden="true" />
              <span className={c('crumb-current')}>工作台</span>
            </div>
            <div className={c('topbar-right')}>
              <div className={c('privacy-pill')}>
                <ShieldCheck className={c('icon')} />
                本地处理 · 原始数据不上传
              </div>
            </div>
          </header>

          <section className={c('hero')} aria-labelledby="home-title">
            <div className={c('hero-copy')}>
              <div className={c('hero-kicker')}>本地优先的研究数据工作台</div>
              <h1 id="home-title">
                让数据先被理解，<br />再被使用<span className={c('hero-dot')}>。</span>
              </h1>
              <p className={c('hero-sub')}>
                从一份表开始，完成本地质检、AI 分析与可复现导出。<br />
                原始数据始终留在你的浏览器里。
              </p>
              <div className={c('hero-actions')}>
                <Link href="/import" className={c('btn', 'btn-dark')}>
                  <Upload className={c('icon')} />
                  导入数据
                  <ArrowRight className={c('icon')} />
                </Link>
                <button
                  type="button"
                  className={c('btn', 'btn-soft')}
                  disabled={samplePending !== null}
                  data-testid="workbench-sample-hero"
                  onClick={() => void openSample('survey')}
                >
                  <Play className={c('icon')} />
                  {samplePending === 'survey' ? '正在加载示例…' : '体验示例数据'}
                </button>
              </div>
              <div className={c('hero-meta')}>
                <span><Check className={c('icon')} />CSV / XLSX</span>
                <span><Check className={c('icon')} />原始数据不上传</span>
                <span><Check className={c('icon')} />可导出 Word / PDF</span>
              </div>
            </div>
            <LandingReportPreview />
          </section>
        </>
      )}

      {sampleError !== null ? (
        <div className="my-4" ref={sampleErrorRef}>
          <Notice tone="danger" title="示例数据没能加载">
            {sampleError}。可以刷新后重试，或直接上传自己的文件。
          </Notice>
        </div>
      ) : null}

      {view === null ? (
        <section className={c('scenarios-section')} aria-labelledby="scenarios-title">
          <div className={c('section-head')}>
            <div>
              <div className={c('section-kicker')}>三种研究场景</div>
              <h2 id="scenarios-title">从你手上的数据开始。</h2>
            </div>
            <p className={c('section-note')}>选一个场景用示例体验，或直接导入自己的 CSV / XLSX 文件。</p>
          </div>
          <div className={c('scenario-grid')}>
            {SCENARIOS.map((scenario) => {
              const isPending = samplePending === scenario.id;
              const art = SCENARIO_ART[scenario.id];
              return (
                <article className={c('scenario-card')} key={scenario.id} data-testid={`wb-scenario-card-${scenario.id}`}>
                  <ScenarioArt scenarioId={scenario.id} />
                  <div className={c('scenario-body')}>
                    <div className={c('scenario-title-row')}>
                      <h3 className={c('scenario-title')}>{scenario.title}</h3>
                      <span className={c('scenario-badge')}>{art.label}</span>
                    </div>
                    <p className={c('scenario-desc')}>{scenario.summary}</p>
                    <button
                      type="button"
                      className={c('scenario-link')}
                      disabled={samplePending !== null}
                      data-testid={`wb-scenario-sample-${scenario.id}`}
                      onClick={() => void openSample(scenario.id)}
                    >
                      {isPending ? '正在加载…' : '用这份示例体验'}
                      <ArrowRight className={c('icon')} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      <section className={c('trust-band')} aria-labelledby="trust-title">
        <div className={c('trust-copy')}>
          <div className={c('trust-kicker')}>本地优先 · 可复核</div>
          <h2 id="trust-title">数据不出浏览器，<br />结论才经得起复核。</h2>
          <p>原始文件不离开本机；AI 只收到统计摘要。每条建议标明依据来源，缺少本地依据的会标为待复核。</p>
        </div>
        <div className={c('trust-points')}>
          <div className={c('trust-point')}>
            <div className={c('trust-index')}>01</div>
            <h3>本地处理</h3>
            <p>CSV / XLSX 在浏览器中解析，原始行数据不上传。</p>
          </div>
          <div className={c('trust-point')}>
            <div className={c('trust-index')}>02</div>
            <h3>证据可核对</h3>
            <p>每条结论标明依据来源；缺少本地检查依据的会标为「待复核」。</p>
          </div>
          <div className={c('trust-point')}>
            <div className={c('trust-index')}>03</div>
            <h3>结果可复现</h3>
            <p>清洗动作、脚本与报告由同一份留痕生成。</p>
          </div>
        </div>
      </section>

      <footer className={c('home-footer')}>
        <span>科研数据质量治理 Agent · 本地优先</span>
        <span>每一步可核对 · 结果可复现</span>
      </footer>
    </div>
  );
}
