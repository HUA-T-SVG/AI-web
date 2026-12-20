import { test, expect } from '@playwright/test';
import { blockSemanticModelDownload, gotoHydrated } from './helpers';

test.beforeEach(async ({ page }) => {
  await blockSemanticModelDownload(page);
});

test.describe('工作台首页', () => {
  test('首次进入显示 hero、三种研究场景与本地处理承诺', async ({ page }) => {
    await gotoHydrated(page, '/');

    const workbench = page.getByTestId('workbench');
    await expect(workbench).toBeVisible();
    await expect(workbench).toHaveAttribute('data-mode', 'home');
    await expect(page.getByRole('heading', { name: /让数据先被理解/ })).toBeVisible();
    await expect(page.getByTestId('wb-scenario-card-survey')).toContainText('问卷数据');
    await expect(page.getByTestId('wb-scenario-card-experiment')).toContainText('实验数据');
    await expect(page.getByTestId('wb-scenario-card-education')).toContainText('教育数据');
    await expect(page.getByRole('heading', { name: /数据不出浏览器/ })).toBeVisible();
    await expect(page.getByTestId('sidebar').getByRole('link', { name: '工作台' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  test('示例从首页加载后进入检查，再回工作台变成继续处理', async ({ page }) => {
    await gotoHydrated(page, '/');
    await page.getByTestId('workbench-sample-hero').click();

    await expect(page).toHaveURL(/\/check$/);
    await expect(page.getByTestId('data-context')).toContainText('检查完成');
    await page.getByTestId('sidebar').getByRole('link', { name: '工作台' }).click();
    await expect(page).toHaveURL(/\/$/);

    const workbench = page.getByTestId('workbench');
    await expect(workbench).toHaveAttribute('data-mode', 'continue');
    await expect(workbench).toContainText('示例-科研问卷.csv');
    await expect(page.getByRole('heading', { name: /检查完成/ })).toBeVisible();
    await expect(page.getByRole('link', { name: '查看检查结果' })).toHaveAttribute('href', '/check');
  });

  test('示例加载失败时说明原因，不把首页伪造成有数据', async ({ page }) => {
    await page.route('**/sample/messy-survey.csv', (route) =>
      route.fulfill({ status: 500, body: 'sample unavailable' }),
    );
    await gotoHydrated(page, '/');

    await page.getByTestId('workbench-sample-hero').click();
    await expect(page.getByText('示例数据没能加载')).toBeVisible();
    await expect(page.getByTestId('workbench')).toHaveAttribute('data-mode', 'home');
  });
});
