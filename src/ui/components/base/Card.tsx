import type { HTMLAttributes } from 'react';
import { cn } from '@/ui/lib/cn';

/**
 * 卡片是页面上唯一的容器层级：只做一层白底 + 细边框，
 * 不再套卡片里嵌卡片。需要分组时用分隔线或浅底块，避免「盒子套盒子」。
 */
export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-3xl bg-surface shadow-[0_22px_54px_rgba(20,20,20,0.055),0_0_0_1px_rgba(20,20,20,0.025)]',
        className,
      )}
      {...rest}
    />
  );
}

export function CardHeader({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 border-b border-line/80 px-6 py-5',
        className,
      )}
      {...rest}
    />
  );
}

export function CardTitle({ className, ...rest }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2
      className={cn('text-[19px] font-semibold tracking-[-0.02em] text-ink', className)}
      {...rest}
    />
  );
}

export function CardBody({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-6 py-5', className)} {...rest} />;
}
