/**
 * 统计原语。
 *
 * 统一约定：空输入与退化输入（全部取值相同、只有一个元素）一律返回
 * 有限的 0 或等价边界，绝不返回 NaN / Infinity —— 上游会把结果直接
 * 渲染到界面上，NaN 会一路传播成空白或崩溃。
 */

function sortedCopy(values: readonly number[]): number[] {
  return [...values].sort((a, b) => a - b);
}

/**
 * 从已升序数组中取分位数。
 *
 * 单独暴露它是为了让一次分析里要多个分位点的调用方只排序一次 ——
 * 对五万行数据重复排序三次，代价比整轮统计都高。
 */
export function quantileFromSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const clamped = Math.min(1, Math.max(0, p));
  const pos = (sorted.length - 1) * clamped;
  const lowerIndex = Math.floor(pos);
  const upperIndex = Math.ceil(pos);
  const lower = sorted[lowerIndex] ?? 0;
  const upper = sorted[upperIndex] ?? lower;
  if (lowerIndex === upperIndex) return lower;
  return lower + (upper - lower) * (pos - lowerIndex);
}

/** 线性插值分位数。接受任意顺序的输入。 */
export function quantile(values: readonly number[], p: number): number {
  return quantileFromSorted(sortedCopy(values), p);
}

export function meanOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/** 三路快选：返回无序数组按升序排列后下标 k 的值，原地修改副本。 */
function quickselect(values: number[], k: number): number {
  let left = 0;
  let right = values.length - 1;
  while (left < right) {
    const mid = (left + right) >> 1;
    const pivot = [values[left]!, values[mid]!, values[right]!].sort((a, b) => a - b)[1]!;
    let lt = left;
    let i = left;
    let gt = right;
    while (i <= gt) {
      if (values[i]! < pivot) {
        [values[lt], values[i]] = [values[i]!, values[lt]!];
        lt += 1;
        i += 1;
      } else if (values[i]! > pivot) {
        [values[i], values[gt]] = [values[gt]!, values[i]!];
        gt -= 1;
      } else {
        i += 1;
      }
    }
    if (k < lt) right = lt - 1;
    else if (k > gt) left = gt + 1;
    else return pivot;
  }
  return values[left]!;
}

export function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  // 小样本与含非有限值的异常输入保留排序路径；正常大表用 O(n) 平均快选，
  // 避免 5 万行以上时每个分组都做一次完整 O(n log n) 排序。
  if (values.length <= 32 || values.some((value) => !Number.isFinite(value))) return quantile(values, 0.5);
  const copy = [...values];
  const lowerIndex = Math.floor((copy.length - 1) / 2);
  const lower = quickselect(copy, lowerIndex);
  if (copy.length % 2 === 1) return lower;
  return lower + (quickselect(copy, lowerIndex + 1) - lower) * 0.5;
}

export function stdDevOf(values: readonly number[]): number {
  if (values.length <= 1) return 0;
  const mean = meanOf(values);
  let acc = 0;
  for (const v of values) {
    const d = v - mean;
    acc += d * d;
  }
  return Math.sqrt(acc / values.length);
}

/**
 * 四分位距上下界。默认 1.5 倍是 Tukey 的惯用取值，
 * 数据质量检查领域几乎都以此为准，改动前请确认与既有评测结果一致。
 */
export function iqrBounds(
  values: readonly number[],
  k = 1.5,
): { lower: number; upper: number } {
  if (values.length === 0) return { lower: 0, upper: 0 };
  const q1 = quantile(values, 0.25);
  const q3 = quantile(values, 0.75);
  const iqr = q3 - q1;
  return { lower: q1 - k * iqr, upper: q3 + k * iqr };
}

export function zScoresOf(values: readonly number[]): number[] {
  const sd = stdDevOf(values);
  if (sd === 0) return values.map(() => 0);
  const mean = meanOf(values);
  return values.map((v) => (v - mean) / sd);
}

/**
 * 修正 Z 分数（Iglewicz–Hoaglin）：以中位数为中心、MAD 为尺度。
 * 相比标准 Z 分数，个别极端值不会抬高标准差从而把其他异常一起掩盖。
 * 0.6745 是正态分布下 MAD 与标准差的换算常数。
 */
export function modifiedZScoresOf(values: readonly number[]): number[] {
  if (values.length === 0) return [];
  const median = medianOf(values);
  const deviations = values.map((v) => Math.abs(v - median));
  const mad = medianOf(deviations);
  if (mad === 0) return values.map(() => 0);
  return values.map((v) => (0.6745 * (v - median)) / mad);
}
