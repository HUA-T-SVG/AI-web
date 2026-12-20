import { test, expect, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { blockSemanticModelDownload, importFixture } from './helpers';

/**
 * P1-3：检查页用独立的语义 Worker 跑类别同义，AI 的 run_checks 以前只走普通 Worker。
 * 这里从真实浏览器看两个入口：
 *   - 模型不可用时不允许 AI 冒充查过语义；
 *   - 模型准备中时 run_checks 等语义层给出结果；就绪后两个入口都包含语义待确认问题。
 *
 * 端侧模型不在 Git 里。没有本地模型时后一用例跳过（CI 不下载模型；本地先
 * `pnpm fetch:model` 再跑）。
 */

const here = dirname(fileURLToPath(import.meta.url));
const modelFile = join(
  here, '..', '..', 'public', 'models', 'Xenova', 'bge-small-zh-v1.5', 'onnx', 'model_quantized.onnx',
);
const hasLocalModel = existsSync(modelFile);

const SSE_HEADERS = {
  'content-type': 'text/event-stream',
  'x-vercel-ai-ui-message-stream': 'v1',
};
const PLAN = {
  reasoning: '核对学历列的同义写法',
  checks: [{
    checkId: 'category-synonyms',
    targetColumns: ['学历'],
    reason: '硕士与研究生字面无关但语义相近',
    priority: 'high',
  }],
};
const LITERAL_TITLE = '「学历」列存在同类别的多种写法';
const SEMANTIC_TITLE = '「学历」列有语义相近的取值，需人工确认';
const FINISH_TEXT = '检查完成，下面是结论。';

interface RunChecksOutput {
  count: number;
  issues: { checkId: string; title: string }[];
  synonymCheck?: { status: string; degradedReason?: string; embeddedKeyCount: number };
}

function uiMessageStream(chunks: unknown[]): string {
  return chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n';
}

function textStep(id: string, text: string): unknown[] {
  return [
    { type: 'text-start', id },
    { type: 'text-delta', id, delta: text },
    { type: 'text-end', id },
  ];
}

function toolStep(toolCallId: string, toolName: string, input: unknown): unknown[] {
  return [{ type: 'tool-input-available', toolCallId, toolName, input }];
}

function round(startChunk: unknown, steps: unknown[]): unknown[] {
  return [
    startChunk,
    { type: 'start-step' },
    ...steps,
    { type: 'finish-step' },
    { type: 'finish' },
  ];
}

/** 与 plan-and-rules.spec.ts 同一套 mock 规则：只由请求体决定说什么，不看调用次数。 */
function serverStartChunk(requestBody: string): unknown {
  const messages = (JSON.parse(requestBody) as { messages?: { id: string; role: string }[] }).messages;
  const last = messages?.[messages.length - 1];
  return last?.role === 'assistant' ? { type: 'start', messageId: last.id } : { type: 'start' };
}

function lastUserText(body: string): string {
  const messages = (JSON.parse(body) as { messages?: { role: string; parts: unknown[] }[] }).messages;
  const lastUser = [...(messages ?? [])].reverse().find((message) => message.role === 'user');
  return (lastUser?.parts ?? []).map((part) => (part as { text?: string }).text ?? '').join('\n');
}

async function mockCategorySynonymRun(page: Page): Promise<string[]> {
  const bodies: string[] = [];
  await page.route('**/api/agent', async (route) => {
    const body = route.request().postData() ?? '';
    bodies.push(body);
    const steps = body.includes('"tool-run_checks"')
      ? textStep('text-3', FINISH_TEXT)
      : body.includes('"tool-plan_checks"') && lastUserText(body).includes('按以下计划')
        ? toolStep('run-1', 'run_checks', { checkIds: ['category-synonyms'], columns: ['学历'] })
        : body.includes('"tool-plan_checks"')
          ? textStep('text-2', '请确认检查计划。')
          : [...textStep('text-1', '先列计划。'), ...toolStep('plan-1', 'plan_checks', PLAN)];
    await route.fulfill({
      status: 200,
      headers: SSE_HEADERS,
      body: uiMessageStream(round(serverStartChunk(body), steps)),
    });
  });
  return bodies;
}

async function runAnalysis(page: Page): Promise<void> {
  await page.getByTestId('sidebar').getByRole('link', { name: 'AI 分析' }).click();
  await page.getByPlaceholder(/这份数据，有什么问题/).fill('检查学历列的同义写法');
  await page.getByRole('button', { name: '开始分析' }).click();
  await page.getByRole('button', { name: '按此计划执行' }).click();
  await expect(page.getByText(FINISH_TEXT)).toBeVisible({ timeout: 60_000 });
}

function runChecksOutput(bodies: readonly string[]): RunChecksOutput {
  const finalBody = [...bodies].reverse().find((body) => body.includes('"tool-run_checks"'));
  if (!finalBody) throw new Error('上行请求里没有 run_checks 的结果');
  const messages = (JSON.parse(finalBody) as {
    messages?: { parts?: { type?: string; output?: unknown }[] }[];
  }).messages ?? [];
  const part = messages.flatMap((message) => message.parts ?? [])
    .find((item) => item.type === 'tool-run_checks');
  if (!part?.output) throw new Error('run_checks 没有回填结果');
  return part.output as RunChecksOutput;
}

test('语义模型不可用时，AI run_checks 标明降级，不冒充语义已查', async ({ page }) => {
  await blockSemanticModelDownload(page);
  await importFixture(page);
  await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();

  const status = page.getByTestId('synonym-status');
  await expect(status).toContainText('语义归并不可用', { timeout: 30_000 });
  await expect(status).toContainText('没有被检查');
  const cards = page.getByTestId('issue-card');
  await expect(cards.filter({ hasText: LITERAL_TITLE })).toHaveCount(1);
  await expect(cards.filter({ hasText: '语义相近的取值' })).toHaveCount(0);

  const bodies = await mockCategorySynonymRun(page);
  await runAnalysis(page);
  const output = runChecksOutput(bodies);
  expect(output.synonymCheck).toMatchObject({ status: 'degraded', embeddedKeyCount: 0 });
  expect(output.synonymCheck?.degradedReason).toContain('语义模型不可用');
  expect(output.issues.map((issue) => issue.title)).toEqual([LITERAL_TITLE]);
});

test('端侧模型准备中时 run_checks 会等待；就绪后两个入口都包含语义待确认问题', async ({ page }) => {
  test.skip(!hasLocalModel, '需要 public/models 里的端侧模型（pnpm fetch:model）；CI 不下载');
  test.setTimeout(240_000);

  let delayedModelRequests = 0;
  await page.route('**/model_quantized.onnx', async (route) => {
    delayedModelRequests += 1;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    await route.continue();
  });

  await importFixture(page);
  await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();
  const status = page.getByTestId('synonym-status');
  await expect(status).toContainText('正在后台准备语义归并', { timeout: 30_000 });

  const bodies = await mockCategorySynonymRun(page);
  await runAnalysis(page);
  const output = runChecksOutput(bodies);
  expect(output.synonymCheck).toMatchObject({ status: 'ready' });
  expect(output.synonymCheck?.embeddedKeyCount).toBeGreaterThan(0);
  const titles = output.issues.map((issue) => issue.title);
  expect(titles).toHaveLength(2);
  expect(titles).toEqual(expect.arrayContaining([LITERAL_TITLE, SEMANTIC_TITLE]));

  await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();
  await expect(status).toContainText('语义归并已就绪', { timeout: 60_000 });
  const cards = page.getByTestId('issue-card');
  await expect(cards.filter({ hasText: LITERAL_TITLE })).toHaveCount(1);
  await expect(cards.filter({ hasText: SEMANTIC_TITLE })).toHaveCount(1);
  expect(delayedModelRequests).toBeGreaterThan(0);
});
