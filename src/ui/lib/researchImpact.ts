import type { ImpactStats, ResearchImpact } from '@/core/researchImpact';
import { formatComparisonRate } from './cleaningComparison';

export type ImpactScope = 'trial' | 'batch' | 'result';
export const impactLabels = {
  trial: ['保留原值', '转为缺失'],
  batch: ['执行前', '整批试算'],
  result: ['原始数据', '当前数据'],
} as const;

const MAX_IMPACT_FRACTION_DIGITS = 15;

/**
 * 展示精度要能分辨真实差异。
 *
 * 原先把均值统一按 7 位有效数字展示，10,000,004 与 10,000,001 都会显示成
 * 10,000,000，同时页面又提示组间排序反转。这里按参与展示的实数统计量之间的
 * 最小非零差值决定小数位，至少保留 4 位、最多 15 位；整数计数不参与精度判断。
 * 只放大到足以区分的程度，避免常规数据被无意义地拉长。
 */
function fractionDigitsFor(impact: ResearchImpact): number {
  const diffs: number[] = [];
  const add = (a: number | null | undefined, b: number | null | undefined) => {
    if (typeof a !== 'number' || typeof b !== 'number') return;
    const diff = Math.abs(a - b);
    if (Number.isFinite(diff) && diff > 0) diffs.push(diff);
  };
  add(impact.before.mean, impact.after.mean);
  add(impact.before.median, impact.after.median);
  add(impact.before.stdDev, impact.after.stdDev);
  for (const group of impact.groups) {
    add(group.before.mean, group.after.mean);
    add(group.before.median, group.after.median);
    add(group.before.stdDev, group.after.stdDev);
  }
  for (let i = 0; i < impact.groups.length; i++) {
    for (let j = i + 1; j < impact.groups.length; j++) {
      add(impact.groups[i]!.before.mean, impact.groups[j]!.before.mean);
      add(impact.groups[i]!.after.mean, impact.groups[j]!.after.mean);
    }
  }
  if (diffs.length === 0) return 4;
  const min = Math.min(...diffs);
  return Math.min(MAX_IMPACT_FRACTION_DIGITS, Math.max(4, Math.ceil(-Math.log10(min)) + 1));
}

type Formatter = (value: number | null | undefined) => string;

function formatterFor(impact: ResearchImpact): Formatter {
  const digits = fractionDigitsFor(impact);
  return (value) => {
    if (value === null || value === undefined || !Number.isFinite(value)) return '不可计算';
    return (Object.is(value, -0) ? 0 : value).toLocaleString('zh-CN', { maximumFractionDigits: digits });
  };
}

function signed(n: number, fmt: Formatter) {
  return Number.isFinite(n) ? (n > 0 ? '+' : '') + fmt(n) : '—';
}

function change(a: number | null, b: number | null, fmt: Formatter) {
  if (a === null || b === null) return '—';
  return Math.abs(b - a) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-12 ? '0' : signed(b - a, fmt);
}

function rate(s: ImpactStats) {
  return s.rows ? s.missing / s.rows : null;
}

