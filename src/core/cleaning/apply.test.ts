import { describe, expect, it } from 'vitest';
import { applyCleaningActions } from './apply';
import type { Dataset } from '../types';
import type { CleaningAction } from './types';

function action(partial: Partial<CleaningAction> & Pick<CleaningAction, 'action'>): CleaningAction {
  return { params: {}, rationale: '测试用', columns: [], ...partial };
}

const dataset: Dataset = {
  rowCount: 6,
  columns: [
    { name: '学历', values: ['硕士', '研究生', '硕士', '研究生', '硕士', '研究生'] },
    { name: '年龄', values: [23, null, 25, 24, null, null] },
    { name: '备注', values: [' 有 ', '无', '  有', '无', '有', '无'] },
  ],
};

const merge: CleaningAction = action({
  action: 'merge_categories',
  params: { column: '学历', groups: [['硕士', '研究生']] },
  columns: ['学历'],
});

describe('清洗执行：类别归并', () => {
  it('组内统一为出现次数最多的写法', () => {
    const { dataset: cleaned } = applyCleaningActions(dataset, [merge]);
    // 硕士出现 3 次、研究生 3 次 —— 并列时取组内第一个（用户列在前面的那个）
    expect(new Set(cleaned.columns[0]?.values)).toEqual(new Set(['硕士']));
  });

  it('改动单元格数如实记账', () => {
    const { applied } = applyCleaningActions(dataset, [merge]);
    expect(applied[0]?.changedCells).toBe(3);
  });

  it('记录每步实际归并方向 —— 连续归并不会因为后续计数变化而反转', () => {
    // 复现：a,b,b,c,c,c,c 先并 a/b（b 胜），再并 b/c（c 胜），最终应全为 c。
    // 如果只记动作、让脚本拿最终数据重算，第一步会因 a/b 都已消失而选错 winner。
    const original: Dataset = {
      rowCount: 7,
      columns: [{ name: '类别', values: ['a', 'b', 'b', 'c', 'c', 'c', 'c'] }],
    };
    const first = action({
      action: 'merge_categories',
      params: { column: '类别', groups: [['a', 'b']] },
      columns: ['类别'],
    });
    const second = action({
      action: 'merge_categories',
      params: { column: '类别', groups: [['b', 'c']] },
      columns: ['类别'],
    });

    const result = applyCleaningActions(original, [first, second]);

    expect(new Set(result.dataset.columns[0]?.values)).toEqual(new Set(['c']));
    expect(result.applied[0]?.mergeResolution).toEqual({
      column: '类别',
      groups: [{ winner: 'b', mapping: { a: 'b' } }],
    });
    expect(result.applied[1]?.mergeResolution).toEqual({
      column: '类别',
      groups: [{ winner: 'c', mapping: { b: 'c' } }],
    });
  });

  it('原数据集不被就地修改 —— 撤销、留痕、脚本导出全靠它', () => {
    applyCleaningActions(dataset, [merge]);
    expect(dataset.columns[0]?.values).toEqual([
      '硕士',
      '研究生',
      '硕士',
      '研究生',
      '硕士',
      '研究生',
    ]);
  });

  it('返回的是新对象，不是同一个引用', () => {
    const { dataset: cleaned } = applyCleaningActions(dataset, [merge]);
    expect(cleaned).not.toBe(dataset);
    expect(cleaned.columns[0]).not.toBe(dataset.columns[0]);
  });

  it('行数不变的动作不改动 rowCount', () => {
    expect(applyCleaningActions(dataset, [merge]).dataset.rowCount).toBe(6);
  });

  it('空 groups 不报错也不改数据', () => {
    const { dataset: cleaned, applied } = applyCleaningActions(dataset, [
      action({ action: 'merge_categories', params: { column: '学历', groups: [] } }),
    ]);
    expect(cleaned.columns[0]?.values).toEqual(dataset.columns[0]?.values);
    expect(applied[0]?.changedCells).toBe(0);
  });

  it('归并后未在 groups 里提到的取值保持原样', () => {
    const withExtra: Dataset = {
      rowCount: 3,
      columns: [{ name: '学历', values: ['硕士', '研究生', '博士'] }],
    };
    const { dataset: cleaned } = applyCleaningActions(withExtra, [merge]);
    expect(cleaned.columns[0]?.values).toContain('博士');
  });
});

