'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/ui/components/base/Button';

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * pandas 脚本在线预览。
 *
 * 预览和下载必须来自同一份字符串：如果这里再生成一遍，界面和文件可能对不上。
 * 行号只用于阅读，不在复制/下载内容里，所以复制出来的脚本仍可直接运行。
 */
export function ScriptPreviewDialog({
  script,
  onClose,
}: {
  script: string;
  onClose: () => void;
}) {
  const [copyState, setCopyState] = useState<CopyState>('idle');

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function copyScript(): Promise<void> {
    try {
      await navigator.clipboard.writeText(script);
      setCopyState('copied');
    } catch {
      // 浏览器可能拒绝剪贴板权限或处于非安全上下文；不静默失败
      setCopyState('failed');
    }
  }

  const lines = script.split('\n');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="script-preview-title"
      data-testid="script-preview-dialog"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/30 p-4 sm:items-center"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-4xl flex-col rounded-xl border border-line bg-surface p-4 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="script-preview-title" className="text-base font-semibold text-ink">
              pandas 脚本预览
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              复制与下载使用同一份脚本；行号只用于阅读。
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="secondary"
              data-testid="script-preview-copy"
              onClick={() => void copyScript()}
            >
              {copyState === 'copied' ? '已复制' : '复制脚本'}
            </Button>
            <Button size="sm" variant="ghost" autoFocus onClick={onClose}>
              关闭
            </Button>
          </div>
        </div>

        {copyState === 'failed' ? (
          <p role="alert" className="mt-2 text-xs text-danger-700">
            复制失败，请在代码区域手动全选复制。
          </p>
        ) : null}

        <div
          className="mt-3 min-h-0 flex-1 overflow-auto rounded-lg border border-line bg-canvas"
          data-testid="script-preview-code"
        >
          <pre className="min-w-max p-3 font-mono text-xs leading-5">
            {lines.map((line, index) => (
              <div key={index} className="flex">
                <span
                  aria-hidden="true"
                  className="mr-3 inline-block w-8 shrink-0 select-none text-right text-ink-muted"
                >
                  {index + 1}
                </span>
                <code className="whitespace-pre">{line === '' ? ' ' : line}</code>
              </div>
            ))}
          </pre>
        </div>
      </div>
    </div>
  );
}
