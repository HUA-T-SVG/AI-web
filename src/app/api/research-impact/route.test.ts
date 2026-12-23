import { beforeEach, expect, it, vi } from 'vitest';
import { generateText } from 'ai';
import { isLlmConfigured } from '@/agent/server/provider';
import { POST } from './route';

vi.mock('ai', () => ({ generateText: vi.fn(), tool: (t: unknown) => t }));
vi.mock('@/agent/server/provider', () => ({ isLlmConfigured: vi.fn(), getChatModel: () => 'test-model' }));

const signals = { scope: 'trial', mean: 'down', median: 'down', sample: 'down', spread: 'down',
  reversal: true, ties: false, groupSizesChanged: false, sparseGroups: false, excluded: false };
const post = (body: unknown) => POST(new Request('http://localhost/api/research-impact', {
  method: 'POST', body: JSON.stringify(body),
}));
const valid = { focus: 'reversal', review: 'strata' };
function mockResult(input: unknown) {
  vi.mocked(generateText).mockResolvedValue({ toolCalls: [{ toolName: 'interpret', input }] } as
    unknown as Awaited<ReturnType<typeof generateText>>);
}
beforeEach(() => {
  vi.mocked(generateText).mockReset();
  vi.mocked(isLlmConfigured).mockReturnValue(true);
});

it('只接收固定的变化信号，拒绝额外的列名、数值和超长请求', async () => {
  expect((await post({ ...signals, field: '姓名' })).status).toBe(400);
  expect((await post({ ...signals, mean: 751 })).status).toBe(400);
  expect((await post('a'.repeat(1025))).status).toBe(400);
  expect(generateText).not.toHaveBeenCalled();
});

it('返回可验证的解读选择，不向前端透传任何自由文本', async () => {
  mockResult(valid);
  const response = await post(signals);
  expect(await response.json()).toEqual(valid);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(vi.mocked(generateText).mock.calls[0]?.[0].prompt).toBe(JSON.stringify(signals));
  expect((await post({ ...signals, reversal: false })).status).toBe(502);
  mockResult({ ...valid, reason: '这是显著差异' });
  expect((await post(signals)).status).toBe(502);
});

it('缺少配置、供应商不可用时可降级', async () => {
  vi.mocked(isLlmConfigured).mockReturnValue(false);
  expect((await post(signals)).status).toBe(503);
  expect(generateText).not.toHaveBeenCalled();
  vi.mocked(isLlmConfigured).mockReturnValue(true);
  vi.mocked(generateText).mockRejectedValue(new Error('PRIVATE_ERROR'));
  const response = await post(signals);
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain('PRIVATE_ERROR');
});
