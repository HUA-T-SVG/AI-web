import type { ReactNode } from 'react';

/**
 * 页面标题区。
 *
 * 五个页面共用同一条标题规则：h1 只出现一次、说明最多两行、
 * 操作按钮在宽屏靠右、窄屏落到标题下方。页面不再各自写标题样式。
 */
export function PageHeader({
  title,
  description,
  meta,
  actions,
}: {
  title: string;
  description?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-7 flex flex-col gap-4 sm:mb-9 lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0">
        <h1 className="text-[34px] font-semibold leading-[1.15] tracking-[-0.035em] text-ink sm:text-[40px]">
          {title}
        </h1>
        {description ? (
          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-ink-muted">{description}</p>
        ) : null}
        {meta ? <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-muted">{meta}</div> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
