import { parseNumeric, type Dataset, type DatasetProfile } from '@/core';
import type { z } from 'zod';
import type { TOOL_INPUT_SCHEMAS } from '@/agent/shared/toolSchemas';
import { topMissingRates } from './missingRate';

export type RecommendChartInput = z.infer<typeof TOOL_INPUT_SCHEMAS.recommend_chart>;

/**
 * 一张候选图表的**渲染模型**。
 *
 * 这里只保存浏览器即将画的标签/数值，不回填给模型。服务端看不到、也不会
 * 收到这些数组 —— 这是本功能「图表数据不出本机」的具体边界。
 */
export interface RecommendedChart {
  kind: RecommendChartInput['kind'];
  title: string;
  reason: string;
  chartType: 'bar' | 'pie';
  labels: string[];
  values: number[];
  /** 百分比图与计数图的 tooltip/文案口径不同 */
  valueKind: 'percent' | 'count';
  /** 横向柱状图用于长字段名（例如缺失率排行） */
  horizontal?: boolean;
  caption: string;
  ariaLabel: string;
  column?: string;
  downloadFileName: string;
}

export type RecommendedChartResult =
  | { ok: true; chart: RecommendedChart }
  | { ok: false; error: string };

function formatNumber(value: number): string {
  return Number(value.toFixed(3)).toLocaleString('zh-CN');
}

function safeFileName(value: string): string {
  const cleaned = value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim().slice(0, 60);
  return cleaned === '' ? 'AI图表' : cleaned;
}

function missingRateChart(input: RecommendChartInput, profile: DatasetProfile): RecommendedChartResult {
  const summary = topMissingRates(profile.columns);
  if (summary.bars.length === 0) {
    return {
      ok: false,
      error: '这份数据没有缺失值，无法生成缺失率图。请改用 category-distribution 或 numeric-distribution。',
    };
  }

  return {
    ok: true,
    chart: {
      kind: 'missing-rate',
      title: input.title,
      reason: input.reason,
      chartType: 'bar',
      labels: summary.bars.map((bar) => bar.name),
      values: summary.bars.map((bar) => bar.percent),
      valueKind: 'percent',
      horizontal: true,
      caption:
        summary.totalWithMissing > summary.bars.length
          ? `共 ${summary.totalWithMissing} 列有缺失，图中展示前 ${summary.bars.length} 列。`
          : `共 ${summary.bars.length} 列有缺失。`,
      ariaLabel: `缺失率图「${input.title}」：${summary.bars
        .map((bar) => `${bar.name} ${bar.percent.toFixed(1)}%（缺失 ${bar.missingCount} 行）`)
        .join('，')}`,
      downloadFileName: `${safeFileName(input.title)}.png`,
    },
  };
}

function findColumn(
  input: RecommendChartInput,
  profile: DatasetProfile,
  accepted: readonly string[],
  kindLabel: string,
): { column: DatasetProfile['columns'][number] } | { error: string } {
  if (input.kind === 'missing-rate') {
    return { error: 'missing-rate 不需要列名。' };
  }
  const column = profile.columns.find((item) => item.name === input.column);
  if (column === undefined) {
    return {
      error: `数据里没有名为「${input.column}」的列。现有列：${profile.columns.map((item) => item.name).join('、')}`,
    };
  }
  if (!accepted.includes(column.type)) {
    return {
      error: `「${column.name}」的类型是「${column.type}」，不能作为${kindLabel}。请换一个字段，或改用其它图表种类。`,
    };
  }
  return { column };
}

