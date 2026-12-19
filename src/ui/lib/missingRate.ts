import type { ColumnProfile } from '@/core';

/** 图表最多展示多少列。列多时只取缺失率最高的，完整明细仍在列画像里。 */
export const MISSING_RATE_CHART_LIMIT = 10;

export interface MissingRateBar {
  name: string;
  missingCount: number;
  /** 百分比数值（0–100），保留一位小数，直接给图表和文案用 */
  percent: number;
}

export interface MissingRateSummary {
  bars: MissingRateBar[];
  /** 有缺失的列数，不受 Top N 截断影响 */
  totalWithMissing: number;
}

/**
 * 取缺失率最高的若干列。
 *
 * 缺失率为 0 的列不进图：它们会把重点淹没，且「没有缺失」本身不需要用柱子表示。
 * 排序在相等时按列名，保证同一次数据在图上位置稳定。
 */
export function topMissingRates(
  columns: readonly ColumnProfile[],
  limit: number = MISSING_RATE_CHART_LIMIT,
): MissingRateSummary {
  const withMissing = columns
    .filter((column) => column.missingCount > 0 && column.missingRate > 0)
    .sort(
      (left, right) =>
        right.missingRate - left.missingRate || left.name.localeCompare(right.name, 'zh-Hans-CN'),
    );

  return {
    totalWithMissing: withMissing.length,
    bars: withMissing.slice(0, Math.max(0, limit)).map((column) => ({
      name: column.name,
      missingCount: column.missingCount,
      percent: Math.round(column.missingRate * 1000) / 10,
    })),
  };
}
