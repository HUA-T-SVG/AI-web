'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { NAV_GROUPS, isActivePath, navLinkClassName } from '@/ui/lib/navigation';

/**
 * 窄屏顶部导航条。
 *
 * 必须是客户端组件：选中态要看 usePathname，而外壳本身要留在服务端。
 * 待实现项同样列出来（置灰）—— 只显示可点的两项，会让手机上打开的人
 * 以为产品就只有两个功能。
 *
 * 链接高度按 44px 做：这一条是手指点的，py-1.5 只有 30px 上下，链接又挨着，
 * 误触一下就会整页切走。桌面侧栏不走这个组件，所以直接写 min-h-11 不影响别处。
 */
export function MobileNav() {
  const pathname = usePathname();
  const router = useRouter();
  // 同侧边栏：顶部导航也全在首屏，默认预取会把各页面的重包一起拉下来。
  // 改为悬停/聚焦时预热，首屏只下载当前页需要的代码。
  const warm = (href: string) => router.prefetch(href);

  return (
    <nav
      aria-label="顶部导航"
      data-testid="mobile-nav"
      className="sticky top-0 z-30 bg-canvas/95 backdrop-blur md:hidden"
    >
      <div className="flex items-center gap-2.5 px-4 pb-1 pt-3.5">
        <span
          className="relative flex h-8 w-8 items-center justify-center rounded-[10px] bg-ink text-white shadow-[0_6px_14px_rgba(20,20,20,0.16)]"
          aria-hidden="true"
        >
          <ShieldCheck className="h-4 w-4" />
          <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-ai-500" />
        </span>
        <span className="text-[14px] font-semibold tracking-[-0.01em] text-ink">科研数据质量治理</span>
        <span className="text-[10px] font-medium tracking-[0.14em] text-ink-muted">AGENT</span>
      </div>

      <ul className="flex gap-1 overflow-x-auto px-3 py-2.5">
        {NAV_GROUPS.flatMap((group) => group.items).map((item) => {
          const active = isActivePath(item.href, pathname);

          if (!item.available) {
            return (
              <li key={item.href} className="shrink-0">
                <span
                  aria-disabled="true"
                  title={item.note}
                  className="relative flex min-h-11 cursor-not-allowed items-center gap-1 rounded-full px-3 py-1.5 text-sm text-ink-muted/60"
                >
                  {item.label}
                  <span className="sr-only">（{item.note}）</span>
                  <span className="text-xs text-ink-muted">· 开发中</span>
                </span>
              </li>
            );
          }

          return (
            <li key={item.href} className="shrink-0">
              <Link
                href={item.href}
                prefetch={false}
                onMouseEnter={() => warm(item.href)}
                onFocus={() => warm(item.href)}
                onTouchStart={() => warm(item.href)}
                aria-current={active ? 'page' : undefined}
                className={navLinkClassName(active, 'min-h-11 px-3 py-1.5 text-[13px]')}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
