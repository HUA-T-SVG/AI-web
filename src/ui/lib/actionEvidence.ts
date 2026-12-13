import type { Issue } from '@/agent/shared/schemas';
import { actionDisplayName, type Dataset, type QualityIssue } from '@/core';
import { checkLabel } from './checkLabels';

/**
 * 这条检查证据能支持哪些**会改数据**的清洗动作。
 *
 * 执行器原先只校验「检查项是否存在、列名是否真实、参数是否合法」，却从没回答过
 * 「这条证据证明得了这个动作吗」。结果是：一条缺失值结论，只要把动作写成按某列
 * 去重，就能带着「证据已核对」进入审阅，用户确认后真的删行 —— 同分的学生会被
 * 当成同一条记录。证据是真的，结论却越出了证据的证明范围。
 *
 * 所以这里维护一张最小白名单：每种检查只能为它真的证明得了的改数动作背书。
 * 表里没有的组合不是「错误」，而是**证据不足**：调用方应把结论降为待核对，
 * 数据保持不动，而不是拒绝整条结论。
 *
 * 只约束会改数据的动作。`review_*`、`unify_unit*` 这类人工核实动作本来就不改
 * 数据，任何检查都可以提。
 */
const DATA_CHANGING_ACTIONS: ReadonlySet<string> = new Set([
  'merge_categories',
  'trim_whitespace',
  'fill_missing',
  'remove_duplicates',
  'set_code_missing',
]);

const SUPPORTED_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  // 缺失检查只证明「这里没有值」，不证明「这一行是重复的」
  missing: ['fill_missing'],
  // 重复检查证明的是判重范围内的整行重复，不是任意一列的取值相同
  duplicates: ['remove_duplicates'],
  // 同义检查证明的是候选写法的等价关系，能归并，也能顺手去掉写法差异里的空白
  'category-synonyms': ['merge_categories', 'trim_whitespace'],
  // 值域检查证明的是「这个取值越界」，只有已确认的缺失码才能转成缺失
  'range-rules': ['set_code_missing'],
};

export function actionChangesData(action: string): boolean {
  return DATA_CHANGING_ACTIONS.has(action);
}

export function actionSupportedByCheck(checkId: string, action: string): boolean {
  if (!actionChangesData(action)) return true;
  return SUPPORTED_ACTIONS[checkId]?.includes(action) ?? false;
}

/** 判重范围：同一组列才算同一件事，顺序不影响语义。 */
function sameColumns(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((name) => rightSet.has(name));
}

/**
 * 重复检查的原判重范围。
 *
 * `checkDuplicates` 在建议参数里写了 `keyColumns`：整行判重时它就是全部列名。
 * 没有这个字段的旧结论不做额外限制 —— 拿不准时宁可放过，也不要误伤合法建议。
 */
function duplicateKeyColumns(check: QualityIssue): string[] | null {
  const params = check.suggestion?.params ?? {};
  const value = params.keyColumns;
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === 'string');
}

function duplicateScopeError(
  check: QualityIssue,
  targetColumns: readonly string[],
  dataset: Dataset,
): string | null {
  const keyColumns = duplicateKeyColumns(check);
  if (keyColumns === null) return null;

  const wholeRow = keyColumns.length === dataset.columns.length;
  if (wholeRow) {
    if (targetColumns.length === 0 || sameColumns(targetColumns, keyColumns)) return null;
    return `「${checkLabel(check.checkId)}」这条证据判的是整行重复，不能改成按「${targetColumns.join('、')}」单列去重。这一条已保留为待核对，数据不会被改动。`;
  }

  if (sameColumns(targetColumns, keyColumns)) return null;
  const actual = targetColumns.length > 0 ? targetColumns.join('、') : '整行';
  return `「${checkLabel(check.checkId)}」这条证据只按「${keyColumns.join('、')}」判重，不能改成「${actual}」。这一条已保留为待核对，数据不会被改动。`;
}

/**
 * 提交与人工改参共用的校验：证据能否支持这个动作，范围是否还是证据说的那个范围。
 *
 * 返回 `ok: false` 时调用方必须把结论降为待核对 —— 不要在这里改数据，也不要
 * 把整条结论丢掉：证据可能仍然值得看，只是不能据此执行。
 */
export function validateEvidenceAction(
  issue: Issue,
  check: QualityIssue | undefined,
  dataset: Dataset,
): { ok: true } | { ok: false; reason: string } {
  const action = issue.suggestion.action;
  if (!actionChangesData(action)) return { ok: true };

  if (!actionSupportedByCheck(issue.checkId, action)) {
    const allowed = SUPPORTED_ACTIONS[issue.checkId] ?? [];
    const allowedText = allowed.length > 0 ? allowed.map(actionDisplayName).join('、') : '人工核实';
    return {
      ok: false,
      reason:
        `「${checkLabel(issue.checkId)}」这条证据只能支持${allowedText}，` +
        `不能支持「${actionDisplayName(action)}」。这一条已保留为待核对，数据不会被改动。`,
    };
  }

  if (issue.checkId === 'duplicates' && action === 'remove_duplicates' && check) {
    const error = duplicateScopeError(check, issue.suggestion.columns, dataset);
    if (error !== null) return { ok: false, reason: error };
  }

  return { ok: true };
}