describe('清洗执行：其它动作', () => {
  it('trim_whitespace 只去首尾空白', () => {
    const { dataset: cleaned } = applyCleaningActions(dataset, [
      action({ action: 'trim_whitespace', params: { columns: ['备注'] } }),
    ]);
    expect(cleaned.columns[2]?.values).toEqual(['有', '无', '有', '无', '有', '无']);
  });

  it('fill_missing 填固定值', () => {
    const { dataset: cleaned } = applyCleaningActions(dataset, [
      action({ action: 'fill_missing', params: { column: '年龄', value: 0 } }),
    ]);
    expect(cleaned.columns[1]?.values).toEqual([23, 0, 25, 24, 0, 0]);
  });

  it('remove_duplicates 降低行数，且留下的行是首次出现的', () => {
    const dupes: Dataset = {
      rowCount: 4,
      columns: [{ name: '编号', values: ['a', 'b', 'a', 'c'] }],
    };
    const { dataset: cleaned, applied } = applyCleaningActions(dupes, [
      action({ action: 'remove_duplicates', params: {} }),
    ]);
    expect(cleaned.rowCount).toBe(3);
    expect(cleaned.columns[0]?.values).toEqual(['a', 'b', 'c']);
    expect(applied[0]?.after.rowCount).toBe(3);
  });

  it('判重保留取值类型：数字 1 与文本 "1" 不是重复记录', () => {
    const typed: Dataset = {
      rowCount: 4,
      // 同一列里同时有 number 与 string：老实现用 String() 会全部变成 "1"
      columns: [{ name: '值', values: [1, '1', 1, '1'] }],
    };
    const { dataset: cleaned } = applyCleaningActions(typed, [
      action({ action: 'remove_duplicates', params: {} }),
    ]);

    expect(cleaned.rowCount).toBe(2);
    expect(cleaned.columns[0]?.values).toEqual([1, '1']);
  });

  it('判重保留取值类型：缺失值与文本 "null" 不是重复记录', () => {
    const mixed: Dataset = {
      rowCount: 4,
      columns: [{ name: '值', values: [null, 'null', null, 'null'] }],
    };
    const { dataset: cleaned } = applyCleaningActions(mixed, [
      action({ action: 'remove_duplicates', params: {} }),
    ]);

    // 空行不参与去重（全空行一律保留）；文本 "null" 重复一次，删掉后出现的那条
    expect(cleaned.rowCount).toBe(3);
    expect(cleaned.columns[0]?.values).toEqual([null, 'null', null]);
  });

  it('全空行不参与去重：与检查页同一口径，空行全部保留', () => {
    const blanks: Dataset = {
      rowCount: 4,
      columns: [
        { name: '编号', values: ['a', 'a', null, null] },
        { name: '成绩', values: ['1', '1', null, null] },
      ],
    };
    const { dataset: cleaned } = applyCleaningActions(blanks, [
      action({ action: 'remove_duplicates', params: { columns: [] } }),
    ]);

    // 一条 a + 两条空行；第二条 a 被删
    expect(cleaned.rowCount).toBe(3);
  });

  it('判重键不会因为字段里含分隔符而串位', () => {
    // 老实现用 \u0000 拼列：这两行的拼接结果完全相同，会被误删一条
    const boundary: Dataset = {
      rowCount: 2,
      columns: [
        { name: '甲', values: ['a\u0000b', 'a'] },
        { name: '乙', values: ['c', 'b\u0000c'] },
      ],
    };
    const { dataset: cleaned } = applyCleaningActions(boundary, [
      action({ action: 'remove_duplicates', params: {} }),
    ]);

    expect(cleaned.rowCount).toBe(2);
  });
});

