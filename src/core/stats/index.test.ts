import { describe, it, expect } from 'vitest';
import {
  quantile,
  medianOf,
  meanOf,
  stdDevOf,
  iqrBounds,
  zScoresOf,
  modifiedZScoresOf,
} from './index';

describe('quantile', () => {
  it('中位数取中间值', () => {
    expect(quantile([1, 2, 3, 4, 5], 0.5)).toBe(3);
  });

  it('偶数个元素时线性插值', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
  });

  it('边界 p=0 与 p=1', () => {
    expect(quantile([5, 1, 3], 0)).toBe(1);
    expect(quantile([5, 1, 3], 1)).toBe(5);
  });

  it('空数组返回 0，不返回 NaN', () => {
    expect(quantile([], 0.5)).toBe(0);
  });

  it('单元素数组任何分位数都是该元素', () => {
    expect(quantile([7], 0.25)).toBe(7);
    expect(quantile([7], 0.75)).toBe(7);
  });

  it('输入无需预排序', () => {
    expect(quantile([3, 1, 2], 0.5)).toBe(2);
  });
});

describe('meanOf / medianOf / stdDevOf', () => {
  it('均值正确', () => {
    expect(meanOf([1, 2, 3, 4])).toBe(2.5);
  });

  it('空数组均值为 0', () => {
    expect(meanOf([])).toBe(0);
  });

  it('中位数与 quantile(0.5) 结果一致', () => {
    expect(medianOf([1, 2, 3, 4])).toBe(2.5);
    expect(medianOf([3, 1, 2])).toBe(2);
  });

  it('大样本快选与排序版中位数一致（含重复值、负数与极大数）', () => {
    let seed = 20261223;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    for (let n = 33; n <= 240; n += 7) {
      const values = Array.from({ length: n }, (_, i) =>
        i % 5 === 0 ? 0 : i % 7 === 0 ? -1e9 : Math.round((rand() - 0.5) * 1e8) / 10);
      expect(medianOf(values)).toBe(quantile(values, 0.5));
    }
    expect(medianOf([5, 5, 5, 5, 5, 5, 5])).toBe(5);
  });

  it('单元素标准差为 0，不是 NaN', () => {
    expect(stdDevOf([5])).toBe(0);
  });

  it('空数组标准差为 0', () => {
    expect(stdDevOf([])).toBe(0);
  });

  it('标准差为总体标准差', () => {
    expect(stdDevOf([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2, 10);
  });
});

describe('iqrBounds', () => {
  it('按 1.5 倍 IQR 计算上下界', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100];
    const { lower, upper } = iqrBounds(values);
    expect(lower).toBeLessThan(1);
    expect(upper).toBeGreaterThan(9);
    expect(upper).toBeLessThan(100);
  });

  it('上下界的具体数值钉住 k=1.5', () => {
    // Q1=3.25、Q3=7.75、IQR=4.5；k=1.5 时上下界为 -3.5 / 14.5。
    // 若把 k 改成 3，会得到 -10.25 / 21.25 —— 只用不等式断言是钉不住的。
    const { lower, upper } = iqrBounds([1, 2, 3, 4, 5, 6, 7, 8, 9, 100]);
    expect(lower).toBeCloseTo(-3.5, 10);
    expect(upper).toBeCloseTo(14.5, 10);
  });

  it('k 可覆盖', () => {
    const { lower, upper } = iqrBounds([1, 2, 3, 4, 5, 6, 7, 8, 9, 100], 3);
    expect(lower).toBeCloseTo(-10.25, 10);
    expect(upper).toBeCloseTo(21.25, 10);
  });

  it('全部相同值时上下界等于该值，不为 NaN', () => {
    const { lower, upper } = iqrBounds([5, 5, 5, 5]);
    expect(lower).toBe(5);
    expect(upper).toBe(5);
  });

  it('单元素时上下界等于该值', () => {
    const { lower, upper } = iqrBounds([3]);
    expect(lower).toBe(3);
    expect(upper).toBe(3);
  });
});

describe('zScoresOf', () => {
  it('标准分数之和约为 0', () => {
    const z = zScoresOf([1, 2, 3, 4, 5]);
    expect(z.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 10);
  });

  it('标准差为 0 时全部返回 0，不返回 NaN', () => {
    expect(zScoresOf([5, 5, 5])).toEqual([0, 0, 0]);
  });

  it('空数组返回空数组', () => {
    expect(zScoresOf([])).toEqual([]);
  });
});

describe('modifiedZScoresOf', () => {
  it('以中位数与 MAD 为基准，个别极端值不会掩盖其他异常', () => {
    // MAD 必须大于 0 才有意义，超过半数取值相同时 MAD 会退化为 0
    const values = [10, 11, 12, 13, 14, 15, 16, 1000];
    const mz = modifiedZScoresOf(values);
    const lastIndex = values.length - 1;
    expect(Math.abs(mz[lastIndex] ?? 0)).toBeGreaterThan(3.5);
  });

  it('多数取值相同时不把中间值误判为异常', () => {
    const values = [10, 11, 12, 13, 14, 15, 16, 1000];
    const mz = modifiedZScoresOf(values);
    for (let i = 0; i < values.length - 1; i += 1) {
      expect(Math.abs(mz[i] ?? 0)).toBeLessThan(3.5);
    }
  });

  it('具体数值钉住 0.6745 换算常数', () => {
    // 中位数 13.5、MAD 2.0，极端值 1000 的修正 Z 分数为 0.6745*986.5/2 ≈ 332.70。
    // 去掉 0.6745 会得到 493.25 —— 只断言「大于 3.5」是钉不住的。
    const mz = modifiedZScoresOf([10, 11, 12, 13, 14, 15, 16, 1000]);
    expect(mz[7]).toBeCloseTo(332.7, 1);
  });

  it('MAD 为 0 时全部返回 0，不返回 NaN', () => {
    expect(modifiedZScoresOf([5, 5, 5, 5])).toEqual([0, 0, 0, 0]);
  });
});
