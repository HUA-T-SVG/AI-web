import { expect, it } from 'vitest';
import { analyzeImpact } from '@/core/researchImpact';
import { describeSignals, supportsInterpretation } from '@/agent/shared/impact';
import {
  collectImpactShareWarnings, groupRows, impactNotes, impactReport, impactRows, impactShareWarnings,
} from './researchImpact';
import { trialMissingCode } from './cleaningComparison';

it('转为缺失严格匹配占位码，沿用同一试算快照，报告与模型输入各自只保留必要信息', () => {
  const a = { rowCount: 5, columns: [
    { name: '测量分值', values: [999, '0999', 10, 90, 80] },
    { name: '试验站', values: ['甲站', '甲站', '甲站', '乙站', '乙站'] },
  ] };
  const trial = trialMissingCode(a, '测量分值', '999')!;
  expect(trial.dataset.columns[0]?.values).toEqual([null, '0999', 10, 90, 80]);
  const i = analyzeImpact(a, trial.dataset, '测量分值', '试验站').impact!;
  expect(i.after.mean).toBe(trial.comparison.asMissing.mean);
  expect(i.before.numeric).toBe(trial.comparison.keep.validNumeric);
  expect(impactRows(i)).toContainEqual(['缺失率', '0%', '20%', '+20 个百分点']);
  expect(impactReport(i, 'trial').title).toContain('保留原值 → 转为缺失');
  expect(impactReport(i, 'result').lines.join(' ')).toContain('组间均值高低发生反转');
  expect(impactNotes(i).join(' ')).toContain('只有一个有效数值');
  expect(describeSignals(i, 'trial')).toEqual({
    scope: 'trial', mean: 'down', median: 'down', spread: 'down', sample: 'down',
    ties: false, sparseGroups: true, groupSizesChanged: false, reversal: true, excluded: true,
  });
});

it('空数据没有缺失率，缺少可比组不得暗示结果稳定', () => {
  const a = { rowCount: 0, columns: [{ name: '成绩', values: [] }, { name: '组别', values: [] }] };
  const i = analyzeImpact(a, a, '成绩', '组别').impact!;
  expect(impactRows(i)).toContainEqual(['缺失率', '不可计算', '不可计算', '—']);
  expect(impactNotes(i).join(' ')).toContain('无法比较组间顺序');
  expect(describeSignals(i, 'result').mean).toBe('unknown');
});

it('均值并列会明确提示，并作为 groups 信号交给 AI 复核', () => {
  const a = { rowCount: 5, columns: [
    { name: '成绩', values: [999, 10, 10, 10, 10] }, { name: '组', values: ['A', 'A', 'A', 'B', 'B'] },
  ] };
  const b = { rowCount: 5, columns: [
    { name: '成绩', values: [null, 10, 10, 10, 10] }, { name: '组', values: ['A', 'A', 'A', 'B', 'B'] },
  ] };
  const i = analyzeImpact(a, b, '成绩', '组').impact!;
  expect(i.ties).toBe(1);
  expect(impactNotes(i).join(' ')).toContain('均值并列');
  expect(impactNotes(i).join(' ')).toContain('未发现均值高低反转');
  const signals = describeSignals(i, 'trial');
  expect(signals.ties).toBe(true);
  expect(supportsInterpretation(signals, { focus: 'groups', review: 'strata' })).toBe(true);
});

it('展示精度按差值扩展，大数均值不再因为四舍五入看起来相等', () => {
  const a = { rowCount: 5, columns: [
    { name: '成绩', values: [999, 10_000_004, 10_000_004, 10_000_001, 10_000_001] },
    { name: '组', values: ['A', 'A', 'A', 'B', 'B'] },
  ] };
  const b = { rowCount: 5, columns: [
    { name: '成绩', values: [null, 10_000_004, 10_000_004, 10_000_001, 10_000_001] },
    { name: '组', values: ['A', 'A', 'A', 'B', 'B'] },
  ] };
  const i = analyzeImpact(a, b, '成绩', '组').impact!;
  expect(i.reversals).toHaveLength(1);
  const rows = groupRows(i);
  expect(rows[0]?.[3]).toBe('10,000,004');
  expect(rows[1]?.[3]).toBe('10,000,001');
  expect(rows[0]?.[3]).not.toBe(rows[1]?.[3]);
});

it('分享前提示随报告与 JSON 共享逻辑输出，并覆盖小组样本', () => {
  const a = { rowCount: 4, columns: [
    { name: '成绩', values: [10, 20, 30, 40] }, { name: '组', values: ['A', 'A', 'B', 'B'] },
  ] };
  const i = analyzeImpact(a, a, '成绩', '组').impact!;
  const warnings = impactShareWarnings(i);
  expect(warnings.join(' ')).toContain('分享前请核对');
  expect(warnings.join(' ')).toContain('少于 5');
  expect(impactReport(i, 'result').lines.join(' ')).toContain('分享前请核对');
  const noGroup = analyzeImpact(a, a, '成绩').impact!;
  expect(collectImpactShareWarnings([i, i, noGroup])).toEqual(warnings);
  expect(impactShareWarnings(noGroup)).toEqual([]);
});
