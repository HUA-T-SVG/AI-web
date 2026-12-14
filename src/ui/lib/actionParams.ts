import { actionDisplayName, type CellValue, type Dataset } from '@/core';
import type { CleaningAction } from '@/agent/shared/schemas';

/**
 * 「修改后执行」的参数编辑与校验。
 *
 * 这里只给**会改数据**的动作提供编辑：merge_categories / trim_whitespace /
 * fill_missing / remove_duplicates。`fill_or_drop`、`review_*`、`unify_unit*`
 * 这类建议本来就是「请人工判断」，执行器也只记成「已确认、不改数据」——
 * 给它们编辑参数只会制造「改了却没生效」的错觉，所以界面改成只记录备注。
 *
 * 校验放在界面与执行器之间：执行器仍会再校验一次（那是最后一道防线），
 * 这里负责在点「确认修改」之前给出可读的错误，而不是等到执行时才发现。
 */
const EDITABLE_ACTION_SET = new Set([
  'merge_categories',
  'trim_whitespace',
  'fill_missing',
  'remove_duplicates',
]);

const SPLIT_NAMES = /[,，、;；]+/;
/**
 * 类别归并允许空格分隔写法（「硕士 研究生」），列名不允许 ——
 * 列名里的空格是名字的一部分（`Student ID`），按空格切会把一列拆成两列。
 */
const SPLIT_VALUES = /[,，、;；\s]+/;

export interface ActionParamDraft {
  /** 类别归并：一行一组，组内用逗号/顿号/空格分隔 */
  groups: string;
  /** 目标列：逗号/顿号分隔 */
  columns: string;
  /** 填入值：数字、true/false 或任意文本 */
  value: string;
  /**
   * 填入值的类型。缺省按 auto 处理：数字字面量转数字，但 `001` 这类
   * 以 0 开头的编号保留文本 —— 问卷里的学号/编号经常是这个形状。
   */
  valueType?: 'auto' | 'text' | 'number' | 'boolean';
}

export function isEditableAction(action: string): boolean {
  return EDITABLE_ACTION_SET.has(action);
}

/** 自动动作的范围只从执行器实际读取的参数推导；按键去重与整行去重必须明确区分。 */
export function validateReviewAction(action: CleaningAction, issueColumns: readonly string[], dataset: Dataset):
  { ok: true; scope: string | null } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const comparison = action.action === 'set_code_missing' || action.action === 'review_keep_missing_code';
  if (!isEditableAction(action.action) && !comparison) return { ok: true, scope: null };
  const params = action.params;
  const names = dataset.columns.map(({ name }) => name);
  const allowed = issueColumns.length ? issueColumns : names;
  let targets: string[];
  if (action.action === 'trim_whitespace' || action.action === 'remove_duplicates') {
    const columns = params.columns;
    if (Object.keys(params).some((key) => key !== 'columns') || !Array.isArray(columns) ||
      !columns.every((name): name is string => typeof name === 'string' && name.length > 0) ||
      (action.action === 'trim_whitespace' && columns.length === 0)) {
      return fail('请在参数 columns 中明确列名；只有整行去重可以明确填写空数组 []。');
    }
    targets = columns;
  } else {
    const field = comparison ? 'code' : action.action === 'fill_missing' ? 'value' : 'groups';
    if (typeof params.column !== 'string' || !params.column ||
      Object.keys(params).some((key) => key !== 'column' && key !== field)) return fail('请提供正确的列名与动作参数。');
    if (field === 'groups' && (!Array.isArray(params.groups) || params.groups.length === 0 ||
      !params.groups.every((group) => Array.isArray(group) && group.length >= 2 &&
        group.every((value) => typeof value === 'string' && value.trim())))) return fail('归并分组每组至少应有两种写法。');
    if (field === 'value' && !(typeof params.value === 'boolean' ||
      (typeof params.value === 'string' && params.value.trim()) || Number.isFinite(params.value))) {
      return fail('填入的值必须为非空文本、有限数字或布尔值。');
    }
    if (comparison && (!action.comparison || params.code !== action.comparison.code ||
      params.column !== action.comparison.column || action.comparison.choice !==
        (action.action === 'set_code_missing' ? 'as-missing' : 'keep') || typeof params.code !== 'string' ||
      !params.code.trim() || params.code.length > 80)) return fail('清洗口径必须与用户确认的试算一致。');
    targets = [params.column];
  }
  if (new Set(targets).size !== targets.length || new Set(action.columns).size !== action.columns.length ||
    targets.length !== action.columns.length || !targets.every((name) => action.columns.includes(name))) {
    return fail('实际动作参数里的列与建议展示的列不一致。');
  }
  const actual = targets.length ? targets : names;
  if (actual.some((name) => names.filter((column) => column === name).length !== 1 || !allowed.includes(name))) {
    return fail('实际目标列不唯一、不存在，或超出了本条问题的字段范围。');
  }
  const scope = action.action === 'remove_duplicates'
    ? (targets.length ? `以「${targets.join('、')}」判重，删除后出现的整条记录` : '比较全部字段，删除后出现的整条重复记录')
    : `字段「${targets.join('、')}」`;
  return { ok: true, scope };
}

function splitNames(text: string): string[] {
  return splitBy(text, SPLIT_NAMES);
}

function splitValues(text: string): string[] {
  return splitBy(text, SPLIT_VALUES);
}

function splitBy(text: string, pattern: RegExp): string[] {
  return text
    .split(pattern)
    .map((item) => item.trim())
    .filter(Boolean);
}

