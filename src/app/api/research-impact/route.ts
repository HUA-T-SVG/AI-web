import { generateText, tool } from 'ai';
import { getChatModel, isLlmConfigured } from '@/agent/server/provider';
import { createRateLimiter } from '@/agent/server/rateLimit';
import { impactSignals, interpretation, supportsInterpretation } from '@/agent/shared/impact';
import { readBoundedJson } from '@/agent/server/readBoundedJson';

export const maxDuration = 25;
const limiter = createRateLimiter({ max: 12, windowMs: 300_000 });

export async function POST(request: Request) {
  const input = impactSignals.safeParse(await readBoundedJson(request, 1024).catch(() => null));
  if (!input.success) return Response.json({ error: '请重新计算变化。' }, { status: 400 });
  if (!isLlmConfigured()) return Response.json({ error: '未配置 AI 服务。' }, { status: 503 });
  const key = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown';
  const limit = limiter.check(key);
  if (!limit.allowed) return Response.json({ error: '稍后再试。' }, { status: 429 });
  try {
    const answer = await generateText({
      model: getChatModel(),
      system: '为科研人员解读清洗前后的统计变化。根据给定变化信号挑一个最值得说明的事实 focus，再选一个最有用的复核步骤 review。优先解读 reversal 组间均值反转，其次是 groups 组规模变化、稀疏或均值并列、sample 样本量改变、center 均值或中位数改变、spread 标准差改变、excluded 排除非数值。无对应信号用 baseline。strata 仅限存在组别信号。只调用 interpret 一次。',
      prompt: JSON.stringify(input.data),
      tools: { interpret: tool({ description: '选择有证据支持的解读和复核步骤', inputSchema: interpretation }) },
      toolChoice: { type: 'tool', toolName: 'interpret' },
      maxRetries: 0, maxOutputTokens: 200,
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]),
    });
    const call = answer.toolCalls.length === 1 ? answer.toolCalls[0] : undefined;
    const result = interpretation.safeParse(call?.toolName === 'interpret' && call.input);
    if (result.success && supportsInterpretation(input.data, result.data)) {
      return Response.json(result.data, { headers: { 'Cache-Control': 'no-store' } });
    }
  } catch { /* 服务异常时保留本地判断，绝不将上游异常回显给用户。 */ }
  return Response.json({ error: '未能生成可核对的解读。' }, { status: 502 });
}
