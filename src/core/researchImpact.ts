import { isMissingValue, type CellValue, type Dataset } from './types';
import { isZeroPaddedNumber, parseNumeric } from './numeric';
import { medianOf, stdDevOf } from './stats';

export const MAX_IMPACT_GROUPS = 12;

export interface ImpactStats {
  rows: number;
  numeric: number;
  missing: number;
  excluded: number;
  mean: number | null;
  median: number | null;
  stdDev: number | null;
}
export interface ImpactGroup {
  label: string;
  before: ImpactStats;
  after: ImpactStats;
}
export interface ResearchImpact {
  field: string;
  groupBy?: string;
  before: ImpactStats;
  after: ImpactStats;
  groups: ImpactGroup[];
  ungrouped: [number, number];
  reversals: { first: string; second: string; beforeGap: number; afterGap: number }[];
  /** 清洗前或后出现均值并列的组对数；并列不等于「排序稳定」。 */
  ties: number;
}

type Bucket = { rows: number; missing: number; values: number[] };
const bucket = (): Bucket => ({ rows: 0, missing: 0, values: [] });

function collect(target: Bucket, missing: boolean, number: number | null) {
  target.rows++;
  if (missing) target.missing++;
  else if (number !== null) target.values.push(number);
}

const finite = (n: number) => Number.isFinite(n) ? n : null;

function summarize({ rows, missing, values }: Bucket): ImpactStats {
  const numeric = values.length;
  // 与缺失码试算使用相同的在线均值。空样本不报 0，单例不解读离散度。
  let mean = 0;
  values.forEach((value, i) => { mean = mean * (i / (i + 1)) + value / (i + 1); });
  return {
    rows, missing, numeric, excluded: rows - missing - numeric,
    mean: numeric ? finite(mean) : null,
    median: numeric ? finite(medianOf(values)) : null,
    stdDev: numeric > 1 ? finite(stdDevOf(values)) : null,
  };
}

function uniqueColumn(dataset: Dataset, field: string) {
  const matches = dataset.columns.filter((c) => c.name === field);
  return matches.length === 1 && matches[0]?.values.length === dataset.rowCount ? matches[0] : null;
}

function gap(a: number | null, b: number | null) {
  if (a === null || b === null) return null;
  const diff = a - b;
  return Math.abs(diff) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b)) ? 0 : finite(diff);
}

export type ImpactResult = { impact: ResearchImpact; error?: never } | { error: string; impact?: never };

/** 分别聚合前后两个快照。删行或归并后不能再用原行号关联两张表。 */
export function analyzeImpact(before: Dataset, after: Dataset, field: string, groupBy?: string): ImpactResult {
  if (groupBy === field) return { error: '分组字段与分析指标不能相同。' };
  const groups = new Map<string, [Bucket, Bucket]>();
  const totals = [bucket(), bucket()] as const;
  const ungrouped: [number, number] = [0, 0];
  for (const side of [0, 1] as const) {
    const dataset = side === 0 ? before : after;
    const column = uniqueColumn(dataset, field);
    const group = groupBy ? uniqueColumn(dataset, groupBy) : null;
    if (!column || (groupBy && !group)) return { error: '字段不存在、重名或行数不一致，请检查表头。' };
    for (let i = 0; i < dataset.rowCount; i++) {
      const raw: CellValue = column.values[i] ?? null;
      const missing = isMissingValue(raw);
      const value = missing || isZeroPaddedNumber(raw) ? null : parseNumeric(raw);
      collect(totals[side], missing, value);
      if (!group) continue;
      const key = group.values[i];
      if (isMissingValue(key)) { ungrouped[side]++; continue; }
      // 按显示原文分组，区分 01 与 1，不做大小写归一或语义归并。
      const label = String(key);
      let pair = groups.get(label);
      if (!pair) {
        if (groups.size >= MAX_IMPACT_GROUPS) return { error: '分组超过 12 个，请改选类别更少的字段或取消分组。' };
        pair = [bucket(), bucket()];
        groups.set(label, pair);
      }
      collect(pair[side], missing, value);
    }
  }
  const rows = [...groups].map(([label, pair]) => ({
    label, before: summarize(pair[0]), after: summarize(pair[1]),
  }));
  const reversals: ResearchImpact['reversals'] = [];
  let ties = 0;
  for (const [i, left] of rows.entries()) {
    for (const right of rows.slice(i + 1)) {
      const beforeGap = gap(left.before.mean, right.before.mean);
      const afterGap = gap(left.after.mean, right.after.mean);
      if (beforeGap === 0 || afterGap === 0) ties++;
      if (beforeGap !== null && afterGap !== null &&
        ((beforeGap > 0 && afterGap < 0) || (beforeGap < 0 && afterGap > 0))) {
        reversals.push({ first: left.label, second: right.label, beforeGap, afterGap });
      }
    }
  }
  // 图表和提示优先展示均值差变化最大的反转；并列顺序只作权重相同的稳定兜底。
  reversals.sort((a, b) =>
    Math.max(Math.abs(b.beforeGap), Math.abs(b.afterGap)) -
    Math.max(Math.abs(a.beforeGap), Math.abs(a.afterGap)));
  return { impact: { field, groupBy, before: summarize(totals[0]), after: summarize(totals[1]),
    groups: rows, reversals, ties, ungrouped } };
}
