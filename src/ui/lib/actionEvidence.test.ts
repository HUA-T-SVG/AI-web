import { describe, expect, it } from 'vitest';
import { runAllChecks, type Dataset, type QualityIssue } from '@/core';
import type { Issue } from '@/agent/shared/schemas';
import { actionSupportedByCheck, validateEvidenceAction } from './actionEvidence';

const duplicateDataset: Dataset = {
  rowCount: 4,
  columns: [
    { name: '学号', values: ['001', '002', '001', '004'] },
    { name: '成绩', values: [85, 85, 85, 90] },
  ],
};

function duplicateIssue(options?: Parameters<typeof runAllChecks>[1]): QualityIssue {
  const [issue] = runAllChecks(duplicateDataset, { enabled: ['duplicates'], ...options });
  if (!issue) throw new Error('fixture 应当产出一条重复问题');
  return issue;
}

function proposal(
  checkId: string,
  action: string,
  columns: string[],
  params: Record<string, unknown> = {},
  suggestionColumns: string[] = columns,
): Issue {
  return {
    checkId,
    severity: 'medium',
    title: '示例结论',
    description: '示例描述',
    columns,
    suggestion: { action, params, rationale: '示例理由', columns: suggestionColumns },
    confidence: 0.6,
  };
}

describe('证据能支持哪些改数动作', () => {
  it('缺失证据只能支持填补缺失，不能支持去重', () => {
    expect(actionSupportedByCheck('missing', 'fill_missing')).toBe(true);
    expect(actionSupportedByCheck('missing', 'remove_duplicates')).toBe(false);
  });

  it('重复证据支持去重，同义证据支持归并，值域证据支持转缺失码', () => {
    expect(actionSupportedByCheck('duplicates', 'remove_duplicates')).toBe(true);
    expect(actionSupportedByCheck('category-synonyms', 'merge_categories')).toBe(true);
    expect(actionSupportedByCheck('range-rules', 'set_code_missing')).toBe(true);
    // 各管各的：重复证据不能拿来填缺失，值域证据不能拿来删行
    expect(actionSupportedByCheck('duplicates', 'fill_missing')).toBe(false);
    expect(actionSupportedByCheck('range-rules', 'remove_duplicates')).toBe(false);
  });

  it('不改数据的人工核实动作不受限制', () => {
    expect(actionSupportedByCheck('missing', 'review_outliers')).toBe(true);
    expect(actionSupportedByCheck('outliers', 'unify_unit')).toBe(true);
    expect(actionSupportedByCheck('missing', 'review_disposition_only')).toBe(true);
  });
});

describe('validateEvidenceAction', () => {
  it('缺失证据 + 按成绩去重：降为待核对，并说清证据只够支撑什么', () => {
    const check: QualityIssue = {
      id: 'missing:成绩',
      checkId: 'missing',
      severity: 'medium',
      title: '「成绩」存在缺失值',
      description: '该列有 1 个缺失值。',
      evidence: { columns: ['成绩'], rowIndices: [2], statistics: { missingCount: 1 } },
      suggestion: { action: 'review_disposition_only', params: {}, rationale: '核对缺失原因' },
      confidence: 1,
    };
    const issue = proposal('missing', 'remove_duplicates', ['成绩'], { columns: ['成绩'] });

    const result = validateEvidenceAction(issue, check);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain('缺失值');
      expect(result.reason).toContain('填充缺失值');
      expect(result.reason).toContain('待核对');
    }
  });

  it('重复证据 + 整行去重：放行', () => {
    const check = duplicateIssue();
    // 整行去重的动作参数是空数组，问题本身仍可展示涉及的列
    const issue = proposal('duplicates', 'remove_duplicates', ['学号', '成绩'], { columns: [] }, []);

    expect(validateEvidenceAction(issue, check).ok).toBe(true);
  });

  it('整行重复的证据不能改成单列去重', () => {
    const check = duplicateIssue();
    const issue = proposal('duplicates', 'remove_duplicates', ['成绩'], { columns: ['成绩'] });

    const result = validateEvidenceAction(issue, check);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('整行');
  });

  it('按学号判重的证据，范围不能扩大到成绩', () => {
    const check = duplicateIssue({ duplicates: { keyColumns: ['学号'] } });
    const widened = proposal('duplicates', 'remove_duplicates', ['成绩'], { columns: ['成绩'] });
    const same = proposal('duplicates', 'remove_duplicates', ['学号'], { columns: ['学号'] });

    expect(validateEvidenceAction(widened, check).ok).toBe(false);
    expect(validateEvidenceAction(same, check).ok).toBe(true);
  });
});