describe('重复列名保护', () => {
  const duplicated: Dataset = {
    rowCount: 3,
    columns: [
      { name: 'score', values: [1, 1, 1] },
      { name: 'score', values: [10, 20, 10] },
    ],
  };

  it('重复列名存在时禁止一切会改数据的动作（整行去重也不执行）', () => {
    const actions = [
      action({ action: 'remove_duplicates', params: {} }),
      action({ action: 'remove_duplicates', params: { columns: ['score'] } }),
      action({ action: 'fill_missing', params: { column: 'score', value: 0 } }),
      action({ action: 'merge_categories', params: { column: 'score', groups: [['1', '2']] } }),
      action({ action: 'trim_whitespace', params: { columns: ['score'] } }),
    ];

    const result = applyCleaningActions(duplicated, actions);

    expect(result.applied).toHaveLength(0);
    expect(result.skipped).toHaveLength(5);
    for (const item of result.skipped) expect(item.reason).toContain('重名列');
    // 关键：数据与原样完全一致 —— 原先整行去重会把两条不同记录删成一条
    expect(result.dataset).toEqual(duplicated);
  });

  it('人工确认类动作不受影响 —— 它们被明确登记为不改数据', () => {
    const result = applyCleaningActions(duplicated, [action({ action: 'review_duplicates' })]);

    expect(result.applied).toHaveLength(1);
    expect(result.skipped).toHaveLength(0);
    expect(result.dataset).toEqual(duplicated);
  });

  it('表头唯一时清洗照常执行 —— 保护不能误伤正常数据', () => {
    const normal: Dataset = {
      rowCount: 3,
      columns: [
        { name: 'score', values: [1, 1, 2] },
        { name: 'age', values: [10, 10, 20] },
      ],
    };

    const result = applyCleaningActions(normal, [
      action({ action: 'remove_duplicates', params: {} }),
    ]);

    expect(result.applied).toHaveLength(1);
    expect(result.dataset.rowCount).toBe(2);
  });
});

describe('清洗执行：拒绝要说明理由，不静默跳过', () => {
  it('未知动作进 skipped，理由用中文说明且保留标识便于追溯', () => {
    const { skipped } = applyCleaningActions(dataset, [action({ action: 'frobnicate' })]);
    expect(skipped).toHaveLength(1);
    // 标识要留着，否则用户/维护者无从对上到底是哪条建议没执行
    expect(skipped[0]?.reason).toContain('frobnicate');
    expect(skipped[0]?.reason).toContain('没有登记自动执行规则');
    expect(skipped[0]?.reason).toContain('已确认、不改数据');
  });

  it('列不存在时进 skipped 并说明是哪一列', () => {
    const { skipped } = applyCleaningActions(dataset, [
      action({ action: 'merge_categories', params: { column: '我编的列', groups: [['a', 'b']] } }),
    ]);
    expect(skipped[0]?.reason).toContain('我编的列');
  });

  it('参数缺失时进 skipped，而不是抛异常', () => {
    expect(() =>
      applyCleaningActions(dataset, [action({ action: 'fill_missing', params: {} })]),
    ).not.toThrow();
    expect(
      applyCleaningActions(dataset, [action({ action: 'fill_missing', params: {} })]).skipped,
    ).toHaveLength(1);
  });

  it('一个动作失败不影响其余动作', () => {
    const result = applyCleaningActions(dataset, [action({ action: 'frobnicate' }), merge]);
    expect(result.skipped).toHaveLength(1);
    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]?.changedCells).toBe(3);
  });
});

