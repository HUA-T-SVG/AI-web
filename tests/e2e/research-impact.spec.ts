import { test, expect } from '@playwright/test';
import { blockSemanticModelDownload, gotoHydrated } from './helpers';

async function openTrial(page: import('@playwright/test').Page, csv: string[]) {
  await gotoHydrated(page, '/import');
  await page.setInputFiles('input[type=file]', {
    name: 'research-impact-case.csv', mimeType: 'text/csv', buffer: Buffer.from(csv.join('\n')),
  });
  await expect(page.getByText('数据预览')).toBeVisible();
  await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();
  const trial = page.getByTestId('impact-trial');
  await trial.locator('summary').click();
  await trial.getByLabel('试算指标').selectOption('成绩');
  await trial.getByLabel('疑似缺失码').fill('999');
  await trial.getByRole('button', { name: '试算影响' }).click();
  return trial;
}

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
  expect((await trial.locator('summary').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await trial.screenshot({ path: testInfo.outputPath('mobile.png') });
  await panel.getByRole('button', { name: 'AI 解读变化' }).click();
  await expect(panel).toContainText('应同时报告两种口径');
  expect(sent).toEqual([{ scope: 'trial', mean: 'down', median: 'down', sample: 'down', spread: 'down',
    reversal: true, ties: false, groupSizesChanged: false, sparseGroups: false, excluded: false }]);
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

test('两组清洗后均值并列时明确提示，不把“未发现反转”当成稳健', async ({ page }) => {
  await blockSemanticModelDownload(page);
  const trial = await openTrial(page, ['分组,成绩', 'A,999', 'A,10', 'A,10', 'B,10', 'B,10']);
  const panel = trial.getByTestId('research-impact-trial');
  await panel.getByLabel('分组字段').selectOption('分组');
  await expect(panel).toContainText('均值并列');
  await expect(panel).toContainText('未发现均值高低反转');
  await expect(panel).toContainText('少于 5 条记录');
  await expect(panel).toContainText('分享前请核对');
});

test('多组反转优先显示影响最大的一对', async ({ page }) => {
  await blockSemanticModelDownload(page);
  const rows = [
    ['A', '999'], ['A', '999'], ['A', '10'], ['A', '10'],
    ['B', '999'], ['B', '20'], ['B', '20'],
    ['C', '100'], ['C', '100'],
    ...Array.from({ length: 20 }, () => ['D', '999']), ['D', '40'],
  ];
  const trial = await openTrial(page, ['分组,成绩', ...rows.map((row) => row.join(','))]);
  const panel = trial.getByTestId('research-impact-trial');
  await panel.getByLabel('分组字段').selectOption('分组');
  await expect(panel).toContainText('影响最大的一对');
  await expect(panel).toContainText('「C」减「D」的均值差从 -853.3333 变为 +60');
  await expect(panel).toContainText('按均值差变化幅度列出前 3 对');
});
