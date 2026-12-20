'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { NAV_GROUPS, isActivePath, navLinkClassName } from '@/ui/lib/navigation';

export function AppSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  /**
   * 侧边栏一进页面就在视口里。Next 默认会把所有可见链接整页预取 —— 于是首屏
   * 为了几个还没点的页面，把 transformers / echarts / docx 这些重包一起下载，
   * 首次进入被拖到 3–4 秒。这里改成：默认不预取，鼠标移上去/键盘聚焦时再预热，
   * 兼顾「进场快」与「点导航不等待」。
   */
  const warm = (href: string) => router.prefetch(href);

  return (
    <nav
      aria-label="侧边导航"
      data-testid="sidebar"
      className="my-[18px] ml-[18px] mr-[18px] flex h-[calc(100vh-36px)] w-[218px] shrink-0 flex-col overflow-y-auto rounded-[26px] bg-surface px-[14px] pb-[18px] pt-[22px] shadow-[0_24px_64px_rgba(20,20,20,0.07),0_0_0_1px_rgba(20,20,20,0.025)]"
    >
      <div className="flex items-center gap-3 px-2 pb-6 pt-0.5">
        <span
          className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-ink text-white shadow-[0_8px_18px_rgba(20,20,20,0.16)]"
          aria-hidden="true"
        >
          <ShieldCheck className="h-5 w-5" />
          <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-ai-500 ring-2 ring-white/20" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[14.5px] font-semibold tracking-[-0.01em] text-ink">科研数据质量治理</p>
          <p className="mt-1 text-[10.5px] font-medium tracking-[0.16em] text-ink-muted">AGENT</p>
        </div>
      </div>

      {NAV_GROUPS.map((group) => (
        <div key={group.title} className="px-0.5 pb-5">
          {/* 用 ink-muted 而不是更浅的灰：这是要读的分组标题，浅灰在白底上不到 4.5:1 */}
          <p className="px-3 pb-2 text-[10.5px] font-semibold tracking-[0.08em] text-ink-muted">
            {group.title}
          </p>

          <ul className="space-y-1">
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = isActivePath(item.href, pathname);

              if (!item.available) {
                return (
                  <li key={item.href}>
                    {/* 待实现项保留在 DOM 里并带说明：直接不渲染会让人以为
                        产品就这几项。note 用 sr-only 补进内容 —— title 只有鼠标够得着，
                        键盘与读屏用户拿不到 */}
                    <span
                      aria-disabled="true"
                      title={item.note}
                      className="relative flex min-h-10 cursor-not-allowed items-center gap-2.5 rounded-[14px] px-3 py-2 text-sm text-ink-muted/60 max-xl:min-h-11"
                    >
                      <Icon className="h-[17px] w-[17px] shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                      <span className="sr-only">（{item.note}）</span>
                      <span className="ml-auto shrink-0 text-[10px] text-ink-muted">开发中</span>
                    </span>
                  </li>
                );
              }

              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    prefetch={false}
                    onMouseEnter={() => warm(item.href)}
                    onFocus={() => warm(item.href)}
                    aria-current={active ? 'page' : undefined}
                    className={navLinkClassName(active, 'min-h-10 px-3 py-2 max-xl:min-h-11')}
                  >
                    <Icon className="h-[17px] w-[17px] shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                    {active ? (
                      <span
                        className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-ai-500 shadow-[0_0_0_3px_rgba(255,105,0,0.18)]"
                        aria-hidden="true"
                      />
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      <div className="mt-auto rounded-[18px] border border-[#f0ece5] bg-[#f8f6f2] px-3 py-3">
        <p className="flex items-center gap-2 text-[11.5px] font-semibold leading-none text-[#302d29]">
          <span className="h-1.5 w-1.5 rounded-full bg-brand-600" aria-hidden="true" />
          数据只在本机处理
        </p>
        <p className="mt-2 text-[10.5px] leading-relaxed text-[#8c867c]">
          原始文件不上传；AI 分析发送统计摘要，提取字典时发送你粘贴的说明与表头。
        </p>
      </div>
      <p className="mt-3 text-center text-[9.5px] tracking-[0.06em] text-ink-muted/70">
        本地优先 · 每一步可核对
      </p>
    </nav>
  );
}
