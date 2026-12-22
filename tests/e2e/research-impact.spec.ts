import { test, expect } from '@playwright/test';
import { blockSemanticModelDownload, gotoHydrated } from './helpers';

test('科研结论影响分析在本地识别排序反转，AI 解读按需发送，切换口径后失效', async ({ page }, testInfo) => {
  await blockSemanticModelDownload(page);
  const sent: unknown[] = [];
  await page.route('**/api/research-impact', async route => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ json: { focus: 'reversal', review: 'strata' } });
  });
  await gotoHydrated(page, '/import');
  await page.setInputFiles('input[type=file]', 'public/sample/research-impact.csv');
  await expect(page.getByText('数据预览')).toBeVisible();
  await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();
  const trial = page.getByTestId('impact-trial');
  await trial.locator('summary').click();
  await trial.getByLabel('试算指标').selectOption('成绩');
  const code = trial.getByLabel('疑似缺失码');
  await code.fill('999');
  await trial.getByRole('button', { name: '试算影响' }).click();
  const panel = trial.getByTestId('research-impact-trial');
  await panel.getByLabel('分组字段').selectOption('分组');
  await expect(panel).toContainText('组间均值高低发生反转');
  await expect(panel).toContainText('「实验组」减「对照组」的均值差从 +291.3333 变为 -20');
  await expect(panel).toContainText('有效数值样本 6 → 5');
  expect(sent).toHaveLength(0);
  await trial.screenshot({ path: testInfo.outputPath('desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toBeVisible();
  expect(await panel.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(390);
  await trial.screenshot({ path: testInfo.outputPath('mobile.png') });
  await panel.getByRole('button', { name: 'AI 解读变化' }).click();
  await expect(panel).toContainText('应同时报告两种口径');
  expect(sent).toEqual([{ scope: 'trial', mean: 'down', median: 'down', sample: 'down', spread: 'down',
    reversal: true, groupSizesChanged: false, sparseGroups: false, excluded: false }]);
  await panel.getByLabel('分组字段').selectOption('');
  await expect(panel).not.toContainText('应同时报告两种口径');
  await panel.getByRole('button', { name: 'AI 解读变化' }).click();
  await expect(panel).toContainText('AI 解读暂不可用');
  await expect(panel).toContainText('有效数值样本 6 → 5');
  await code.fill('0999');
  await expect(panel).toHaveCount(0);
  await trial.getByRole('button', { name: '试算影响' }).click();
  await expect(trial).toContainText('未匹配到记录');
});
