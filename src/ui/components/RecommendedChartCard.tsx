'use client';

import { useMemo } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import { Chart } from '@/ui/components/Chart';
import type { RecommendedChart } from '@/ui/lib/recommendedCharts';

function buildOption(chart: RecommendedChart): EChartsCoreOption {
  const suffix = chart.valueKind === 'percent' ? '%' : '';
  const valueFormatter = (value: unknown) => `${value}${suffix}`;

  if (chart.chartType === 'pie') {
    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c} 次（{d}%）' },
      legend: { bottom: 0, type: 'scroll', textStyle: { fontSize: 11 } },
      series: [
        {
          type: 'pie',
          radius: ['38%', '63%'],
          center: ['50%', '43%'],
          avoidLabelOverlap: true,
          label: { show: true, formatter: '{d}%', fontSize: 10 },
          labelLine: { length: 6, length2: 6 },
          data: chart.labels.map((name, index) => ({ name, value: chart.values[index] ?? 0 })),
        },
      ],
    };
  }

  if (chart.horizontal) {
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter },
      grid: { left: 8, right: 34, top: 8, bottom: 8, containLabel: true },
      xAxis: {
        type: 'value',
        ...(chart.valueKind === 'percent' ? { max: 100 } : {}),
        axisLabel: { formatter: suffix ? `{value}%` : '{value}' },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        data: chart.labels,
        axisLabel: { fontSize: 11, width: 105, overflow: 'truncate' },
      },
      series: [
        {
          type: 'bar',
          data: chart.values,
          barMaxWidth: 18,
          itemStyle: { borderRadius: [0, 4, 4, 0] },
          label: {
            show: true,
            position: 'right',
            formatter: suffix ? `{c}${suffix}` : '{c}',
            fontSize: 11,
          },
        },
      ],
    };
  }

  return {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter },
    grid: { left: 8, right: 16, top: 22, bottom: 8, containLabel: true },
    xAxis: {
      type: 'category',
      data: chart.labels,
      axisLabel: { interval: 0, rotate: 30, fontSize: 10 },
    },
    yAxis: { type: 'value', axisLabel: { formatter: suffix ? `{value}%` : '{value}' } },
    series: [
      {
        type: 'bar',
        data: chart.values,
        barMaxWidth: 28,
        itemStyle: { borderRadius: [4, 4, 0, 0] },
        label: {
          show: true,
          position: 'top',
          formatter: suffix ? `{c}${suffix}` : '{c}',
          fontSize: 11,
        },
      },
    ],
  };
}

export function RecommendedChartCard({ chart }: { chart: RecommendedChart }) {
  const option = useMemo(() => buildOption(chart), [chart]);

  return (
    <div
      className="rounded-[24px] bg-surface px-5 py-4 shadow-[0_22px_54px_rgba(20,20,20,0.055),0_0_0_1px_rgba(20,20,20,0.025)]"
      data-testid="recommended-chart-card"
      data-chart-kind={chart.kind}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[17px] font-semibold tracking-[-0.02em] text-ink">{chart.title}</p>
        <span className="rounded-full bg-ai-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-ai-800">
          AI 推荐图表
        </span>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">推荐理由：{chart.reason}</p>
      <Chart
        option={option}
        ariaLabel={chart.ariaLabel}
        testId="recommended-chart"
        downloadFileName={chart.downloadFileName}
        className="mt-3 h-64 w-full"
      />
      <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">{chart.caption}</p>
    </div>
  );
}