function rateChange(x: number, y: number, fmt: Formatter) {
  const points = (y - x) * 100;
  const amount = Math.abs(points) < 0.01 && points !== 0
    ? signed(points, fmt)
    : points.toLocaleString('zh-CN', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  return amount + ' 个百分点';
}

export function impactRows(impact: ResearchImpact) {
  const { before: a, after: b } = impact;
  const fmt = formatterFor(impact);
  const x = rate(a), y = rate(b);
  const line = (label: string, key: keyof ImpactStats) =>
    [label, fmt(a[key]), fmt(b[key]), change(a[key], b[key], fmt)];
  return [
    line('数据行数', 'rows'), line('有效数值样本', 'numeric'), line('缺失数', 'missing'),
    ['缺失率', x === null ? '不可计算' : formatComparisonRate(x), y === null ? '不可计算' : formatComparisonRate(y),
      x === null || y === null ? '—' : rateChange(x, y, fmt)],
    line('均值', 'mean'), line('中位数', 'median'), line('总体标准差', 'stdDev'),
    ...((a.excluded || b.excluded) ? [line('未纳入统计的非空值', 'excluded')] : []),
  ];
}

export function groupRows(impact: ResearchImpact) {
  const fmt = formatterFor(impact);
  return impact.groups.map(({ label, before, after }) => [
    label, String(before.numeric) + ' → ' + after.numeric,
    fmt(before.mean), fmt(after.mean), change(before.mean, after.mean, fmt),
  ]);
}

export const impactMethod = '均值、中位数与总体标准差只用可解析的数值，排除前导零编码。有效数值不足 2 个时不展示标准差。缺失率以各自的全部数据行为分母。仅作描述性比较，不推断因果或统计显著性。';

export function impactNotes(i: ResearchImpact): string[] {
  const notes: string[] = [];
  const { before: a, after: b } = i;
  const fmt = formatterFor(i);
  if (i.reversals.length) {
    notes.push('组间均值高低发生反转，结果对清洗口径敏感。请核对组别、缺失码定义和各组样本量。');
    for (const r of i.reversals.slice(0, 3)) {
      notes.push('「' + r.first + '」减「' + r.second + '」的均值差从 ' + signed(r.beforeGap, fmt) + ' 变为 ' + signed(r.afterGap, fmt) + '。');
    }
    if (i.reversals.length > 3) notes.push('共 ' + i.reversals.length + ' 对反转，按均值差变化幅度列出前 3 对。');
  }
  if (a.mean === null || b.mean === null) {
    notes.push('至少一侧无法计算均值，不能判断均值变化。');
  } else {
    const delta = change(a.mean, b.mean, fmt);
    notes.push('有效数值样本 ' + a.numeric + ' → ' + b.numeric + '，均值' +
      (delta === '0' ? '保持在 ' + fmt(a.mean) : '从 ' + fmt(a.mean) + ' 变为 ' + fmt(b.mean) + '（变化 ' + delta + '）') + '。');
  }
  if (i.groupBy) {
    const comparable = i.groups.filter(g => g.before.mean !== null && g.after.mean !== null);
    if (i.ungrouped.some(Boolean)) notes.push('分组字段为空的记录 ' + i.ungrouped.join(' → ') + ' 行，计入总体，未参与分组。');
    if (i.ties > 0) notes.push('部分组在清洗前或后均值并列，不能把「未发现均值高低反转」直接解读为排序稳健。');
    if (comparable.length < 2) notes.push('前后都有有效均值的组不足两组，无法比较组间顺序。');
    else if (!i.reversals.length) notes.push('可比较的组中未发现均值高低反转。');
    if (comparable.length < i.groups.length) notes.push('部分组缺少可比均值，已跳过这些组的顺序判断。');
    if (i.groups.some(g => g.before.rows !== g.after.rows)) notes.push('分组人数或记录数发生变化，请核对样本构成。');
    if (i.groups.some(g => g.before.numeric === 1 || g.after.numeric === 1)) notes.push('部分组只有一个有效数值，解读时请注意样本量。');
  }
  return notes;
}

/**
 * 导出分享前提示。
 *
 * 这些文字不会进入模型请求；它们只用于界面、打印版/Word 和 JSON 导出，
 * 避免用户把带分组名称的本地文件直接公开分享。个人标识列只按列名尽力过滤，
 * 不能承诺识别所有编号/账号字段，所以提示里明确写「仍可能漏掉」。
 */
export function impactShareWarnings(i: ResearchImpact): string[] {
  const warnings: string[] = [];
  if (i.groups.length > 0) {
    warnings.push('本分析包含分组名称与各组样本量；个人标识列只按列名过滤，仍可能漏掉编号、账号等字段，分享前请核对并去标识。');
  }
  const small = i.groups.some(g => [g.before, g.after].some(s =>
    (s.rows > 0 && s.rows < 5) || (s.numeric > 0 && s.numeric < 5)));
  if (small) warnings.push('部分组样本量少于 5 条记录或有效数值，分组名称与样本量可能增加再识别风险，请谨慎分享。');
  return warnings;
}

export function collectImpactShareWarnings(
  impacts: readonly (ResearchImpact | null | undefined)[],
): string[] {
  return [...new Set(impacts.flatMap((item) => item ? impactShareWarnings(item) : []))];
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
      ...impactShareWarnings(i),
    ],
  };
}
