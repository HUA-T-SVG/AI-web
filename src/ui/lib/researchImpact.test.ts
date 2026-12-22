import { expect, it } from 'vitest';
import { analyzeImpact } from '@/core/researchImpact';
import { describeSignals } from '@/agent/shared/impact';
import { impactNotes, impactReport, impactRows } from './researchImpact';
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
    sparseGroups: true, groupSizesChanged: false, reversal: true, excluded: true,
  });
});

it('空数据没有缺失率，缺少可比组不得暗示结果稳定', () => {
  const a = { rowCount: 0, columns: [{ name: '成绩', values: [] }, { name: '组别', values: [] }] };
  const i = analyzeImpact(a, a, '成绩', '组别').impact!;
  expect(impactRows(i)).toContainEqual(['缺失率', '不可计算', '不可计算', '—']);
  expect(impactNotes(i).join(' ')).toContain('无法比较组间顺序');
  expect(describeSignals(i, 'result').mean).toBe('unknown');
});
