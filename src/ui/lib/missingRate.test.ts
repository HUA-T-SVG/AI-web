import { describe, expect, it } from 'vitest';
import type { ColumnProfile } from '@/core';
import { topMissingRates } from './missingRate';

function column(name: string, missingCount: number, missingRate: number): ColumnProfile {
  return {
    name,
    type: 'text',
    missingCount,
    missingRate,
    uniqueCount: 1,
    samples: [],
  };
}

describe('topMissingRates', () => {
  it('只列出有缺失的列，并按缺失率降序排列', () => {
    const result = topMissingRates([
      column('备注', 2, 0.1),
      column('学号', 0, 0),
      column('年龄', 3, 0.3),
      column('性别', 1, 0.05),
    ]);

    expect(result.totalWithMissing).toBe(3);
    expect(result.bars.map((bar) => bar.name)).toEqual(['年龄', '备注', '性别']);
    expect(result.bars[0]).toEqual({ name: '年龄', missingCount: 3, percent: 30 });
  });

  it('超过上限时截断，但仍报告有缺失的列总数', () => {
    const columns = Array.from({ length: 12 }, (_, index) =>
      column(`列${index + 1}`, index + 1, (index + 1) / 20),
    );
    const result = topMissingRates(columns);

    expect(result.totalWithMissing).toBe(12);
    expect(result.bars).toHaveLength(10);
    expect(result.bars[0]?.name).toBe('列12');
    expect(result.bars.at(-1)?.name).toBe('列3');
  });

  it('没有缺失列时返回空结果', () => {
    expect(topMissingRates([column('学号', 0, 0), column('年龄', 0, 0)])).toEqual({
      bars: [],
      totalWithMissing: 0,
    });
  });
});
