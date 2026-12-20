import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  blockSemanticModelDownload,
  fixturesDir,
  gotoHydrated,
  waitForAppHydrated,
} from './helpers';

test.beforeEach(async ({ page }) => {
  await blockSemanticModelDownload(page);
});

/**
 * 导入页的三张场景卡片。
 *
 * 根路径现在是工作台首页（见 workbench.spec）；从工作台或直接打开 `/import`
 * 都要能走这三张卡片与同一份示例数据，所以这里单独守住导入页的入口。
 *
 * 示例按钮走真正的 `loadSample` → 解析 → 画像 → 检查，不是另造一份数据。
 */
test('首屏三张场景卡片，问卷示例走完整流程', async ({ page }) => {
  await gotoHydrated(page, '/import');

  await expect(page.getByTestId('scenario-card')).toHaveCount(3);
  await expect(page.getByTestId('scenario-card').filter({ hasText: '问卷数据' })).toContainText('编码');
  await expect(page.getByText(/8 项规则检查仍然全部执行/)).toBeVisible();

  await page.getByTestId('scenario-sample-survey').click();
  await expect(page.getByText('数据预览')).toBeVisible();
  await expect(page.getByText('共 7 行 × 5 列')).toBeVisible();
  await expect(page.getByText('当前是示例数据')).toBeVisible();
  // 示例是合成的，界面必须说清，不能让人当成真实数据
  await expect(page.getByText(/合成示例数据/)).toBeVisible();
});

test('导入页刷新时场景恢复不触发 hydration 报错', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await gotoHydrated(page, '/import');
  const surveyCard = page.getByTestId('scenario-card').filter({ hasText: '问卷数据' });
  await surveyCard.getByRole('button', { name: '选为本次场景' }).click();
  await expect(surveyCard).toHaveAttribute('data-selected', 'true');

  // 预渲染页刷新：服务端没有 sessionStorage，客户端必须在 mount 后恢复，
  // 否则首帧选中态与 SSR HTML 不一致，React 会报 hydration 错误并整树重渲
  await page.reload();
  await waitForAppHydrated(page);
  await expect(surveyCard).toHaveAttribute('data-selected', 'true');
  expect(consoleErrors.filter((text) => /hydrat/i.test(text))).toEqual([]);
});

test('检查页「本次重点」只筛显示，不影响统计与 8 项检查', async ({ page }) => {
  await gotoHydrated(page, '/import');
  await page.getByTestId('scenario-sample-survey').click();
  await expect(page.getByText('数据预览')).toBeVisible();
  await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();

  await expect(page.getByText('8 项规则检查', { exact: true })).toBeVisible();
  await expect(page.getByTestId('scenario-focus-hint')).toContainText('8 项规则检查仍然全部执行');

  // 检查跑在 Worker 里，结论分批回来：先等状态条变成「检查完成」，再让卡片数与
  // 「共 N 条」对齐。少这一步取到的是只渲染了 3 条的中间态（示例一共 4 条），
  // 筛完仍是 3 条，前后相等 —— 单跑太快看不出来，全量跑时必现。
  await expect(page.getByTestId('data-context')).toContainText('检查完成');
  await expect(page.getByTestId('coverage-map')).toBeVisible();

  const issueHeader = page.getByText(/共 \d+ 条，可按严重程度与字段筛选/);
  const headerBefore = (await issueHeader.textContent()) ?? '';
  const total = Number(headerBefore.match(/共 (\d+) 条/)?.[1]);
  expect(total).toBeGreaterThanOrEqual(3);
  await expect(page.getByTestId('issue-card')).toHaveCount(total);

  const coverageBefore = await page.getByTestId('coverage-map').textContent();
  const before = total;

  // 「重复」不在问卷场景的重点里，筛掉后必须消失
  const duplicateCard = page.getByTestId('issue-card').filter({ hasText: '重复' });
  await expect(duplicateCard.first()).toBeVisible();

  await page.getByRole('button', { name: /本次重点/ }).click();
  // 点完立刻 count() 读到的是筛选前的 DOM，等「重复」卡片真的消失再数。
  await expect(duplicateCard).toHaveCount(0);
  const after = await page.getByTestId('issue-card').count();
  expect(after).toBeGreaterThan(0);
  expect(after).toBeLessThan(before);

  // 筛选只影响显示：清单总数、严重度统计与覆盖地图必须与筛选前逐字一致
  await expect(issueHeader).toHaveText(headerBefore);
  await expect(page.getByTestId('coverage-map')).toHaveText(coverageBefore ?? '');
  await expect(page.getByText('8 项规则检查', { exact: true })).toBeVisible();
});

test('刷新后场景跟数据一起恢复；换文件后场景清空', async ({ page }) => {
  await gotoHydrated(page, '/import');
  await page.getByTestId('scenario-sample-experiment').click();
  await expect(page.getByText('数据预览')).toBeVisible();
  await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();
  await expect(page.getByTestId('scenario-badge')).toContainText('实验数据');

  // 刷新：数据从 IndexedDB 恢复、场景从 sessionStorage 恢复
  await page.reload();
  await expect(page.getByTestId('scenario-badge')).toContainText('实验数据');

  // 换一份不同文件名的数据：上一份的场景必须清空
  await page.getByTestId('sidebar').getByRole('link', { name: '数据导入' }).click();
  await page.setInputFiles('input[type=file]', join(fixturesDir, 'messy-survey.csv'));
  await expect(page.getByText('数据预览')).toBeVisible();
  await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();
  await expect(page.getByTestId('scenario-badge')).toHaveCount(0);
});

test('窄屏场景卡片按钮不小于 44px，且不横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoHydrated(page, '/import');

  for (const id of ['survey', 'experiment', 'education']) {
    const box = await page.getByTestId(`scenario-sample-${id}`).boundingBox();
    expect(box?.height ?? 0, `${id} 示例按钮不足 44px`).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(
    false,
  );
});