describe('清洗执行：动作序列按顺序生效', () => {
  it('后一个动作看到的是前一个的结果', () => {
    const { dataset: cleaned } = applyCleaningActions(dataset, [
      merge,
      action({
        action: 'merge_categories',
        params: { column: '学历', groups: [['硕士', '博士']] },
      }),
    ]);
    // 第一步把研究生并成硕士；第二步没有博士可并，所以结果不变
    expect(new Set(cleaned.columns[0]?.values)).toEqual(new Set(['硕士']));
  });

  it('每个动作各记一条 applied，带前后行数与时间', () => {
    const { applied } = applyCleaningActions(dataset, [
      merge,
      action({ action: 'remove_duplicates', params: {} }),
    ]);
    expect(applied).toHaveLength(2);
    for (const item of applied) {
      expect(item.appliedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(item.before.rowCount).toBeGreaterThan(0);
    }
  });

  it('空动作序列返回原数据的副本，不报错', () => {
    const { dataset: cleaned, applied, skipped } = applyCleaningActions(dataset, []);
    expect(applied).toHaveLength(0);
    expect(skipped).toHaveLength(0);
    expect(cleaned.columns[0]?.values).toEqual(dataset.columns[0]?.values);
  });

  it('所有列的长度始终等于 rowCount —— 清洗最容易在这里出错', () => {
    const { dataset: cleaned } = applyCleaningActions(dataset, [
      merge,
      action({ action: 'remove_duplicates', params: {} }),
    ]);
    for (const column of cleaned.columns) {
      expect(column.values).toHaveLength(cleaned.rowCount);
    }
  });
});

describe('清洗执行：「已确认但不改数据」的动作', () => {
  // 这两条来自真实联调：模型对「重复行该删哪一条」「越界值该改成多少」这类
  // 需要业务口径判断的问题，给的是 review_* 动作 —— 语义是「请人工处置」。
  // 把它们当成未知动作会让用户看到「2 条未能执行」，以为自己的确认丢了。
  it.each(['review_duplicates', 'review_range_violations'])(
    '%s 记为已应用，且不改动任何单元格',
    (name) => {
      const result = applyCleaningActions(dataset, [action({ action: name })]);
      expect(result.skipped).toHaveLength(0);
      expect(result.applied).toHaveLength(1);
      expect(result.applied[0]?.changedCells).toBe(0);
      expect(result.dataset.columns[0]?.values).toEqual(dataset.columns[0]?.values);
    },
  );

  it('与真正改数据的动作混在一起时各自记一条', () => {
    const result = applyCleaningActions(dataset, [action({ action: 'review_duplicates' }), merge]);
    expect(result.applied).toHaveLength(2);
    expect(result.applied[0]?.changedCells).toBe(0);
    // 「研究生」出现 3 次，全部并成「硕士」
    expect(result.applied[1]?.changedCells).toBe(3);
  });

  it.each([
    'normalize_type',
    'flag_missing_not_impute',
    'unify_units',
    'merge_categories_after_review',
    'rename_columns',
  ])('模型常用的「请人工判断」写法（%s）也记为已应用、不改数据', (name) => {
    // 这五个是真实运行里出现过的 AI 建议动作：它们不该被当成「不认识的动作」
    // 报未执行 —— 用户已经在审阅列表确认过，产品不能既建议又反悔。
    const result = applyCleaningActions(dataset, [action({ action: name })]);
    expect(result.skipped).toHaveLength(0);
    expect(result.applied).toHaveLength(1);
    expect(result.applied[0]?.changedCells).toBe(0);
    expect(result.dataset.columns[0]?.values).toEqual(dataset.columns[0]?.values);
  });

  it('不认识的动作仍然被拒，且理由说清了人工确认动作的处理方式', () => {
    const { skipped } = applyCleaningActions(dataset, [action({ action: 'frobnicate' })]);
    expect(skipped[0]?.reason).toContain('可自动执行的动作');
    expect(skipped[0]?.reason).toContain('已确认、不改数据');
  });

  it('review_ 动作用户给的理由也进留痕 —— 那是「谁决定不动数据」的依据', () => {
    const result = applyCleaningActions(dataset, [
      action({ action: 'review_duplicates', rationale: '两条记录确实同人不同时点，保留' }),
    ]);
    expect(result.applied[0]?.action.rationale).toContain('保留');
  });
});
