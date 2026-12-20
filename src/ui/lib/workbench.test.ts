import { describe, expect, it } from 'vitest';
import { deriveWorkbenchView, type WorkbenchConclusion, type WorkbenchViewInput } from './workbench';

const conclusions: WorkbenchConclusion[] = [
  { id: 'a', title: '年龄列存在缺失', meta: '2 条缺失 · 28.6%', severity: 'medium' },
  { id: 'b', title: '学历列有 5 种写法', meta: '建议核对是否归并', severity: 'low' },
  { id: 'c', title: '发现 2 条重复记录', meta: '学号重复', severity: 'medium' },
];

function input(overrides: Partial<WorkbenchViewInput> = {}): WorkbenchViewInput {
  return {
    hasData: true,
    checksStatus: 'done',
    pendingReviewCount: 0,
    reviewCount: 0,
    appliedSteps: 0,
    pendingConclusions: conclusions,
    ...overrides,
  };
}

describe('deriveWorkbenchView', () => {
  it('没有数据时不给继续处理状态，首页回到首次进入', () => {
    expect(deriveWorkbenchView(input({ hasData: false }))).toBeNull();
  });

  it('有待确认结论时优先让人回到审阅，并只带前两条摘要', () => {
    const view = deriveWorkbenchView(
      input({ pendingReviewCount: 3, reviewCount: 4, appliedSteps: 0 }),
    );

    expect(view).not.toBeNull();
    expect(view?.headline).toEqual({
      before: '还有 ',
      count: 3,
      after: ' 个问题，',
      secondLine: '等你确认。',
    });
    expect(view?.statusLabel).toBe('待确认');
    expect(view?.primaryAction).toEqual({ label: '继续确认 3 条问题', href: '/analysis' });
    expect(view?.secondaryAction).toEqual({ label: '查看报告预览', href: '/export' });
    expect(view?.stats).toEqual({ pending: 3, conclusions: 4, applied: 0 });
    expect(view?.conclusions.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('结论都处理完但还没执行清洗时，引导回审阅与执行', () => {
    const view = deriveWorkbenchView(
      input({ pendingReviewCount: 0, reviewCount: 2, appliedSteps: 0 }),
    );

    expect(view?.statusLabel).toBe('待收尾');
    expect(view?.primaryAction).toEqual({ label: '查看审阅与执行', href: '/analysis' });
    expect(view?.secondaryAction).toEqual({ label: '查看报告预览', href: '/export' });
  });

  it('执行过清洗后，主按钮改为查看报告与导出', () => {
    const view = deriveWorkbenchView(
      input({ pendingReviewCount: 0, reviewCount: 2, appliedSteps: 1 }),
    );

    expect(view?.statusLabel).toBe('已执行');
    expect(view?.primaryAction).toEqual({ label: '查看报告与导出', href: '/export' });
    expect(view?.secondaryAction).toEqual({ label: '查看检查结果', href: '/check' });
  });

  it('检查完成但没有 AI 结论时，先去质量检查；检查失败时明说再试', () => {
    const done = deriveWorkbenchView(input({ checksStatus: 'done' }));
    expect(done?.statusLabel).toBe('检查完成');
    expect(done?.primaryAction).toEqual({ label: '查看检查结果', href: '/check' });

    const failed = deriveWorkbenchView(input({ checksStatus: 'failed' }));
    expect(failed?.statusLabel).toBe('检查失败');
    expect(failed?.primaryAction).toEqual({ label: '重新检查', href: '/check' });
    expect(failed?.headline.after).toContain('再试一次');
  });

  it('数据刚就绪时，主按钮是继续检查，未开始时不会声称“检查完成”', () => {
    const idle = deriveWorkbenchView(input({ checksStatus: 'idle' }));
    expect(idle?.statusLabel).toBe('待检查');
    expect(idle?.primaryAction).toEqual({ label: '继续检查', href: '/check' });

    const running = deriveWorkbenchView(input({ checksStatus: 'running' }));
    expect(running?.statusLabel).toBe('检查中');
  });
});
