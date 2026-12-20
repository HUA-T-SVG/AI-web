'use client';

import { usePathname } from 'next/navigation';
import { FileSpreadsheet, History } from 'lucide-react';
import { Badge } from '@/ui/components/base/Badge';
import { useDatasetStore } from '@/ui/stores/datasetStore';
import { useProvenanceStore } from '@/ui/stores/provenanceStore';
import { useScenarioStore } from '@/ui/stores/scenarioStore';
import { scenarioById } from '@/ui/lib/scenarios';

const PAGE_LABELS: Readonly<Record<string, string>> = {
  '/analysis': 'AI 分析',
  '/check': '质量检查',
  '/export': '报告与导出',
  '/rules': '领域规则库',
};

/**
 * 全局文件上下文条（设计文档第一节）。
 *
 * 所有工作页顶部固定显示「当前在看哪份文件、多大、第几版」—— 用户从检查页跳到
 * 导出页时，不必再靠记忆确认自己还在同一份数据上。导入页本身有文件栏，这里不重复。
 *
 * 版本号是「当前工作数据」的修订号：载入 +1，每次清洗/撤销再 +1。
 * 旧结论属于哪个版本，靠它对照；对不上就不该再被当作当前结论。
 */
export function DataContextBar() {
  const pathname = usePathname();
  const parseResult = useDatasetStore((state) => state.parseResult);
  const workingDataset = useDatasetStore((state) => state.workingDataset);
  const dataVersion = useDatasetStore((state) => state.dataVersion);
  const checksStatus = useDatasetStore((state) => state.checksStatus);
  const checksVersion = useDatasetStore((state) => state.checksVersion);
  const restored = useDatasetStore((state) => state.restored);
  const isSample = useDatasetStore((state) => state.isSample);
  // 场景跟着文件走（见 scenarioStore）：没有选场景时不渲染徽章，而不是写「未选择」
  const selectedScenarioId = useScenarioStore((state) => state.scenarioId);
  const scenario = scenarioById(selectedScenarioId);
  const appliedSteps = useProvenanceStore((state) => state.steps.length);
  const original = useProvenanceStore((state) => state.original);
  const current = useProvenanceStore((state) => state.current);

  if (parseResult === null || pathname === '/' || pathname === '/import') return null;

  const { meta } = parseResult;
  // 清洗后行×列可能已经变了，显示当前工作数据而不是最初的导入数据
  const dataset = workingDataset ?? parseResult.dataset;
  const dataChanged = current !== null && original !== null && current !== original;
  const verdict =
    checksStatus === 'done'
      ? { tone: 'success' as const, text: '检查完成' }
      : checksStatus === 'running'
        ? { tone: 'brand' as const, text: '检查中' }
        : checksStatus === 'failed'
          ? { tone: 'medium' as const, text: '结论未知' }
          : { tone: 'neutral' as const, text: '尚未检查' };
  const staleCheck =
    checksStatus === 'done' && checksVersion !== null && checksVersion !== dataVersion;

  return (
    <div
      data-testid="data-context"
      className="px-4 pt-4 sm:px-6 lg:px-10"
    >
      <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 text-xs">
          <span
            className="h-1.5 w-1.5 rounded-full bg-ai-500 shadow-[0_0_0_4px_rgba(255,105,0,0.1)]"
            aria-hidden="true"
          />
          <span className="text-ink-muted">工作台</span>
          <span className="text-line-strong" aria-hidden="true">/</span>
          <span className="font-semibold text-ink">{PAGE_LABELS[pathname] ?? '分析'}</span>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-x-2.5 gap-y-1 rounded-full bg-surface/80 px-3.5 py-1.5 text-[11px] text-ink-muted shadow-[0_8px_24px_rgba(20,20,20,0.05),0_0_0_1px_rgba(20,20,20,0.035)] backdrop-blur">
          <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden="true" />
          <span className="max-w-[32ch] truncate font-medium text-ink" title={meta.fileName}>
            {meta.fileName}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {dataset.rowCount.toLocaleString('zh-CN')} 行 × {dataset.columns.length} 列
          </span>
          <Badge tone={dataChanged ? 'brand' : 'neutral'}>
            {dataChanged ? '清洗后数据' : appliedSteps > 0 ? '原始数据 · 已记录决定' : '原始数据'}
          </Badge>
          <Badge tone="neutral">数据版本 v{dataVersion}</Badge>
          {isSample ? <Badge tone="medium">示例数据</Badge> : null}
          {scenario !== null ? (
            <Badge tone="neutral" data-testid="scenario-badge">
              场景：{scenario.title}
            </Badge>
          ) : null}
          <Badge tone={verdict.tone}>{verdict.text}</Badge>
          {staleCheck ? <Badge tone="medium">检查结论属于 v{checksVersion}</Badge> : null}
          {restored !== null ? (
            <span className="inline-flex items-center gap-1">
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              本机恢复的数据
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
