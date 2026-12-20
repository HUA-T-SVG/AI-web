import { test, expect, type Page, type Route } from '@playwright/test';
import { blockSemanticModelDownload, importFixture } from './helpers';

/**
 * 模型失败时，用户要能看懂发生了什么、下一步做什么。
 *
 * 语义不可用的降级另有 semantic-parity / mobile-a11y 覆盖；这里守的是 API 层：
 * 缺 Key、演示额度用完、超时与网络断开。错误卡片由 AgentPanel 渲染，
 * 不依赖真实供应商，也不花 API 费用。
 */
test.beforeEach(async ({ page }) => {
  await blockSemanticModelDownload(page);
});

async function openAnalysisAndAsk(page: Page, handler: (route: Route) => Promise<void>) {
  await page.route('**/api/agent', handler);
  await importFixture(page);
  await page.getByTestId('sidebar').getByRole('link', { name: 'AI 分析' }).click();
  await expect(page).toHaveURL(/\/analysis$/);
  await page.getByPlaceholder(/这份数据，有什么问题/).fill('请分析这份数据');
  await page.getByRole('button', { name: '开始分析' }).click();
  return page.getByTestId('llm-error');
}

test('服务端缺少 LLM 配置：说明缺哪些变量，不给无效的重试按钮', async ({ page }) => {
  const alert = await openAnalysisAndAsk(page, (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        error:
          'AI 分析需要先配置大模型接口，当前缺少：LLM_API_KEY。请在项目根目录的 .env.local 里补齐（可参照 .env.example），然后重启开发服务器。',
      }),
    }),
  );

  await expect(alert).toContainText('大模型接口未配置');
  await expect(alert).toContainText('LLM_API_KEY');
  await expect(alert).toContainText('.env.local');
  await expect(alert.getByRole('button', { name: /重试/ })).toHaveCount(0);
});

test('演示额度用完：说清不是模型故障，点重试会再发一次请求', async ({ page }) => {
  let requests = 0;
  const alert = await openAnalysisAndAsk(page, async (route) => {
    requests += 1;
    await route.fulfill({
      status: 429,
      contentType: 'application/json',
      headers: { 'retry-after': '30' },
      body: JSON.stringify({
        error:
          '本站的演示额度有限：短时间内请求次数过多，请约 30 秒后再试。这是演示站防止模型配额被单个访客耗尽，不是模型服务出错。',
      }),
    });
  });

  await expect(alert).toContainText('请求太频繁');
  await expect(alert).toContainText('不是模型服务的问题');
  // 首轮尚未产生检查计划时，按钮可能是「从制定检查计划重试」，不是固定的「重试一次」。
  const retry = alert.getByRole('button', { name: /重试/ });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect.poll(() => requests).toBeGreaterThanOrEqual(2);
});

test('模型超时：提示请求超时并保留重试入口', async ({ page }) => {
  const alert = await openAnalysisAndAsk(page, (route) =>
    route.fulfill({
      status: 504,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'request timeout' }),
    }),
  );

  await expect(alert).toContainText('请求超时');
  await expect(alert.getByRole('button', { name: /重试/ })).toBeVisible();
});

test('网络断开：给出可重试的连接失败提示', async ({ page }) => {
  const alert = await openAnalysisAndAsk(page, (route) => route.abort('failed'));

  await expect(alert).toContainText('连接模型服务失败');
  await expect(alert.getByRole('button', { name: /重试/ })).toBeVisible();
});
