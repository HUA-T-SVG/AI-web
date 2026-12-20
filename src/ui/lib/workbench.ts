import type { ChecksStatus } from '@/ui/stores/datasetStore';

export interface WorkbenchConclusion {
  id: string;
  title: string;
  meta: string;
  severity: 'high' | 'medium' | 'low';
}

export interface WorkbenchViewInput {
  hasData: boolean;
  checksStatus: ChecksStatus;
  pendingReviewCount: number;
  reviewCount: number;
  appliedSteps: number;
  pendingConclusions: readonly WorkbenchConclusion[];
}

export interface WorkbenchHeadline {
  before: string;
  count: number | null;
  after: string;
  /** 标题需要明确换行时用；没有该字段就由容器自然折行。 */
  secondLine?: string;
}

export interface WorkbenchCta {
  label: string;
  href: string;
}

export interface WorkbenchView {
  headline: WorkbenchHeadline;
  description: string;
  statusLabel: string;
  primaryAction: WorkbenchCta;
  secondaryAction: WorkbenchCta;
  stats: { pending: number; conclusions: number; applied: number };
  conclusions: readonly WorkbenchConclusion[];
}

/**
 * 工作台首页只从既有 store 的事实推导下一步，不另建一份进度状态。
 *
 * 首页不是流程引擎：它只回答「有没有数据 / 有没有待确认结论 / 清洗有没有执行」，
 * 具体处哪一步仍以 AI 分析页里的消息和阶段为准。这样刷新或换标签页后，
 * 首页不会显示一个和真实数据对不上的数字。
 */
export function deriveWorkbenchView(input: WorkbenchViewInput): WorkbenchView | null {
  if (!input.hasData) return null;

  const { checksStatus, pendingReviewCount: pending, reviewCount, appliedSteps } = input;
  const conclusions = input.pendingConclusions.slice(0, 2);
  const stats = { pending, conclusions: reviewCount, applied: appliedSteps };

  if (pending > 0) {
    return {
      headline: { before: '还有 ', count: pending, after: ' 个问题，', secondLine: '等你确认。' },
      description:
        '上次分析停在「人工确认」。确认后可以继续清洗、导出报告；\n原始数据始终留在你的浏览器里。',
      statusLabel: '待确认',
      primaryAction: { label: `继续确认 ${pending} 条问题`, href: '/analysis' },
      secondaryAction: { label: '查看报告预览', href: '/export' },
      stats,
      conclusions,
    };
  }

  if (appliedSteps > 0) {
    return {
      headline: { before: '清洗已执行，', count: null, after: '可以去看报告了。' },
      description:
        '清洗动作已经写进处理留痕；报告与导出会基于当前版本生成。\n原始数据仍保留在本机。',
      statusLabel: '已执行',
      primaryAction: { label: '查看报告与导出', href: '/export' },
      secondaryAction: { label: '查看检查结果', href: '/check' },
      stats,
      conclusions,
    };
  }

  if (reviewCount > 0) {
    return {
      headline: { before: '结论都处理完了，', count: null, after: '继续下一步。' },
      description:
        '审阅结果还在本轮分析里；需要清洗的结论可在下方执行，不需要清洗的可以直接看报告。\n原始数据仍保留在本机。',
      statusLabel: '待收尾',
      primaryAction: { label: '查看审阅与执行', href: '/analysis' },
      secondaryAction: { label: '查看报告预览', href: '/export' },
      stats,
      conclusions,
    };
  }

  if (checksStatus === 'failed') {
    return {
      headline: { before: '检查没完成，', count: null, after: '可以再试一次。' },
      description:
        '检查失败或结论失效时，先回质量检查重跑；原始数据不会因此丢失。\n不会把「还没查」说成「没有问题」。',
      statusLabel: '检查失败',
      primaryAction: { label: '重新检查', href: '/check' },
      secondaryAction: { label: '去 AI 分析', href: '/analysis' },
      stats,
      conclusions,
    };
  }

  if (checksStatus === 'done') {
    return {
      headline: { before: '检查完成，', count: null, after: '继续往下看。' },
      description:
        '质量检查已经完成；可以先看问题与证据，或让 AI 逐条给建议。\n原始数据始终留在你的浏览器里。',
      statusLabel: '检查完成',
      primaryAction: { label: '查看检查结果', href: '/check' },
      secondaryAction: { label: '去 AI 分析', href: '/analysis' },
      stats,
      conclusions,
    };
  }

  return {
    headline: { before: '这份数据，', count: null, after: '准备开始检查。' },
    description:
      '数据已经在本机；先看检查结果，或直接让 AI 安排检查计划。\n原始数据始终留在你的浏览器里。',
    statusLabel: checksStatus === 'running' ? '检查中' : '待检查',
    primaryAction: { label: '继续检查', href: '/check' },
    secondaryAction: { label: '去 AI 分析', href: '/analysis' },
    stats,
    conclusions,
  };
}
