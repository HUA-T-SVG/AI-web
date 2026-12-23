import { describe, expect, it } from 'vitest';
import type { CellValue, Dataset } from './types';
import { analyzeImpact } from './researchImpact';

function dataset(values: CellValue[], groups?: CellValue[]): Dataset {
  return { rowCount: values.length, columns: [
    { name: '成绩', values }, ...(groups ? [{ name: '组', values: groups }] : []),
  ] };
}

describe('科研结论影响分析', () => {
  it('用有效数值计算总体统计，核对组间均值反转的方向和幅度，不修改输入', () => {
    const labels = ['实验', '实验', '实验', '对照', '对照', '对照'];
    const a = dataset([60, 70, 999, 80, 90, 85], labels);
    const b = dataset([60, 70, null, 80, 90, 85], labels);
    const original = structuredClone([a, b]);
    const { impact } = analyzeImpact(a, b, '成绩', '组');
    expect(impact?.before).toMatchObject({ numeric: 6, median: 82.5, missing: 0 });
    expect(impact?.after).toMatchObject({ numeric: 5, median: 80, mean: 77, missing: 1 });
    expect(impact?.groups[0]?.after).toMatchObject({ mean: 65, stdDev: 5 });
    expect(impact?.reversals).toHaveLength(1);
    expect(impact?.reversals[0]?.beforeGap).toBeCloseTo(291.333333);
    expect(impact?.reversals[0]?.afterGap).toBeCloseTo(-20);
    expect([a, b]).toEqual(original);
  });

  it('编码、文字与空值分开计算，不把 0 当成缺失', () => {
    const a = dataset([null, '0999', false, '缺考', '12.5', 0]);
    const b = dataset([null, '0999', 0]);
    const { impact } = analyzeImpact(a, b, '成绩');
    expect(impact?.before).toEqual({ rows: 6, missing: 1, excluded: 3, numeric: 2, mean: 6.25, median: 6.25, stdDev: 6.25 });
    expect(impact?.after).toMatchObject({ numeric: 1, mean: 0, median: 0, stdDev: null });
  });

  it('删除、归并和空组不按行号对齐，保留消失的组并跳过不可比的配对', () => {
    const a = dataset([50, 40, 30, 20], ['01', 1, 'B', null]);
    const b = dataset([35, 51], ['B', 'B']);
    const { impact } = analyzeImpact(a, b, '成绩', '组');
    expect(impact?.groups.map(g => g.label)).toEqual(['01', '1', 'B']);
    expect(impact?.ungrouped).toEqual([1, 0]);
    expect(impact?.groups[0]?.after).toMatchObject({ rows: 0, numeric: 0, mean: null, median: null, stdDev: null });
    expect(impact?.groups[2]?.after.mean).toBe(43);
    expect(impact?.reversals).toEqual([]);
    expect(impact?.before.mean).toBe(35);
  });

  it('前后并列、微小舍入误差和缺少样本都不能算反转', () => {
    for (const pair of [[4, 4], [4, 4 + 1e-14], [null, 5]]) {
      const a = dataset([6, 4], ['A', 'B']);
      const b = dataset(pair, ['A', 'B']);
      expect(analyzeImpact(a, b, '成绩', '组').impact?.reversals).toEqual([]);
      expect(analyzeImpact(b, a, '成绩', '组').impact?.reversals).toEqual([]);
    }
    const tied = analyzeImpact(dataset([999, 10, 10, 10, 10], ['A', 'A', 'A', 'B', 'B']),
      dataset([null, 10, 10, 10, 10], ['A', 'A', 'A', 'B', 'B']), '成绩', '组').impact!;
    expect(tied.reversals).toEqual([]);
    expect(tied.ties).toBe(1);
  });

  it('多组反转按均值差变化幅度排序，最大反转排在首位', () => {
    const before = dataset([10, 11, 1, 100], ['A', 'B', 'C', 'D']);
    const after = dataset([11, 10, 100, 1], ['A', 'B', 'C', 'D']);
    const impact = analyzeImpact(before, after, '成绩', '组').impact!;
    expect(impact.reversals).toHaveLength(6);
    expect(impact.reversals[0]).toMatchObject({ first: 'C', second: 'D', beforeGap: -99, afterGap: 99 });
    expect(impact.reversals.at(-1)).toMatchObject({ first: 'A', second: 'B', beforeGap: -1, afterGap: 1 });
    expect(impact.ties).toBe(0);
  });

  it('拒绝缺列、重名、长度错误、同一列和高基数分组', () => {
    const a = dataset([1, 2], ['A', 'B']);
    expect(analyzeImpact(a, a, '成绩', '成绩').error).toContain('不能相同');
    expect(analyzeImpact(a, a, '未知').error).toBeTruthy();
    expect(analyzeImpact(a, { ...a, columns: [...a.columns, ...a.columns] }, '成绩').error).toBeTruthy();
    expect(analyzeImpact(a, { ...a, rowCount: 0 }, '成绩').error).toBeTruthy();
    const keys = Array.from({ length: 13 }, (_, i) => i);
    const many = dataset(keys, keys);
    expect(analyzeImpact(many, many, '成绩', '组').error).toContain('12');
  });
});