/** 用建议里的原始参数初始化编辑器；没有的参数留空 */
export function draftOf(suggestion: CleaningAction): ActionParamDraft {
  const params = suggestion.params ?? {};
  const groups = Array.isArray(params.groups)
    ? params.groups
        .filter((group): group is string[] => Array.isArray(group))
        .map((group) => group.join('、'))
        .join('\n')
    : '';
  const columns = Array.isArray(params.columns)
    ? params.columns.filter((value): value is string => typeof value === 'string').join('、')
    : suggestion.columns.join('、');
  const value =
    typeof params.value === 'string' ||
    typeof params.value === 'number' ||
    typeof params.value === 'boolean'
      ? String(params.value)
      : '';
  // 按建议里的原始类型回显：布尔/数字保持原类型；文本交给「自动识别」，
  // 它会保住 001 这类编号，又把「0」「3.5」当数字（AI 常在两者间摇摆）。
  const valueType: ActionParamDraft['valueType'] =
    typeof params.value === 'boolean'
      ? 'boolean'
      : typeof params.value === 'number'
        ? 'number'
        : typeof params.value === 'string'
          ? 'auto'
          : undefined;

  return { groups, columns, value, valueType };
}

function missingColumn(dataset: Dataset, name: string): boolean {
  return !dataset.columns.some((column) => column.name === name);
}

/** 同一组列名才算同一件事；顺序不影响判重语义。 */
function sameColumnSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((name) => rightSet.has(name));
}

function withParams(suggestion: CleaningAction, params: Record<string, unknown>, columns: string[]): CleaningAction {
  return { ...suggestion, params, columns };
}

/**
 * 填值解析。
 *
 * `auto` 与显式类型分开：自动模式只把「看起来是数字、且没有丢掉信息」的输入
 * 转成数字。`001` 转成 1 会静默改掉编号，所以以 0 开头的数字串一律按文本保留；
 * 用户确实要数字时可以显式选「数值」。
 */
function parseCellValue(text: string, type: ActionParamDraft['valueType'] = 'auto'): CellValue | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;

  if (type === 'text') return text;
  if (type === 'number') {
    return /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : null;
  }
  if (type === 'boolean') {
    return trimmed === 'true' ? true : trimmed === 'false' ? false : null;
  }

  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?0\d+/.test(trimmed)) return text;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return text;
}

export type ParsedAction =
  | { ok: true; action: CleaningAction }
  | { ok: false; error: string };

export function parseDraft(
  suggestion: CleaningAction,
  draft: ActionParamDraft,
  dataset: Dataset,
): ParsedAction {
  switch (suggestion.action) {
    case 'merge_categories': {
      const column = typeof suggestion.params.column === 'string' ? suggestion.params.column : '';
      if (column === '') return { ok: false, error: '这条建议没有指定要归并哪一列' };
      if (missingColumn(dataset, column)) {
        return { ok: false, error: `数据里没有名为「${column}」的列` };
      }

      const groups = draft.groups
        .split('\n')
        .map((line) => splitValues(line))
        .filter((group) => group.length > 0);
      if (groups.length === 0) return { ok: false, error: '至少填一组要归并的写法，例如「硕士、研究生」' };
      const tooShort = groups.find((group) => group.length < 2);
      if (tooShort) {
        return { ok: false, error: `每组至少要有两个写法才能归并：「${tooShort.join('、')}」只有一个` };
      }

      return { ok: true, action: withParams(suggestion, { column, groups }, [column]) };
    }

    case 'trim_whitespace': {
      const columns = splitNames(draft.columns);
      if (columns.length === 0) return { ok: false, error: '至少填一个要去空白的列名' };
      const unknown = columns.filter((name) => missingColumn(dataset, name));
      if (unknown.length > 0) return { ok: false, error: `数据里没有这些列：${unknown.join('、')}` };
      return { ok: true, action: withParams(suggestion, { columns }, columns) };
    }

    case 'fill_missing': {
      const column = typeof suggestion.params.column === 'string' ? suggestion.params.column : '';
      if (column === '') return { ok: false, error: '这条建议没有指定要填补哪一列' };
      if (missingColumn(dataset, column)) {
        return { ok: false, error: `数据里没有名为「${column}」的列` };
      }
      const value = parseCellValue(draft.value, draft.valueType ?? 'auto');
      if (value === null) {
        const error =
          draft.valueType === 'number'
            ? '填入的值是数字类型，请填写一个有限数字'
            : draft.valueType === 'boolean'
              ? '填入的值是布尔类型，请填写 true 或 false'
              : '填入的值不能为空';
        return { ok: false, error };
      }
      return { ok: true, action: withParams(suggestion, { column, value }, [column]) };
    }

    case 'remove_duplicates': {
      // 留空表示按整行判重，与执行器的口径一致
      const columns = splitNames(draft.columns);
      const unknown = columns.filter((name) => missingColumn(dataset, name));
      if (unknown.length > 0) return { ok: false, error: `数据里没有这些列：${unknown.join('、')}` };

      // 判重范围是结论的一部分，不是可调参数：整行重复的证据被改成单列去重后，
      // 「两行在所有列上相同」就变成了「这一列取值相同」，会删掉证据没证明过的行。
      // 所以在编辑这一步就拦住，而不是等到执行。
      const original = Array.isArray(suggestion.params.columns)
        ? suggestion.params.columns.filter((value): value is string => typeof value === 'string')
        : suggestion.columns;
      if (!sameColumnSet(columns, original)) {
        const before = original.length > 0 ? `「${original.join('、')}」` : '整行';
        const after = columns.length > 0 ? `「${columns.join('、')}」` : '整行';
        return {
          ok: false,
          error: `判重范围不能在这里改：原建议是${before}，改成${after}会改变结论的含义。要换范围请回到检查结论重新确认。`,
        };
      }
      return { ok: true, action: withParams(suggestion, { columns }, columns) };
    }

    default:
      return { ok: false, error: `「${actionDisplayName(suggestion.action)}」不支持编辑参数` };
  }
}
