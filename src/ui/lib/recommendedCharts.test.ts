import { describe, expect, it } from 'vitest';
import { profileDataset, type CellValue, type Dataset } from '@/core';
import { buildRecommendedChart } from './recommendedCharts';

function makeDataset(columns: { name: string; values: CellValue[] }[]): Dataset {
  return {
    rowCount: columns[0]?.values.length ?? 0,
    columns,
  };
}

describe('buildRecommendedChart', () => {
  it('missing-rate 取有缺失的列、按缺失率降序，并不需要列名', () => {
    const dataset = makeDataset([
      { name: '年龄', values: [20, 21, null, 23, 24] },
      { name: '性别', values: ['男', null, null, '女', '男'] },
      { name: '备注', values: ['a', 'b', 'c', 'd', 'e'] },
    ]);
    const result = buildRecommendedChart(
      { kind: 'missing-rate', title: '缺失率最高的字段', reason: '先看缺失集中在哪里' },
      dataset,
      profileDataset(dataset),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chart.labels).toEqual(['性别', '年龄']);
    expect(result.chart.values).toEqual([40, 20]);
    expect(result.chart.chartType).toBe('bar');
    expect(result.chart.horizontal).toBe(true);
    expect(result.chart.caption).toContain('共 2 列有缺失');
    expect(result.chart.ariaLabel).toContain('性别 40.0%');
    expect(result.chart.downloadFileName).toBe('缺失率最高的字段.png');
  });

  it('category-distribution 只展示前 7 个取值，其余合并为其他', () => {
    const counts = [20, 15, 12, 10, 8, 6, 5, 3, 1];
    const values = counts.flatMap((count, index) =>
      Array.from({ length: count }, () => `类别${index + 1}`),
    );
    const dataset = makeDataset([{ name: '类别', values }]);
    const profile = profileDataset(dataset);
    expect(profile.columns[0]?.type).toBe('category');
    const result = buildRecommendedChart(
      { kind: 'category-distribution', column: '类别', title: '类别分布', reason: '看主要类别占比' },
      dataset,
      profile,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chart.chartType).toBe('pie');
    expect(result.chart.labels).toHaveLength(8);
    expect(result.chart.labels.at(-1)).toBe('其他（2 项）');
    expect(result.chart.values).toEqual([20, 15, 12, 10, 8, 6, 5, 4]);
    expect(result.chart.caption).toContain('共 9 个取值');
    expect(result.chart.ariaLabel).toContain('类别1 20 次');
  });

  it('numeric-distribution 等宽分箱且计数只含有效数值', () => {
    const dataset = makeDataset([
      { name: '成绩', values: [10, 20, 30, null, 40, 50, 60, 70, 80] },
      { name: '备注', values: ['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', 'c'] },
    ]);
    const result = buildRecommendedChart(
      { kind: 'numeric-distribution', column: '成绩', title: '成绩分布', reason: '看分数集中在哪个区间' },
      dataset,
      profileDataset(dataset),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chart.chartType).toBe('bar');
    expect(result.chart.labels).toHaveLength(8);
    expect(result.chart.values.reduce((sum, count) => sum + count, 0)).toBe(8);
    expect(result.chart.caption).toContain('8 个有效数值');
    expect(result.chart.caption).toContain('缺失 1 行未计入');
    expect(result.chart.ariaLabel).toContain('数值分布图');
  });

  it('列不存在、列类型不符与没有缺失值都返回可读错误', () => {
    const dataset = makeDataset([
      { name: '成绩', values: [10, 20] },
      { name: '备注', values: ['a', 'b'] },
    ]);
    const profile = profileDataset(dataset);

    const unknown = buildRecommendedChart(
      { kind: 'category-distribution', column: '不存在', title: 't', reason: 'r' },
      dataset,
      profile,
    );
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error).toContain('数据里没有名为');

    const wrongType = buildRecommendedChart(
      { kind: 'category-distribution', column: '成绩', title: 't', reason: 'r' },
      dataset,
      profile,
    );
    expect(wrongType.ok).toBe(false);
    if (!wrongType.ok) expect(wrongType.error).toContain('不能作为分类分布图');

    const noMissing = buildRecommendedChart(
      { kind: 'missing-rate', title: 't', reason: 'r' },
      dataset,
      profile,
    );
    expect(noMissing.ok).toBe(false);
    if (!noMissing.ok) expect(noMissing.error).toContain('没有缺失值');
  });
});
