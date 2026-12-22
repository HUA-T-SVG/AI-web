import {
  isMissingValue, isZeroPaddedNumber, parseNumeric, previewCleaningResult,
  type CellValue, type CleaningAction, type CleaningComparison, type CleaningComparisonDecision,
  type ComparisonMetrics, type Dataset,
} from '@/core';

export const COMPARISON_LABELS = {
  'as-missing': '转为缺失',
  keep: '保留并标记复核',
} as const;

function metricsOf(values: CellValue[]): ComparisonMetrics {
  let validNumeric = 0;
  let missing = 0;
  let mean = 0;
  for (const value of values) {
    if (isMissingValue(value)) {
      missing++;
      continue;
    }
    const number = isZeroPaddedNumber(value) ? null : parseNumeric(value);
    if (number === null) continue;
    validNumeric++;
    mean = mean * ((validNumeric - 1) / validNumeric) + number / validNumeric;
  }
  return { validNumeric, missing, missingRate: values.length === 0 ? 0 : missing / values.length,
    mean: validNumeric > 0 && Number.isFinite(mean) ? mean : null };
}

function actionFor(column: string, code: string, choice: CleaningComparisonDecision['choice'], rationale: string): CleaningAction {
  return {
    action: choice === 'as-missing' ? 'set_code_missing' : 'review_keep_missing_code',
    columns: [column],
    params: { column, code },
    rationale,
  };
}

/** 保留待复核只看当前数据，匹配口径与执行器一致。 */
export function containsComparisonCode(dataset: Dataset, column: string, code: string): boolean {
  return dataset.columns.some((entry) => entry.name === column && entry.values.some((value) =>
    (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) && String(value) === code));
}

export function compareMissingCode(dataset: Dataset, column: string, code: string): CleaningComparison | null {
  return trialMissingCode(dataset, column, code)?.comparison ?? null;
}

/** 试算快照只供本地统计复用，不能随决定序列化到报告或动作中。 */
export function trialMissingCode(dataset: Dataset, column: string, code: string) {
  const index = dataset.columns.findIndex((entry) => entry.name === column);
  if (index < 0 || !code.trim() || code.length > 80) return null;
  const preview = previewCleaningResult(dataset, [actionFor(column, code, 'as-missing', '清洗口径试算')]);
  if (preview.skippedActions > 0) return null;
  // 与执行器同一判据：字符串或有限数字，按 String(value) 逐字匹配（999 不匹配 0999）
  const matchingRowIndices = dataset.columns[index]!.values.flatMap((value, row) =>
    (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) &&
      String(value) === code ? [row] : []);
  const comparison: CleaningComparison = {
    column, code, matchingRows: preview.changedCells, matchingRowIndices,
    asMissing: metricsOf(preview.dataset.columns[index]!.values),
    keep: metricsOf(dataset.columns[index]!.values),
  };
  return { comparison, dataset: preview.dataset };
}

export function actionForComparison(decision: CleaningComparisonDecision): CleaningAction {
  const { column, code, choice, reason } = decision;
  return { ...actionFor(column, code, choice, reason), comparison: decision };
}

export function formatComparisonRate(rate: number) {
  return rate.toLocaleString('zh-CN', { style: 'percent', maximumFractionDigits: 2 });
}

export function formatComparisonMean(mean: number | null) {
  return mean === null ? '不可计算' : mean.toLocaleString('zh-CN', { maximumSignificantDigits: 7 });
}
