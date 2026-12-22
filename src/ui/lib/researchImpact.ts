import type { ImpactStats, ResearchImpact } from '@/core/researchImpact';
import { formatComparisonMean, formatComparisonRate } from './cleaningComparison';

export type ImpactScope = 'trial' | 'batch' | 'result';
export const impactLabels = {
  trial: ['保留原值', '转为缺失'],
  batch: ['执行前', '整批试算'],
  result: ['原始数据', '当前数据'],
} as const;

const fmt = formatComparisonMean;
function signed(n: number) {
  return Number.isFinite(n) ? (n > 0 ? '+' : '') + fmt(n) : '—';
}

function change(a: number | null, b: number | null) {
  if (a === null || b === null) return '—';
  return Math.abs(b - a) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-12 ? '0' : signed(b - a);
}

function rate(s: ImpactStats) {
  return s.rows ? s.missing / s.rows : null;
}

function rateChange(x: number, y: number) {
  const points = (y - x) * 100;
  const amount = Math.abs(points) < 0.01 && points !== 0
    ? signed(points)
    : points.toLocaleString('zh-CN', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  return amount + ' 个百分点';
}

export function impactRows({ before: a, after: b }: ResearchImpact) {
  const x = rate(a), y = rate(b);
  const line = (label: string, key: keyof ImpactStats) =>
    [label, fmt(a[key]), fmt(b[key]), change(a[key], b[key])];
  return [
    line('数据行数', 'rows'), line('有效数值样本', 'numeric'), line('缺失数', 'missing'),
    ['缺失率', x === null ? '不可计算' : formatComparisonRate(x), y === null ? '不可计算' : formatComparisonRate(y),
      x === null || y === null ? '—' : rateChange(x, y)],
    line('均值', 'mean'), line('中位数', 'median'), line('总体标准差', 'stdDev'),
    ...((a.excluded || b.excluded) ? [line('未纳入统计的非空值', 'excluded')] : []),
  ];
}

export function groupRows(impact: ResearchImpact) {
  return impact.groups.map(({ label, before, after }) => [
    label, String(before.numeric) + ' → ' + after.numeric,
    fmt(before.mean), fmt(after.mean), change(before.mean, after.mean),
  ]);
}

export const impactMethod = '均值、中位数与总体标准差只用可解析的数值，排除前导零编码。有效数值不足 2 个时不展示标准差。缺失率以各自的全部数据行为分母。仅作描述性比较，不推断因果或统计显著性。';

export function impactNotes(i: ResearchImpact): string[] {
  const notes: string[] = [];
  const { before: a, after: b } = i;
  if (i.reversals.length) {
    notes.push('组间均值高低发生反转，结果对清洗口径敏感。请核对组别、缺失码定义和各组样本量。');
    for (const r of i.reversals.slice(0, 3)) {
      notes.push('「' + r.first + '」减「' + r.second + '」的均值差从 ' + signed(r.beforeGap) + ' 变为 ' + signed(r.afterGap) + '。');
    }
    if (i.reversals.length > 3) notes.push('共 ' + i.reversals.length + ' 对反转，仅列出前 3 对。');
  }
  if (a.mean === null || b.mean === null) {
    notes.push('至少一侧无法计算均值，不能判断均值变化。');
  } else {
    const delta = change(a.mean, b.mean);
    notes.push('有效数值样本 ' + a.numeric + ' → ' + b.numeric + '，均值' +
      (delta === '0' ? '保持在 ' + fmt(a.mean) : '从 ' + fmt(a.mean) + ' 变为 ' + fmt(b.mean) + '（变化 ' + delta + '）') + '。');
  }
  if (i.groupBy) {
    const comparable = i.groups.filter(g => g.before.mean !== null && g.after.mean !== null);
    if (i.ungrouped.some(Boolean)) notes.push('分组字段为空的记录 ' + i.ungrouped.join(' → ') + ' 行，计入总体，未参与分组。');
    if (comparable.length < 2) notes.push('前后都有有效均值的组不足两组，无法比较组间顺序。');
    else if (!i.reversals.length) notes.push('可比较的组中未发现均值高低反转。');
    if (comparable.length < i.groups.length) notes.push('部分组缺少可比均值，已跳过这些组的顺序判断。');
    if (i.groups.some(g => g.before.rows !== g.after.rows)) notes.push('分组人数或记录数发生变化，请核对样本构成。');
    if (i.groups.some(g => g.before.numeric === 1 || g.after.numeric === 1)) notes.push('部分组只有一个有效数值，解读时请注意样本量。');
  }
  return notes;
}

export function impactReport(i: ResearchImpact, scope: ImpactScope) {
  const [a, b] = impactLabels[scope];
  return {
    title: '科研结论影响分析（' + a + ' → ' + b + '）',
    lines: [
      '指标「' + i.field + '」' + (i.groupBy ? '，按「' + i.groupBy + '」分组' : '') + '。变化按后者减前者计算。',
      ...impactNotes(i),
      ...impactRows(i).map(([label, x, y, delta]) => label + '　' + x + ' → ' + y + '（' + delta + '）'),
      ...groupRows(i).map(([label, count, x, y]) => '「' + label + '」有效样本 ' + count + '，均值 ' + x + ' → ' + y + '。'),
      impactMethod,
    ],
  };
}
