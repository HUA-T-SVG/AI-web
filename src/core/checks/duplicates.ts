import type { ColumnData, Dataset, QualityIssue } from '../types';
import { encodeRowKey } from '../encoding';
import { normalizeKey } from '../normalize';
import { createIssueId } from './id';

export interface DuplicateOptions {
  /** 仅按这些列判重；缺省时使用全部列 */
  keyColumns?: string[];
}

/** 归一化后相同、原文却不同的一组行 */
interface RowGroup {
  /** 组内全部行下标，按原始行序 */
  rows: number[];
  /** 精确编码 → 行下标。一个归一化组里可能有多个精确子组 */
  exact: Map<string, number[]>;
}

/**
 * 重复记录检查。
 *
 * **判据必须与清洗一致**：这里用 `encodeRowKey`（保留类型与原文）判「完全重复」，
 * 清洗的 `remove_duplicates` 用的也是它。早先这里用 `normalizeKey`（忽略大小写、
 * 空白、全半角），于是检查说「完全重复」、预览却删 0 行 —— 证据与动作对不上。
 *
 * 归一化后相同、原文不同的（`ABC`/`abc`、`1`/`"1"`、带空格与不带空格）单独报为
 * 「疑似重复」，动作是人工复核而不是删除：这些差异可能是有意义的（编号 `001`
 * 与 `1` 可能不是同一个人），不能替用户决定。
 *
 * 列一律按引用定位，不走列名查找 —— CSV 表头重名很常见，
 * 而按名字 find 会把多个同名列都解析成第一列，拼出相同的签名，
 * 于是把并不重复的行报成重复并要求删除。重名列本身由
 * checkDuplicateColumnNames 单独报出。
 */
export function checkDuplicates(
  dataset: Dataset,
  options: DuplicateOptions = {},
): QualityIssue[] {
  if (dataset.columns.length === 0 || dataset.rowCount === 0) return [];

  const hasKeyColumns = options.keyColumns !== undefined && options.keyColumns.length > 0;
  const keyColumns = options.keyColumns ?? [];

  const resolved: ColumnData[] = hasKeyColumns
    ? keyColumns
        .map((name) => dataset.columns.find((column) => column.name === name))
        .filter((column): column is ColumnData => column !== undefined)
    : dataset.columns;

  const columnNames = resolved.map((column) => column.name);
  const scopedColumns = hasKeyColumns ? columnNames : [];

  const groups = new Map<string, RowGroup>();
  for (let row = 0; row < dataset.rowCount; row += 1) {
    const values = resolved.map((column) => column.values[row] ?? null);
    // 全空行不参与判重，清洗与导出的脚本也按同一口径跳过：Excel 尾部的大量空行
    // 否则会被报成一组重复，再建议删除其中几行。
    if (values.every((value) => normalizeKey(value) === '')) continue;

    const normalized = values.map((value) => normalizeKey(value)).join('\u0001');
    const exact = encodeRowKey(values);

    let group = groups.get(normalized);
    if (group === undefined) {
      group = { rows: [], exact: new Map() };
      groups.set(normalized, group);
    }
    group.rows.push(row);
    const bucket = group.exact.get(exact);
    if (bucket) bucket.push(row);
    else group.exact.set(exact, [row]);
  }

  const issues: QualityIssue[] = [];
  for (const group of groups.values()) {
    if (group.rows.length < 2) continue;

    // 归一化组里出现多个精确子组：原文并不完全一致，只能提示复核。
    // 只有一个精确子组：组内每一行逐格相同，可以建议去重。
    const suspected = group.exact.size > 1;
    issues.push(
      suspected
        ? suspectedIssue(group.rows, columnNames, hasKeyColumns, dataset)
        : exactIssue(group.rows, columnNames, scopedColumns, hasKeyColumns, dataset),
    );
  }

  return issues;
}

function exactIssue(
  rows: number[],
  columnNames: string[],
  scopedColumns: string[],
  hasKeyColumns: boolean,
  dataset: Dataset,
): QualityIssue {
  return {
    id: createIssueId('duplicates', rows.join('-')),
    checkId: 'duplicates',
    severity: hasKeyColumns ? 'high' : 'medium',
    title: hasKeyColumns ? '主键列存在重复取值' : `发现 ${rows.length} 条完全重复的记录`,
    description: hasKeyColumns
      ? `按列 ${columnNames.join('、')} 判重时，有 ${rows.length} 行取值相同。若该列本应唯一，说明存在重复录入。`
      : `有 ${rows.length} 行在所有列上取值完全相同，通常由重复导入或合并失误造成。`,
    evidence: {
      columns: columnNames,
      rowIndices: rows,
      statistics: {
        duplicateRows: rows.length,
        totalRows: dataset.rowCount,
      },
    },
    suggestion: {
      action: 'remove_duplicates',
      // 清洗执行器只认 columns：空数组表示整行判重。行下标留在证据里给界面定位，
      // 不进参数 —— 执行器会按同一判据重新算一遍，不依赖调用方给的结论。
      params: { columns: scopedColumns },
      rationale: hasKeyColumns
        ? '先确认该列是否应唯一；若应唯一，建议保留首次出现并核实其余记录的来源。'
        : '建议删除重复行、保留首次出现，并回溯导入环节。',
    },
    confidence: 1,
  };
}

function suspectedIssue(
  rows: number[],
  columnNames: string[],
  hasKeyColumns: boolean,
  dataset: Dataset,
): QualityIssue {
  const scope = hasKeyColumns ? `按列 ${columnNames.join('、')} 判重时，` : '';
  return {
    id: createIssueId('duplicates', rows.join('-')),
    checkId: 'duplicates',
    severity: hasKeyColumns ? 'high' : 'medium',
    title: hasKeyColumns ? '主键列存在疑似重复取值' : `发现 ${rows.length} 条疑似重复的记录`,
    description:
      `${scope}有 ${rows.length} 行在去掉空白、大小写与全半角差异后相同，但原文并不完全一致。` +
      '这些差异可能有意义（例如编号 001 与 1 未必是同一个人），需要按业务口径确认后再决定是否合并或删除。',
    evidence: {
      columns: columnNames,
      rowIndices: rows,
      statistics: {
        duplicateRows: rows.length,
        totalRows: dataset.rowCount,
      },
    },
    suggestion: {
      action: 'review_duplicates',
      params: {},
      rationale: '疑似重复：请人工确认这些行是否属于同一条记录；确认前不会删除任何行。',
    },
    confidence: 0.8,
  };
}
