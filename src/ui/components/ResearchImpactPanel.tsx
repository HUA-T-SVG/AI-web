'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChartNoAxesCombined } from 'lucide-react';
import type { Dataset } from '@/core';
import { analyzeImpact, type ResearchImpact } from '@/core/researchImpact';
import { describeSignals, explainSignals, interpretation, supportsInterpretation } from '@/agent/shared/impact';
import { isPersonalIdentifierColumn } from '@/agent/shared/summary';
import {
  groupRows, impactLabels, impactMethod, impactNotes, impactRows, impactShareWarnings, type ImpactScope,
} from '@/ui/lib/researchImpact';
import { Button } from './base/Button';

const scopeNames = { trial: '单项试算', batch: '整批试算', result: '已执行对比' };
export const impactInput = 'mt-1 block w-full min-w-0 rounded-lg border border-line-strong bg-surface px-2 py-2 text-sm text-ink max-md:min-h-11';

export function useImpactAnalysis(before: Dataset | null, after: Dataset | null, fixedField?: string) {
  const [selection, select] = useState<{ base: Dataset | null; field: string; group: string }>();
  const selected = selection?.base === before ? selection : undefined;
  const field = fixedField ?? selected?.field ?? '';
  const group = selected?.field === field ? selected.group : '';
  const fields = useMemo(() => before?.columns.map(c => c.name).filter(name => name && !isPersonalIdentifierColumn(name)) ?? [], [before]);
  const result = useMemo(() => before && after && field
    ? analyzeImpact(before, after, field, group || undefined) : undefined, [before, after, field, group]);
  return {
    fields, field, group, impact: result?.impact, error: result?.error,
    setField: (name: string) => select({ base: before, field: name, group: '' }),
    setGroup: (name: string) => select({ base: before, field, group: name }),
  };
}

function Explanation({ impact, scope }: { impact: ResearchImpact; scope: ImpactScope }) {
  const [reply, setReply] = useState<{ source: ResearchImpact; pending?: boolean; text?: string }>();
  const current = reply?.source === impact ? reply : undefined;
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), [impact]);

  async function request() {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const signals = describeSignals(impact, scope);
    setReply({ source: impact, pending: true });
    try {
      const response = await fetch('/api/research-impact', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(signals), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]),
      });
      if (!response.ok) throw new Error();
      const parsed = interpretation.safeParse(await response.json());
      if (!parsed.success || !supportsInterpretation(signals, parsed.data)) throw new Error();
      if (!controller.signal.aborted) setReply({ source: impact, text: explainSignals(signals, parsed.data) });
    } catch {
      if (!controller.signal.aborted) setReply({ source: impact });
    }
  }

  return (
    <div className="border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" disabled={current?.pending} onClick={request}>
          {current?.pending ? '正在解读…' : current ? '重新解读' : 'AI 解读变化'}
        </Button>
        <span className="min-w-36 flex-1">点击仅发送对比类型、变化方向和风险标记。字段名、组名和数值留在本机。</span>
      </div>
      <div aria-live="polite">
        {current && !current.pending && <p className="mt-2 rounded-lg bg-ai-50 p-3 text-ink">
          {current.text ? 'AI 建议复核 · ' + current.text : 'AI 解读暂不可用，仍可查看本地统计。'}
        </p>}
      </div>
    </div>
  );
}

function StatsTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <div className="@container overflow-x-auto rounded-lg border border-line tabular-nums text-ink">
      <div className="divide-y divide-line @lg:hidden">
        <div className="bg-canvas px-3 py-2 font-medium">{headers[0]}</div>
        {rows.map(([name, ...values]) => (
          <div className="px-3 py-2" key={name}>
            <p className="font-medium">{name}</p>
            <dl className={values.length === 3 ? 'mt-1 grid grid-cols-3 gap-1' : 'mt-1 grid grid-cols-2 gap-2'}>
              {values.map((value, index) => <div key={index}>
                <dt className="text-ink-muted">{headers[index + 1]}</dt>
                <dd>{value}</dd>
              </div>)}
            </dl>
          </div>
        ))}
      </div>
      <table className="hidden w-full text-right text-xs @lg:table">
        <thead className="bg-canvas text-ink-muted"><tr>
          {headers.map(h => <th scope="col" key={h} className="whitespace-nowrap px-3 py-2 font-medium first:text-left">{h}</th>)}
        </tr></thead>
        <tbody>{rows.map(([name, ...values]) => (
          <tr key={name} className="border-t border-line">
            <th scope="row" className="min-w-20 max-w-48 px-3 py-2 text-left font-medium [overflow-wrap:anywhere]">{name}</th>
            {values.map((value, index) => <td className="whitespace-nowrap px-3 py-2" key={index}>{value}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

/** 只画排序，不用线段斜率表达变化幅度。两侧均标出实际的高低顺序。 */
function RankChange({ impact, scope }: { impact: ResearchImpact; scope: ImpactScope }) {
  const pair = impact.reversals[0];
  if (!pair) return null;
  const [higher, lower] = pair.beforeGap > 0 ? [pair.first, pair.second] : [pair.second, pair.first];
  const [left, right] = impactLabels[scope];
  return (
    <figure className="rounded-lg border border-line p-3">
      <figcaption className="mb-2 font-medium text-ink">均值排序 · 从高到低{impact.reversals.length > 1 && '（影响最大的一对）'}</figcaption>
      <div className="grid grid-cols-[1fr_24%_1fr] items-center gap-x-2 gap-y-1 text-center">
        <span>{left}</span><span aria-hidden="true">→</span><span>{right}</span>
        <span className="rounded bg-brand-50 p-1 font-medium text-brand-800">{higher}</span>
        <svg className="row-span-2 h-16 w-full" viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 14 C42 14 58 46 100 46" fill="none" stroke="currentColor" strokeWidth="2" className="text-brand-700" />
          <path d="M0 46 C42 46 58 14 100 14" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="4 3" className="text-ai-700" />
        </svg>
        <span className="rounded bg-ai-50 p-1 font-medium text-ai-800">{lower}</span>
        <span className="rounded bg-ai-50 p-1 font-medium text-ai-800">{lower}</span>
        <span className="rounded bg-brand-50 p-1 font-medium text-brand-800">{higher}</span>
      </div>
    </figure>
  );
}

export function ResearchImpactPanel({ analysis, scope, standalone = false }: {
  analysis: ReturnType<typeof useImpactAnalysis>; scope: ImpactScope; standalone?: boolean;
}) {
  const { fields, field, group, setField, setGroup, impact, error } = analysis;
  const [left, right] = impactLabels[scope];
  return (
    <section data-testid={'research-impact-' + scope}
      className="my-3 min-w-0 space-y-3 rounded-xl border border-line bg-surface p-3 text-xs leading-relaxed text-ink-muted [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
          <ChartNoAxesCombined size={17} aria-hidden="true" />{standalone ? '保留原值与转为缺失' : '科研结论影响分析'}
        </h3>
        <span className="rounded-full bg-brand-50 px-2 py-1 text-brand-800">{scopeNames[scope]}</span>
      </div>
      {scope !== 'trial' && <p>{scope === 'batch'
        ? '选择研究指标，比较本批动作执行前后的变化。仅试算，尚未修改数据。'
        : '比较原始数据与当前数据。选定后写入本次 PDF、Word 和 JSON，清空指标可移除。'}</p>}
      <div className="flex flex-wrap items-end gap-2">
        {scope === 'trial' ? <p className="min-w-32 flex-1 py-2 text-ink">指标「{field}」</p> :
          <label className="min-w-32 flex-1">分析指标
            <select className={impactInput} value={field} onChange={e => setField(e.target.value)}>
              <option value="">选择数值字段</option>
              {fields.map((f, i) => <option key={i} value={f}>{f}</option>)}
            </select>
          </label>}
        <label className="min-w-32 flex-1">分组字段
          <select className={impactInput} value={group} disabled={!field} onChange={e => setGroup(e.target.value)}>
            <option value="">不分组</option>
            {fields.filter(f => f !== field).map((f, i) => <option key={i} value={f}>{f}</option>)}
          </select>
        </label>
      </div>
      {error && <p role="alert" className="text-warning-700">{error}</p>}
      {impact && <>
        {impactShareWarnings(impact).map((warning, index) => (
          <p key={index} className="rounded-lg bg-warning-50 p-3 text-warning-700">{warning}</p>
        ))}
        <div aria-live="polite" className={'space-y-1 rounded-lg p-3 ' +
          (impact.reversals.length || impact.before.mean === null || impact.after.mean === null
            ? 'bg-warning-50 text-warning-700' : 'bg-brand-50 text-brand-800')}>
          {impactNotes(impact).map((note, i) => <p className="first:font-semibold" key={i}>{note}</p>)}
        </div>
        <RankChange impact={impact} scope={scope} />
        {impact.groups.length > 0 && <StatsTable headers={['组别', '有效样本', left + '均值', right + '均值', '均值变化']} rows={groupRows(impact)} />}
        <StatsTable headers={['总体统计', left, right, '变化']} rows={impactRows(impact)} />
        <p>{impactMethod}</p>
        <Explanation impact={impact} scope={scope} />
      </>}
    </section>
  );
}
