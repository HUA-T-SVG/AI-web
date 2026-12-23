'use client';

import { useState } from 'react';
import type { Dataset } from '@/core';
import { missingCodePolicyError } from '@/ui/lib/batchAction';
import type { BatchPolicy } from '@/ui/lib/batchPolicy';
import { trialMissingCode } from '@/ui/lib/cleaningComparison';
import { Button } from './base/Button';
import { impactInput, ResearchImpactPanel, useImpactAnalysis } from './ResearchImpactPanel';

/** 无须发起 AI 分析即可试算。不提交清洗决定，也不写入本批规则。 */
export function ImpactTrial({ dataset, rules, codes }: BatchPolicy & { dataset: Dataset }) {
  const [field, setField] = useState('');
  const [code, setCode] = useState('');
  const [trial, setTrial] = useState<ReturnType<typeof trialMissingCode> | undefined>();
  const policyError = field && code.trim() && missingCodePolicyError({ rules, codes }, field, code.trim());
  const analysis = useImpactAnalysis(dataset, !policyError && trial?.comparison.matchingRows ? trial.dataset : null, field);

  return (
    <details className="min-w-0 rounded-xl border border-line bg-surface px-4 py-3" data-testid="impact-trial">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink">
        科研结论影响分析
        <span className="ml-2 inline-block text-xs font-normal text-ink-muted">试算缺失码会不会改变组间排序</span>
      </summary>
      <p className="my-3 text-xs leading-relaxed text-ink-muted">
        例如，成绩中的 999 可能代表缺考。比较保留原值和转为缺失两种口径，再选择班级查看组间差异。
        按原写法匹配，999 不匹配 0999。本地试算不会修改数据或规则。
      </p>
      <form className="flex flex-wrap items-end gap-3 text-xs text-ink-muted" onSubmit={e => {
        e.preventDefault();
        if (field && code.trim() && !policyError) setTrial(trialMissingCode(dataset, field, code.trim()));
      }}>
        <label className="min-w-32 flex-1">试算指标
          <select className={impactInput} value={field} onChange={e => {
            setField(e.target.value); setTrial(undefined); setCode('');
          }}>
            <option value="">选择数值字段</option>
            {analysis.fields.map((f, i) => <option key={i} value={f}>{f}</option>)}
          </select>
        </label>
        <label className="min-w-32 flex-1">疑似缺失码
          <input className={impactInput} value={code} maxLength={80} placeholder="例如 999"
            onChange={e => { setCode(e.target.value); setTrial(undefined); }} />
        </label>
        <Button type="submit" size="sm" disabled={!field || !code.trim() || Boolean(policyError)}>试算影响</Button>
      </form>
      {policyError || trial === null ? (
        <p role="alert" className="mt-3 text-xs text-warning-700">{policyError || '无法试算，请检查字段和编码。'}</p>
      ) : trial && (trial.comparison.matchingRows > 0
        ? <ResearchImpactPanel analysis={analysis} scope="trial" standalone />
        : <p className="mt-3 text-xs text-ink-muted">未匹配到记录，请核对编码的写法。</p>)}
    </details>
  );
}
