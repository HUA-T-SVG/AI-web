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
  /** 当前这一轮有结论且尚未执行过；做过清洗后重新分析时，不能被上一轮的 appliedSteps 压住。 */
  reviewOpen: boolean;
  appliedSteps: number;
  /** 当前工作数据是否真的改过；「记录了动作但 0 改动」不能写成「清洗已执行」。 */
  dataChanged: boolean;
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
  statusTone: 'done' | 'pending';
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

  const { checksStatus, pendingReviewCount: pending, reviewCount, reviewOpen, appliedSteps, dataChanged } = input;
  const conclusions = input.pendingConclusions.slice(0, 2);
  const stats = { pending, conclusions: reviewCount, applied: appliedSteps };

  if (pending > 0) {
    return {
      headline: { before: '还有 ', count: pending, after: ' 个问题，', secondLine: '等你确认。' },
      description:
        '上次分析停在「人工确认」。确认后可以继续清洗、导出报告；\n原始数据始终留在你的浏览器里。',
      statusLabel: '待确认',
      statusTone: 'pending',
      primaryAction: { label: `继续确认 ${pending} 条问题`, href: '/analysis' },
      secondaryAction: { label: '查看报告预览', href: '/export' },
      stats,
      conclusions,
    };
  }

  if (reviewOpen) {
    return {
      headline: { before: '本轮结论已生成，', count: null, after: '等你查看。' },
      description:
        '审阅区里可能还有需要人工核对或执行的条目；处理完即可导出。\n原始数据仍保留在本机。',
      statusLabel: '待收尾',
      statusTone: 'pending',
      primaryAction: { label: '查看审阅与执行', href: '/analysis' },
      secondaryAction: { label: '查看报告预览', href: '/export' },
      stats,
      conclusions,
    };
  }

  if (appliedSteps > 0) {
    return {
      headline: dataChanged
        ? { before: '清洗已执行，', count: null, after: '可以去看报告了。' }
        : { before: '处理动作已记录，', count: null, after: '可以去看报告了。' },
      description: dataChanged
        ? '清洗动作已经写进处理留痕；报告与导出会基于当前版本生成。\n原始数据仍保留在本机。'
        : '这轮决定已经写进处理留痕，但数据没有实际改动；报告与导出仍会如实记录。\n原始数据没有被改动。',
      statusLabel: dataChanged ? '已执行' : '已记录',
      statusTone: 'done',
      primaryAction: { label: '查看报告与导出', href: '/export' },
      secondaryAction: { label: '查看检查结果', href: '/check' },
      stats,
      conclusions,
    };
  }

  if (reviewCount > 0) {
    return {
      headline: { before: '本轮结论已生成，', count: null, after: '等你查看。' },
      description:
        '审阅区里可能还有需要人工核对或执行的条目；处理完即可导出。\n原始数据仍保留在本机。',
      statusLabel: '待收尾',
      statusTone: 'pending',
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
      statusTone: 'pending',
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
      statusTone: 'done',
      primaryAction: { label: '查看检查结果', href: '/check' },
      secondaryAction: { label: '去 AI 分析', href: '/analysis' },
      stats,
      conclusions,
    };
  }

  if (checksStatus === 'running') {
    return {
      headline: { before: '这份数据，', count: null, after: '正在检查。' },
      description:
        '本地检查正在运行；完成后可以继续查看问题与证据。\n原始数据始终留在你的浏览器里。',
      statusLabel: '检查中',
      statusTone: 'pending',
      primaryAction: { label: '查看检查进度', href: '/check' },
      secondaryAction: { label: '去 AI 分析', href: '/analysis' },
      stats,
      conclusions,
    };
  }

  return {
    headline: { before: '这份数据，', count: null, after: '准备开始检查。' },
    description:
      '数据已经在本机；先看检查结果，或直接让 AI 安排检查计划。\n原始数据始终留在你的浏览器里。',
    statusLabel: '待检查',
    statusTone: 'pending',
    primaryAction: { label: '继续检查', href: '/check' },
    secondaryAction: { label: '去 AI 分析', href: '/analysis' },
    stats,
    conclusions,
  };
}
