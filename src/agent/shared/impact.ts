import { z } from 'zod';
import type { ResearchImpact } from '@/core/researchImpact';

// 不将字段、组名、统计数值或用户文本交给模型。模型负责选择复核重点，事实由本地渲染。
export const impactSignals = z.strictObject({
  scope: z.enum(['trial', 'batch', 'result']),
  mean: z.enum(['up', 'down', 'stable', 'unknown']),
  median: z.enum(['up', 'down', 'stable', 'unknown']),
  sample: z.enum(['up', 'down', 'stable', 'unknown']),
  spread: z.enum(['up', 'down', 'stable', 'unknown']),
  reversal: z.boolean(),
  ties: z.boolean(),
  groupSizesChanged: z.boolean(),
  sparseGroups: z.boolean(),
  excluded: z.boolean(),
});
export type Signals = z.infer<typeof impactSignals>;
export const interpretation = z.strictObject({
  focus: z.enum(['reversal', 'sample', 'center', 'spread', 'excluded', 'groups', 'baseline']),
  review: z.enum(['strata', 'coverage', 'distribution', 'coding', 'replicate']),
});
export type Interpretation = z.infer<typeof interpretation>;

export function describeSignals(i: ResearchImpact, scope: Signals['scope']): Signals {
  function direction(a: number | null, b: number | null) {
    if (a === null || b === null) return 'unknown';
    return Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-12 ? 'stable' : b > a ? 'up' : 'down';
  }
  const { before: a, after: b } = i;
  return {
    scope, mean: direction(a.mean, b.mean), median: direction(a.median, b.median),
    sample: direction(a.numeric, b.numeric), spread: direction(a.stdDev, b.stdDev),
    reversal: i.reversals.length > 0, ties: i.ties > 0,
    groupSizesChanged: i.groups.some(g => g.before.rows !== g.after.rows),
    sparseGroups: i.groups.some(g => g.before.numeric < 2 || g.after.numeric < 2),
    excluded: a.excluded + b.excluded > 0,
  };
}

export function supportsInterpretation(s: Signals, result: Interpretation) {
  const changed = (d: Signals['mean']) => d === 'up' || d === 'down';
  const allowed = {
    reversal: s.reversal, sample: changed(s.sample), center: changed(s.mean) || changed(s.median),
    spread: changed(s.spread), excluded: s.excluded,
    groups: s.groupSizesChanged || s.sparseGroups || s.ties,
    baseline: true,
  };
  return allowed[result.focus] && (result.review !== 'strata' || s.reversal || allowed.groups);
}

export function explainSignals(s: Signals, result: Interpretation) {
  const trend = { up: '升高', down: '降低', stable: '不变', unknown: '无法比较' };
  const focus = {
    reversal: '两组均值的高低顺序发生变化。若研究结论依赖组间排序，应同时报告两种口径。',
    sample: '纳入均值计算的样本量' + (s.sample === 'up' ? '增加' : '减少') + '，比较时需要说明分母的变化。',
    center: '均值' + trend[s.mean] + '，中位数' + trend[s.median] + '。两者对极端观测的敏感程度不同。',
    spread: '总体标准差' + trend[s.spread] + '，应结合样本构成判断离散程度的变化。',
    excluded: '部分非空记录未进入数值统计，单看缺失率容易高估可用样本量。',
    groups: '组内有效样本过少、组的规模发生变化或均值并列，单看总体均值可能掩盖组间差异。',
    baseline: '均值' + trend[s.mean] + '，中位数' + trend[s.median] + '。这些描述统计不足以判断干预是否有效。',
  };
  const review = {
    strata: '逐组核对纳入记录及分组定义，再比较组间差值。',
    coverage: '列出新增或排除的数据行，并核对样本纳入标准。',
    distribution: '结合原始分布检查极端值对均值的影响。',
    coding: '对照数据字典核实特殊编码、计量单位与记录方式。',
    replicate: '保留两套统计与选择理由，便于其他研究者复核。',
  };
  return focus[result.focus] + review[result.review];
}