function categoryDistributionChart(
  input: RecommendChartInput,
  profile: DatasetProfile,
): RecommendedChartResult {
  const found = findColumn(input, profile, ['category', 'boolean'], '分类分布图');
  if ('error' in found) return { ok: false, error: found.error };
  const column = found.column;
  const entries = Object.entries(column.valueDistribution ?? {})
    .filter(([, count]) => count > 0)
    .sort(([leftName, leftCount], [rightName, rightCount]) =>
      rightCount - leftCount || leftName.localeCompare(rightName, 'zh-Hans-CN'));
  if (entries.length === 0) {
    return { ok: false, error: `「${column.name}」没有可用于分布图的取值。` };
  }

  const top = entries.slice(0, 7);
  const rest = entries.slice(7);
  const labels = top.map(([name]) => name);
  const values = top.map(([, count]) => count);
  if (rest.length > 0) {
    labels.push(`其他（${rest.length} 项）`);
    values.push(rest.reduce((sum, [, count]) => sum + count, 0));
  }

  return {
    ok: true,
    chart: {
      kind: 'category-distribution',
      title: input.title,
      reason: input.reason,
      chartType: 'pie',
      labels,
      values,
      valueKind: 'count',
      caption: `「${column.name}」共 ${entries.length} 个取值${rest.length > 0 ? '，展示前 7 个，其余合并为其他' : ''}${
        column.missingCount > 0 ? `；缺失 ${column.missingCount} 行未计入` : ''
      }。`,
      ariaLabel: `分类分布图「${input.title}」（${column.name}）：${labels
        .map((label, index) => `${label} ${values[index] ?? 0} 次`)
        .join('，')}`,
      column: column.name,
      downloadFileName: `${safeFileName(input.title)}.png`,
    },
  };
}

function numericDistributionChart(
  input: RecommendChartInput,
  dataset: Dataset,
  profile: DatasetProfile,
): RecommendedChartResult {
  const found = findColumn(input, profile, ['number'], '数值分布图');
  if ('error' in found) return { ok: false, error: found.error };
  const columnProfile = found.column;
  const column = dataset.columns.find((item) => item.name === columnProfile.name);
  if (column === undefined) {
    return { ok: false, error: `数据集里找不到列「${columnProfile.name}」。` };
  }

  const numbers = column.values
    .map((value) => parseNumeric(value))
    .filter((value): value is number => value !== null);
  if (numbers.length === 0) {
    return { ok: false, error: `「${columnProfile.name}」没有可用的数值，无法生成数值分布图。` };
  }

  let min = Infinity;
  let max = -Infinity;
  for (const value of numbers) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const binCount = min === max ? 1 : 8;
  const width = min === max ? 0 : (max - min) / binCount;
  const counts = new Array<number>(binCount).fill(0);
  for (const value of numbers) {
    const index = width === 0 ? 0 : Math.min(binCount - 1, Math.floor((value - min) / width));
    counts[index] = (counts[index] ?? 0) + 1;
  }
  const labels = Array.from({ length: binCount }, (_, index) => {
    if (width === 0) return formatNumber(min);
    const low = min + index * width;
    const high = min + (index + 1) * width;
    return `${formatNumber(low)}–${formatNumber(high)}`;
  });

  return {
    ok: true,
    chart: {
      kind: 'numeric-distribution',
      title: input.title,
      reason: input.reason,
      chartType: 'bar',
      labels,
      values: counts,
      valueKind: 'count',
      caption: `「${columnProfile.name}」${numbers.length} 个有效数值，${
        columnProfile.missingCount > 0 ? `缺失 ${columnProfile.missingCount} 行未计入，` : ''
      }${binCount === 1 ? '数值都相同' : `按等宽分成 ${binCount} 组`}。`,
      ariaLabel: `数值分布图「${input.title}」（${columnProfile.name}）：${labels
        .map((label, index) => `${label} ${counts[index] ?? 0} 个`)
        .join('，')}`,
      column: columnProfile.name,
      downloadFileName: `${safeFileName(input.title)}.png`,
    },
  };
}

export function buildRecommendedChart(
  input: RecommendChartInput,
  dataset: Dataset,
  profile: DatasetProfile,
): RecommendedChartResult {
  switch (input.kind) {
    case 'missing-rate':
      return missingRateChart(input, profile);
    case 'category-distribution':
      return categoryDistributionChart(input, profile);
    case 'numeric-distribution':
      return numericDistributionChart(input, dataset, profile);
  }
}
