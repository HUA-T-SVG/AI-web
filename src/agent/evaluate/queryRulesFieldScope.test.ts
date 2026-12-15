import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { profileDataset, type Dataset } from '@/core';
import type { RuleIndex } from '@/knowledge/types';
import { createEvidenceLedger } from '@/ui/lib/conclusionEvidence';
import { executeToolCall } from '@/ui/lib/toolExecutors';
import { ragCasesSchema } from './ragComparison';

/**
 * 规则命中后按「适用字段」核对本来是对的，但字段写法不同不等于规则不适用：
 * 「最高修习层级」就是「最高学历」，「通道读数」就是「读数」。
 * 旧实现把这些命中直接丢弃，模型会以为「这个字段没有相关规则」。
 */
const loadRuleIndexMock = vi.hoisted(() => vi.fn());
vi.mock('@/knowledge/loadRules', () => ({
  loadRuleIndex: loadRuleIndexMock,
  RuleIndexUnavailableError: class RuleIndexUnavailableError extends Error {},
}));

const index: RuleIndex = JSON.parse(readFileSync('knowledge/index/rules.json', 'utf8'));
loadRuleIndexMock.mockResolvedValue(index);
const cases = ragCasesSchema.parse(JSON.parse(readFileSync('knowledge/eval/rag-comparison-cases.json', 'utf8')));

interface OutboundRule {
  id: string;
  字段适用性?: string;
  适用字段?: string[];
  evidenceId?: string;
}

function datasetOf(columns: readonly string[]): Dataset {
  return {
    rowCount: columns.length ? 1 : 0,
    columns: columns.map((name) => ({ name, values: [null] })),
  };
}

async function queryCase(
  item: (typeof cases)[number],
  ledger = createEvidenceLedger(),
): Promise<{ rules: OutboundRule[]; ledger: typeof ledger }> {
  const dataset = datasetOf(item.columns);
  const result = await executeToolCall(
    'query_rules',
    { query: item.query, columns: item.columns, ...(item.subject ? { subject: item.subject } : {}) },
    { dataset, profile: profileDataset(dataset), batchPolicy: { rules: {}, codes: {} }, evidence: ledger },
  );
  if (!result.ok) throw new Error(result.error);
  return { rules: (result.output as { rules: OutboundRule[] }).rules, ledger };
}

describe('query_rules 字段适用性（P0-3）', () => {
  it('11 个有适用规则的评测案例，正确规则都留在工具输出里', async () => {
    const missed: string[] = [];
    for (const item of cases.filter((entry) => entry.applicableRuleIds.length > 0)) {
      const { rules } = await queryCase(item);
      const returned = new Set(rules.map((rule) => rule.id));
      if (!item.applicableRuleIds.some((id) => returned.has(id))) missed.push(item.id);
    }
    expect(missed).toEqual([]);
  });

  it.each([
    ['aliased-education', 'general-education-vs-degree'],
    ['mixed-units', 'general-unit-mixed'],
    ['instrument-boundary', 'ds-case-instrument-range'],
    ['credit-retake-mismatch', 'ds-credit-accounting-caliber'],
  ])('%s：字段未精确匹配的规则仍返回，但标成「未确认适用」', async (caseId, ruleId) => {
    const item = cases.find((entry) => entry.id === caseId);
    if (!item) throw new Error(`案例缺失：${caseId}`);
    const ledger = createEvidenceLedger();
    const recordRule = vi.spyOn(ledger, 'recordRule');
    const { rules } = await queryCase(item, ledger);
    const rule = rules.find((entry) => entry.id === ruleId);
    expect(rule).toMatchObject({ 字段适用性: '未确认适用', 适用字段: expect.any(Array) });
    expect(rule?.适用字段?.length).toBeGreaterThan(0);
    expect(rule?.evidenceId).toBeUndefined();
    expect(recordRule.mock.calls.some(([hit]) => hit.rule.id === ruleId)).toBe(false);
  });

  it('字段精确匹配的命中仍进入证据台账', async () => {
    const item = cases.find((entry) => entry.id === 'confirmed-sentinel');
    if (!item) throw new Error('案例缺失：confirmed-sentinel');
    const { rules } = await queryCase(item);
    const rule = rules.find((entry) => entry.id === 'ds-grade-marker-special');
    expect(rule?.evidenceId).toMatch(/^R-/);
    expect(rule?.字段适用性).toBeUndefined();
  });
});
