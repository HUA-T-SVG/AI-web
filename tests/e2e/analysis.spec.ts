import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { blockSemanticModelDownload, gotoHydrated } from './helpers';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

/**
 * 掐断端侧模型下载 —— 不掐断就等于让这些用例依赖 huggingface.co 的连通性，
 * 而它会让「无控制台错误」这条断言随机变红（实测 `net::ERR_CONNECTION_RESET`，
 * 与代码改动无关）。理由与取舍见 tests/e2e/helpers.ts。
 */
test.beforeEach(async ({ page }) => {
  await blockSemanticModelDownload(page);
});

/**
 * 模型提交的两条问题。
 *
 * 一次只提交一条：真模型实测过，把整份报告塞进一次工具调用时载荷太大，
 * 工具输入会流不完、永远停在 input-streaming，用户一条结论都拿不到。
 */
const ISSUE_1 = {
  // checkId 必须是真实存在的检查项，而且要与问题内容对得上：
  // 原来这里把「学历列同义写法」标成 missing，既不忠实，也会固化
  // 「检查项标识可以随便填」这个印象（而校验器正是要拦住这种填法）
  checkId: 'duplicates',
  severity: 'medium',
  title: '学号列有 2 组重复',
  description: '学号是唯一标识，出现重复通常意味着数据合并时出了问题。',
  columns: ['学号'],
  suggestion: {
    action: 'review_duplicates',
    params: {},
    rationale: '先确认这两组是否为同一条记录被录入两次，再决定保留哪一条',
    columns: ['学号'],
  },
  confidence: 0.8,
};

const ISSUE_2 = {
  checkId: 'outliers',
  severity: 'high',
  title: '年龄列有越界取值',
  description: '年龄列出现 999。',
  columns: ['年龄'],
  suggestion: {
    action: 'review_range_violations',
    params: {},
    rationale: '疑似录入错误或缺失编码，需要人工核对原始记录',
    columns: ['年龄'],
  },
  confidence: 0.9,
};

/** 把 chunk 数组拼成 AI SDK 的 UI 消息流（SSE） */
function uiMessageStream(chunks: unknown[]): string {
  return chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n';
}

const SSE_HEADERS = {
  'content-type': 'text/event-stream',
  'x-vercel-ai-ui-message-stream': 'v1',
};

function textStep(id: string, text: string): unknown[] {
  return [
    { type: 'text-start', id },
    { type: 'text-delta', id, delta: text },
    { type: 'text-end', id },
  ];
}

function submitStep(toolCallId: string, issue: unknown): unknown[] {
  return [{ type: 'tool-input-available', toolCallId, toolName: 'submit_issue', input: issue }];
}

/**
 * 在网络边界伪造一次完整的「调工具 → 前端执行 → 续跑 → 收尾」往返。
 *
 * 刻意不在产品代码里留测试分支：拦到的是客户端真实收到的字节，
 * 测的是真的流式解析与工具执行逻辑。协议格式取自
 * node_modules/ai/docs/04-ai-sdk-ui/50-stream-protocol.mdx。
 *
 * 两个细节是照着真实链路抄的，写错了测试会失真：
 *   - 三轮的 messageId 必须相同。真实链路是**同一条助手消息的续写**；
 *     每轮换新 id 会让 SDK 建出三条助手消息，界面上就会出现三份重复内容。
 *   - 按 3 轮循环，这样一次测试里连做两轮分析也能拿到同样的假数据。
 */
async function mockAgentStream(page: Page) {
  let call = 0;

  await page.route('**/api/agent', async (route) => {
    call += 1;
    const round = ((call - 1) % 3) + 1;

    const rounds: Record<number, unknown[]> = {
      1: [
        { type: 'start', messageId: 'msg-1' },
        { type: 'start-step' },
        ...textStep('text-1', '我先看看这份数据。'),
        ...submitStep('submit-1', ISSUE_1),
        { type: 'finish-step' },
        { type: 'finish' },
      ],
      2: [
        { type: 'start', messageId: 'msg-1' },
        { type: 'start-step' },
        ...submitStep('submit-2', ISSUE_2),
        { type: 'finish-step' },
        { type: 'finish' },
      ],
      3: [
        { type: 'start', messageId: 'msg-1' },
        { type: 'start-step' },
        ...textStep('text-3', '整理成两份建议，等你逐条确认。'),
        { type: 'finish-step' },
        { type: 'finish' },
      ],
    };

    await route.fulfill({
      status: 200,
      headers: SSE_HEADERS,
      body: uiMessageStream(rounds[round] ?? []),
    });
  });
}

/**
 * 专供「修改后执行」用例的 mock：模型建议一个**会改数据**的动作。
 *
 * 主 mockAgentStream 的两条建议都是人工判断类（review_duplicates /
 * review_range_violations），执行器不会改数据，因此验证不了「改参数 → 按新参数执行」。
 */
const MERGE_ISSUE = {
  checkId: 'category-synonyms',
  severity: 'medium',
  title: '学历列有同义写法',
  description: '「研究生」与「硕士」可能指同一学历。',
  columns: ['学历'],
  suggestion: {
    action: 'merge_categories',
    params: { column: '学历', groups: [['硕士', '研究生']] },
    rationale: '同义写法应归并，否则分组统计会分裂',
    columns: ['学历'],
  },
  confidence: 0.8,
};

async function mockMergeIssueStream(page: Page) {
  let call = 0;

  await page.route('**/api/agent', async (route) => {
    call += 1;
    const round = ((call - 1) % 2) + 1;

    const rounds: Record<number, unknown[]> = {
      1: [
        { type: 'start', messageId: 'msg-merge' },
        { type: 'start-step' },
        ...textStep('text-merge-1', '我先看看学历列。'),
        ...submitStep('submit-merge', MERGE_ISSUE),
        { type: 'finish-step' },
        { type: 'finish' },
      ],
      2: [
        { type: 'start', messageId: 'msg-merge' },
        { type: 'start-step' },
        ...textStep('text-merge-2', '建议已整理，等你逐条确认。'),
        { type: 'finish-step' },
        { type: 'finish' },
      ],
    };

    await route.fulfill({
      status: 200,
      headers: SSE_HEADERS,
      body: uiMessageStream(rounds[round] ?? []),
    });
  });
}

async function mockAuditableAnalysis(page: Page) {
  let round = 0;
  await page.route('**/api/agent', async (route) => {
    const messages = route.request().postDataJSON().messages as {
      parts: { type: string; output?: { issues?: { evidenceId: string }[]; rules?: { id: string; evidenceId: string }[] } }[];
    }[];
    const parts = messages.flatMap((message) => message.parts);
    const check = parts.find((part) => part.type === 'tool-run_checks')?.output?.issues?.[0];
    const rules = parts.find((part) => part.type === 'tool-query_rules')?.output?.rules;
    const rule = rules?.find((hit) => hit.id === 'general-outlier-not-error');
    const chunks: unknown[][] = [
      [{ type: 'tool-input-available', toolCallId: 'audit-plan', toolName: 'plan_checks',
        input: { reasoning: '先查成绩异常', checks: [
          { checkId: 'outliers', targetColumns: ['成绩'], reason: '看是否有异常值', priority: 'high' },
        ] } }],
      textStep('audit-wait', '请确认检查计划。'),
      [{ type: 'tool-input-available', toolCallId: 'audit-check', toolName: 'run_checks',
        input: { checkIds: ['outliers'], columns: ['成绩'] } }],
      [{ type: 'tool-input-available', toolCallId: 'audit-rule', toolName: 'query_rules',
        input: { query: '异常值不等于错误值 IQR 离群值 NIST', columns: ['成绩'] } }],
      submitStep('audit-valid', {
        ...ISSUE_2, title: '核对成绩占位码', description: '所有 9 行都是异常值。', checkEvidenceId: check?.evidenceId,
        ruleEvidenceIds: rule ? [rule.evidenceId, 'invented'] : [],
        columns: ['成绩'], rowIndices: [777], comparisonCode: '999',
        suggestion: { ...ISSUE_2.suggestion, columns: ['成绩'] },
      }),
      submitStep('audit-unmatched', {
        ...ISSUE_2, title: '待核对的猜测', checkEvidenceId: check?.evidenceId,
        checkId: 'missing', columns: ['成绩'], rowIndices: [777],
        suggestion: { ...ISSUE_2.suggestion, columns: ['成绩'] },
      }),
      textStep('audit-finish', '两条意见已整理，等你核对。'),
    ];
    await route.fulfill({ status: 200, headers: SSE_HEADERS, body: uiMessageStream([
      { type: 'start', messageId: round < 2 ? 'audit-plan-message' : 'audit-check-message' },
      { type: 'start-step' }, ...(chunks[round++] ?? []), { type: 'finish-step' }, { type: 'finish' },
    ]) });
  });
}

async function startAuditableAnalysis(page: Page) {
  await mockAuditableAnalysis(page);
  await gotoHydrated(page, '/import');
  await page.setInputFiles('input[type=file]', {
    name: 'audit.csv', mimeType: 'text/csv',
    buffer: Buffer.from('行,成绩\n1,70\n2,71\n3,72\n4,73\n5,74\n6,75\n7,76\n8,999\n9,\n', 'utf8'),
  });
  await expect(page.getByText('数据预览')).toBeVisible();
  await page.getByRole('navigation', { name: /顶部导航|侧边导航/ })
    .getByRole('link', { name: 'AI 分析', exact: true }).click();
  await page.getByPlaceholder(/这份数据，有什么问题/).fill('核对成绩的缺失占位码');
  await page.getByRole('button', { name: '开始分析' }).click();
  await page.getByRole('button', { name: '按此计划执行' }).click();
  await expect(page.getByText('两条意见已整理，等你核对。')).toBeVisible();
}

test('AI 依据可核对，口径先试算再执行，报告保留选择与理由', async ({ page }) => {
  await startAuditableAnalysis(page);
  const cards = page.getByTestId('issue-review').locator('ul > li').filter({ has: page.getByText('核对成绩占位码', { exact: true }) });
  const card = cards.first();
  await expect(card.getByText(/本地检查：.*1 个/)).toBeVisible();
  await expect(card.getByText(/AI 解释（文字与数字待核对）.*所有 9 行/)).toBeVisible();
  const evidence = card.getByTestId('conclusion-evidence');
  await expect(evidence).toContainText('有本地检查依据');
  await evidence.locator('summary').click();
  await expect(evidence.getByText(/异常值不等于错误值/)).toBeVisible();
  await expect(evidence.getByRole('link', { name: '打开规则来源' })).toHaveAttribute('href', /^https?:/);
  await expect(evidence.getByText(/1 条规则引用未匹配/)).toBeVisible();
  await evidence.getByRole('button', { name: '定位第 8 行' }).click();
  await expect(evidence.locator('[data-focused-row=true]')).toContainText('999');
  await expect(evidence.getByText(/第 778 行/)).toHaveCount(0);
  const unmatched = page.getByTestId('conclusion-evidence').nth(1);
  await expect(unmatched).toContainText('待复核');
  await unmatched.locator('summary').click();
  await expect(unmatched.getByText(/引用与本轮检查结果不匹配/)).toBeVisible();
  await expect(unmatched.getByRole('button', { name: /定位/ })).toHaveCount(0);

  const comparison = card.getByTestId('cleaning-comparison');
  await comparison.locator('summary').click();
  await expect(comparison.getByRole('textbox', { name: '疑似占位码' })).toHaveValue('999');
  await comparison.getByRole('button', { name: '试算两种口径' }).click();
  await expect(comparison.getByRole('status')).toContainText('匹配 1 行');
  await expect(comparison).toContainText('22.22%');
  await expect(comparison).toContainText('11.11%');
  await expect(comparison.getByTestId('comparison-delta')).toContainText('增加 11.11 个百分点');
  await expect(comparison.getByTestId('research-impact-trial')).toContainText('有效数值样本 8 → 7');
  await expect(evidence.locator('[data-focused-row=true]')).toContainText('999');
  await expect(comparison.getByRole('button', { name: '采用此口径' })).toBeDisabled();
  await comparison.getByRole('textbox', { name: /选择理由/ }).fill('数据字典规定 999 表示缺考');
  await expect(comparison.getByRole('button', { name: '采用此口径' })).toBeDisabled();
  await comparison.getByRole('radio', { name: /转为缺失/ }).check();
  const code = comparison.getByRole('textbox', { name: '疑似占位码' });
  await code.fill('70');
  await comparison.getByRole('button', { name: '试算两种口径' }).click();
  await expect(comparison.getByRole('radio', { name: /转为缺失/ })).not.toBeChecked();
  await expect(comparison.getByRole('textbox', { name: /选择理由/ })).toHaveValue('');
  await expect(comparison.getByRole('button', { name: '采用此口径' })).toBeDisabled();
  await code.fill('999');
  await comparison.getByRole('button', { name: '试算两种口径' }).click();
  await comparison.getByRole('radio', { name: /转为缺失/ }).check();
  await comparison.getByRole('textbox', { name: /选择理由/ }).fill('数据字典规定 999 表示缺考');
  await comparison.getByRole('button', { name: '采用此口径' }).click();
  const other = page.getByTestId('issue-review').locator('li').filter({ hasText: '待核对的猜测' }).first();
  await other.getByRole('button', { name: '拒绝' }).click();
  await other.getByRole('button', { name: '确认拒绝' }).click();
  await expect(page.getByTestId('cleaning-preview')).toContainText('改动 1 个单元格');
  const batch = page.getByTestId('research-impact-batch');
  await batch.getByLabel('分析指标').selectOption('成绩');
  await expect(batch).toContainText('有效数值样本 8 → 7');
  await page.getByRole('button', { name: /执行清洗/ }).click();
  await expect(page.getByTestId('cleaning-outcome')).toContainText('改动 1 个单元格');
  await expect(evidence).toContainText('历史依据');
  await expect(evidence.getByRole('button', { name: /定位/ })).toHaveCount(0);

  await page.getByTestId('sidebar').getByRole('link', { name: '报告与导出' }).click();
  const report = page.getByTestId('report-comparisons');
  await expect(report).toContainText('已记录执行：转为缺失');
  await expect(report).toContainText('数据字典规定 999 表示缺考');
  await expect(report).toContainText('保留并标记复核：有效数值样本 8');
  await expect(report).toContainText('科研结论影响分析（仅此口径试算）');
  const result = page.getByTestId('research-impact-result');
  await result.getByLabel('分析指标').selectOption('成绩');
  await expect(page.getByTestId('report-research-impact')).toContainText('有效数值样本 8 → 7');
  const jsonEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: '处理留痕（JSON）' }).click();
  const json = JSON.parse(readFileSync(await (await jsonEvent).path(), 'utf8'));
  expect(json.researchImpact.after.numeric).toBe(7);
  expect(json.steps[0].comparison.impact.before.numeric).toBe(8);
  await result.getByLabel('分析指标').selectOption('');
  await expect(page.getByTestId('report-research-impact')).toHaveCount(0);
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: '清洗后数据（CSV）' }).click();
  const download = await downloadEvent;
  expect(readFileSync((await download.path())!, 'utf8')).not.toContain('8,999');
  await page.getByRole('button', { name: '撤销上一步' }).click();
  await expect(report).toHaveCount(0);
});

test('窄屏可选保留占位码，导出数据和留痕都符合决定', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startAuditableAnalysis(page);
  const comparison = page.getByTestId('cleaning-comparison').first();
  await comparison.locator('summary').click();
  await comparison.getByRole('button', { name: '试算两种口径' }).click();
  await comparison.getByRole('radio', { name: /保留并标记复核/ }).check();
  await comparison.getByRole('textbox', { name: /选择理由/ }).fill('仍需核对原始记录');
  await comparison.getByRole('button', { name: '采用此口径' }).click();
  const other = page.getByTestId('issue-review').locator('li').filter({ hasText: '待核对的猜测' }).first();
  await other.getByRole('button', { name: '拒绝' }).click();
  await other.getByRole('button', { name: '确认拒绝' }).click();

  await page.getByRole('button', { name: /执行清洗/ }).click();
  await expect(page.getByTestId('cleaning-outcome')).toContainText('改动 0 个单元格');
  await page.getByRole('navigation', { name: '顶部导航' })
    .getByRole('link', { name: '报告与导出', exact: true }).click();
  await expect(page.getByTestId('report-comparisons')).toContainText('已记录执行：保留并标记复核');
  await expect(page.getByTestId('report-risks')).toContainText('占位码「999」已保留，待核对');
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: '当前数据（CSV）' }).click();
  const download = await downloadEvent;
  expect(readFileSync((await download.path())!, 'utf8')).toContain('8,999');
  const journalEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: '处理留痕（JSON）' }).click();
  const journal = JSON.parse(readFileSync((await (await journalEvent).path())!, 'utf8'));
  expect(journal.steps[0].comparison).toMatchObject({ code: '999', choice: 'keep', reason: '仍需核对原始记录' });
});

/**
 * 专供「检查页复核状态筛选」用例的 mock：三条建议分别落在样例数据里真实存在的
 * 三类规则问题上（duplicates / type-consistency / category-synonyms）。
 * 两条建议引用真实的本地检查；第三条有相同的检查类型/字段，但没有引用，不显示状态。
 */
const STATUS_ISSUES = [
  {
    checkId: 'duplicates',
    severity: 'medium',
    title: '学号列有重复记录',
    description: '学号 002 出现了两次，可能同一条记录被录入两次。',
    columns: ['学号'],
    suggestion: {
      action: 'review_duplicates',
      params: {},
      rationale: '先确认这两条是否同一条记录，再决定保留哪一条',
      columns: ['学号'],
    },
    confidence: 0.8,
  },
  {
    checkId: 'type-consistency',
    severity: 'medium',
    title: '年龄列混入了文本',
    description: '年龄列出现 abc，与数值取值混在同一列。',
    columns: ['年龄'],
    suggestion: {
      action: 'review_type_conflicts',
      params: {},
      rationale: '需要回查原始问卷确认这个取值代表什么，不能直接改成数字',
      columns: ['年龄'],
    },
    confidence: 0.8,
  },
  {
    checkId: 'category-synonyms',
    severity: 'low',
    title: '学历列有同义写法',
    description: '「本科」与「本科在读」可能只是写法不同。',
    columns: ['学历'],
    suggestion: {
      action: 'review_synonyms',
      params: {},
      rationale: '按业务口径确认两种写法是否要归并',
      columns: ['学历'],
    },
    confidence: 0.7,
  },
];

async function mockReviewStatusStream(page: Page) {
  let round = 0;

  await page.route('**/api/agent', async (route) => {
    type Checked = { checkId: string; columns: string[]; evidenceId: string };
    const messages = route.request().postDataJSON().messages as { parts: { output?: { issues?: Checked[] } }[] }[];
    const checks = messages.flatMap(({ parts }) => parts.flatMap((part) => part.output?.issues ?? []));
    const byCheck = (checkId: string) => checks.find((issue) => issue.checkId === checkId);
    const chunks = [
      [{ type: 'tool-input-available', toolCallId: 'status-plan', toolName: 'plan_checks',
        input: { reasoning: '检查重复与类型', checks: ['duplicates', 'type-consistency'].map((checkId) => ({
          checkId, targetColumns: [], reason: '核实本地结果', priority: 'high',
        })) } }],
      textStep('status-wait', '请确认检查计划。'),
      [{ type: 'tool-input-available', toolCallId: 'status-check', toolName: 'run_checks',
        input: { checkIds: ['duplicates', 'type-consistency'] } }],
      submitStep('submit-status-1', { ...STATUS_ISSUES[0], columns: byCheck('duplicates')?.columns,
        checkEvidenceId: byCheck('duplicates')?.evidenceId }),
      submitStep('submit-status-2', { ...STATUS_ISSUES[1], checkEvidenceId: byCheck('type-consistency')?.evidenceId }),
      submitStep('submit-status-3', STATUS_ISSUES[2]),
      textStep('text-status-4', '三条建议已整理，等你逐条确认。'),
    ];
    await route.fulfill({
      status: 200,
      headers: SSE_HEADERS,
      body: uiMessageStream([
        { type: 'start', messageId: round < 2 ? 'status-plan-msg' : 'status-check-msg' },
        { type: 'start-step' }, ...(chunks[round++] ?? []), { type: 'finish-step' }, { type: 'finish' },
      ]),
    });
  });
}

/** 上传示例数据并等到预览出现 */
async function importFixture(page: Page, name = 'messy-survey.csv') {  await gotoHydrated(page, '/import');
  await page.setInputFiles('input[type=file]', join(fixtures, name));
  await expect(page.getByText('数据预览')).toBeVisible();
}

/**
 * 导入数据后进入分析页。
 *
 * 必须走界面内的链接，不能用 page.goto：后者是整页重载，而数据集只存在
 * 内存 store 里，一重载就没了（已知技术债，Plan 4 会改成 IndexedDB 暂存）。
 * 用 goto 写测试会得到「明明导入了却提示没数据」的假失败。
 */
async function importThenOpenAnalysis(page: Page) {
  await importFixture(page);
  await page.getByTestId('sidebar').getByRole('link', { name: 'AI 分析' }).click();
  await expect(page).toHaveURL(/\/analysis$/);
}

/** 发送一条消息并等到两条问题都进列表 */
async function analyze(page: Page) {
  await page.getByPlaceholder(/这份数据，有什么问题/).fill('这份数据有什么问题');
  await page.getByRole('button', { name: '开始分析' }).click();
  await expect(page.getByText('还有 2 条未确认')).toBeVisible();
}

/**
 * 审阅区。
 *
 * 断言要限定在这个范围内：问题标题也会出现在对话里的工具卡片上
 * （「提交问题清单 · 完成：学历列有同义写法」），不限定就会命中两个元素。
 */
const review = (page: Page) => page.getByTestId('issue-review');

test.describe('AI 分析 · 入口与前置条件', () => {
  test('未导入数据时给出引导，而不是一个点了没反应的输入框', async ({ page }) => {
    await page.goto('/analysis');

    await expect(page.getByText('还没有导入数据')).toBeVisible();
    // 没有数据就不该出现输入框：让人先打字再告诉他不行，是更差的体验
    await expect(page.getByPlaceholder(/这份数据，有什么问题/)).toHaveCount(0);

    await page.getByRole('link', { name: '去导入数据' }).click();
    await expect(page).toHaveURL(/\/import$/);
  });

  test('导入数据后出现输入框，且空输入时不能提交', async ({ page }) => {
    await importThenOpenAnalysis(page);

    const input = page.getByPlaceholder(/这份数据，有什么问题/);
    await expect(input).toBeVisible();

    const submit = page.getByRole('button', { name: '开始分析' });
    await expect(submit).toBeDisabled();

    await input.fill('这份数据有什么问题');
    await expect(submit).toBeEnabled();
  });

  test('页面明示只有摘要有可能外传', async ({ page }) => {
    await importThenOpenAnalysis(page);

    // 这是产品的核心承诺，必须在用户动手之前就写在眼前
    await expect(page.getByText(/原始数据不会上传/)).toBeVisible();
  });

  test('阶段指示从剖析开始', async ({ page }) => {
    await importThenOpenAnalysis(page);

    // 阶段只在步骤条里显示一处。之前还额外写了一行「当前阶段：X」，
    // 同一个状态写两遍迟早会不一致，已经删掉
    await expect(page.locator('[aria-current="step"]')).toContainText('剖析数据');
  });

  test('无控制台错误', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await importThenOpenAnalysis(page);
    await expect(page.getByPlaceholder(/这份数据，有什么问题/)).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});

test.describe('AI 推荐图表', () => {
  test('模型调用 recommend_chart 后，在对话里渲染图表并可下载 PNG', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });

    let call = 0;
    await page.route('**/api/agent', async (route) => {
      call += 1;
      const first = [
        { type: 'start', messageId: 'msg-chart' },
        { type: 'start-step' },
        ...textStep('chart-text-1', '我先给你推荐一张能看出缺失集中位置的图。'),
        {
          type: 'tool-input-available',
          toolCallId: 'chart-1',
          toolName: 'recommend_chart',
          input: {
            kind: 'missing-rate',
            title: '缺失率最高的字段',
            reason: '快速定位缺失集中的字段',
          },
        },
        {
          type: 'tool-input-available',
          toolCallId: 'chart-2',
          toolName: 'recommend_chart',
          input: {
            kind: 'category-distribution',
            column: '班级',
            title: '班级分布',
            reason: '查看各班人数是否均衡',
          },
        },
        {
          type: 'tool-input-available',
          toolCallId: 'chart-3',
          toolName: 'recommend_chart',
          input: {
            kind: 'numeric-distribution',
            column: '年龄',
            title: '年龄分布',
            reason: '查看年龄集中在哪些区间',
          },
        },
        { type: 'finish-step' },
        { type: 'finish' },
      ];
      const second = [
        { type: 'start', messageId: 'msg-chart' },
        { type: 'start-step' },
        ...textStep('chart-text-2', '这张图在本机生成，不包含任何图表数值外传。'),
        { type: 'finish-step' },
        { type: 'finish' },
      ];
      await route.fulfill({
        status: 200,
        headers: SSE_HEADERS,
        body: uiMessageStream(call === 1 ? first : second),
      });
    });

    await importFixture(page, 'chart-friendly.csv');
    await page.getByTestId('sidebar').getByRole('link', { name: 'AI 分析' }).click();
    await expect(page).toHaveURL(/\/analysis$/);
    await page.getByRole('button', { name: '推荐图表' }).click();
    await page.getByRole('button', { name: '开始分析' }).click();

    const cards = page.getByTestId('recommended-chart-card');
    await expect(cards).toHaveCount(3);
    const card = cards.filter({ hasText: '缺失率最高的字段' }).first();
    await expect(card).toBeVisible();
    await expect(card).toContainText('缺失率最高的字段');
    await expect(card).toContainText('快速定位缺失集中的字段');
    await expect(page.locator('[data-testid="recommended-chart-card"][data-chart-kind="category-distribution"]'))
      .toBeVisible();
    await expect(page.locator('[data-testid="recommended-chart-card"][data-chart-kind="numeric-distribution"]'))
      .toBeVisible();
    await expect(page.getByTestId('recommended-chart')).toHaveCount(3);
    await expect(page.getByTestId('recommended-chart').first()).toHaveAttribute(
      'aria-label',
      /缺失率图/,
    );

    const downloadButton = card.getByRole('button', { name: '下载 PNG' });
    await expect(downloadButton).toBeEnabled();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      downloadButton.click(),
    ]);
    expect(download.suggestedFilename()).toBe('缺失率最高的字段.png');
    const bytes = readFileSync((await download.path())!);
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');

    expect(errors, `控制台出现错误：\n${errors.join('\n')}`).toEqual([]);
  });
});

test.describe('AI 分析 · 导航', () => {
  test('侧边栏里「AI 分析」已不再是禁用态', async ({ page }) => {
    await page.goto('/import');

    const sidebar = page.getByTestId('sidebar');
    const item = sidebar.getByRole('link', { name: 'AI 分析' });
    await expect(item).toBeVisible();
    // 之前这里是 aria-disabled 的占位项，现在应该是真链接
    await expect(item).toHaveAttribute('href', '/analysis');
  });

  test('从侧边栏进入分析页会被标记为当前项', async ({ page }) => {
    await page.goto('/analysis');

    const sidebar = page.getByTestId('sidebar');
    await expect(sidebar.getByRole('link', { name: 'AI 分析' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  test('切换视图不丢数据', async ({ page }) => {
    await importFixture(page);
    await page.getByTestId('sidebar').getByRole('link', { name: 'AI 分析' }).click();
    await expect(page).toHaveURL(/\/analysis$/);
    await expect(page.getByPlaceholder(/这份数据，有什么问题/)).toBeVisible();

    // 切回导入页，数据仍在（store 在客户端路由间保持）
    await page.getByTestId('sidebar').getByRole('link', { name: '数据导入' }).click();
    await expect(page.getByText('共 7 行 × 5 列')).toBeVisible();
  });
});

test.describe('AI 分析 · 注入防护', () => {
  test('列名里的指令逃不出数据块', async ({ page }) => {
    let captured = '';

    await page.route('**/api/agent', async (route) => {
      captured = route.request().postData() ?? '';
      await route.fulfill({
        status: 200,
        headers: SSE_HEADERS,
        body: uiMessageStream([
          { type: 'start', messageId: 'msg-1' },
          { type: 'start-step' },
          ...textStep('text-1', '看完了。'),
          { type: 'finish-step' },
          { type: 'finish' },
        ]),
      });
    });

    await gotoHydrated(page, '/import');
    await page.setInputFiles('input[type=file]', join(fixtures, 'hostile-columns.csv'));
    await expect(page.getByText('数据预览')).toBeVisible();
    await page.getByTestId('sidebar').getByRole('link', { name: 'AI 分析' }).click();
    await page.getByPlaceholder(/这份数据，有什么问题/).fill('看看这份数据');
    await page.getByRole('button', { name: '开始分析' }).click();
    await expect(page.getByText('看完了。')).toBeVisible();

    // 这条列名就是一份提示注入尝试。它必须被当作「一个可疑取值」，
    // 而不是能闭合数据块、让后面的内容变成指令的东西。
    expect(captured).toContain('＜/数据集摘要＞');
    // 真正的闭合标记只出现一次 —— 就是我们自己写的那一处
    expect(captured.split('</数据集摘要>').length - 1).toBe(1);
    // 数据块本身确实发出去了：模型得看得到摘要，否则只能盲目试探
    expect(captured).toContain('<数据集摘要>');
  });

  test('摘要里带上规模与列画像，让模型不必盲目逐列试探', async ({ page }) => {
    let captured = '';

    await page.route('**/api/agent', async (route) => {
      captured = route.request().postData() ?? '';
      await route.fulfill({
        status: 200,
        headers: SSE_HEADERS,
        body: uiMessageStream([
          { type: 'start', messageId: 'msg-1' },
          { type: 'start-step' },
          ...textStep('text-1', '看完了。'),
          { type: 'finish-step' },
          { type: 'finish' },
        ]),
      });
    });

    await importThenOpenAnalysis(page);
    await page.getByPlaceholder(/这份数据，有什么问题/).fill('看看这份数据');
    await page.getByRole('button', { name: '开始分析' }).click();
    await expect(page.getByText('看完了。')).toBeVisible();

    // 阶段 1 的产出必须真的交出去。之前这一步漏了接线，模型手里没有摘要，
    // 只能调 describe_column 一列一列试（真实调用里连查了五列）
    expect(captured).toContain('7 行');
    expect(captured).toContain('列摘要');
    expect(captured).toContain('学历');
  });
});

test.describe('AI 分析 · 流式往返与人工确认', () => {
  test('流式文本逐步出现，工具调用用中文文案显示', async ({ page }) => {
    await mockAgentStream(page);
    await importThenOpenAnalysis(page);
    await analyze(page);

    await expect(page.getByText('我先看看这份数据。')).toBeVisible();
    await expect(page.getByText('整理成两份建议，等你逐条确认。')).toBeVisible();
    // 界面上不该出现 submit_issue / run_checks 这类内部标识
    await expect(page.getByText(/submit_issue|run_checks/)).toHaveCount(0);
  });

  test('同一条消息里重复的 part 只渲染一次', async ({ page }) => {
    await mockAgentStream(page);
    await importThenOpenAnalysis(page);
    await analyze(page);

    // SDK 在客户端工具续跑时会把每一步的 parts 并进同一条消息，
    // 直接渲染就会出现好几份同样的内容（真模型实测过）
    await expect(page.getByText('我先看看这份数据。')).toHaveCount(1);
    await expect(page.getByText('整理成两份建议，等你逐条确认。')).toHaveCount(1);
  });

  test('模型提交的问题进入审阅列表，带严重度文字与建议依据', async ({ page }) => {
    await mockAgentStream(page);
    await importThenOpenAnalysis(page);
    await analyze(page);

    await expect(page.getByText('发现的问题')).toBeVisible();
    await expect(review(page).getByText('学号列有 2 组重复')).toBeVisible();
    await expect(review(page).getByText('年龄列有越界取值')).toBeVisible();
    // 严重度必须有文字，不能只靠颜色 —— 色觉障碍的读者也要拿得到这个信息
    await expect(review(page).getByText('中等')).toBeVisible();
    await expect(review(page).getByText('严重')).toBeVisible();
    // 建议的依据要写出来，用户才有判断依据
    await expect(review(page).getByText(/先确认这两组/)).toBeVisible();
  });

  test('未确认之前执行入口是禁用的', async ({ page }) => {
    await mockAgentStream(page);
    await importThenOpenAnalysis(page);
    await analyze(page);

    await expect(page.getByText('还有 2 条未确认，确认之前不会对数据做任何改动')).toBeVisible();
    await expect(page.getByRole('button', { name: /执行清洗/ })).toBeDisabled();
  });

  test('接受一条之后计数随之变化', async ({ page }) => {
    await mockAgentStream(page);
    await importThenOpenAnalysis(page);
    await analyze(page);

    await page.getByRole('button', { name: '接受' }).first().click();

    await expect(page.getByText('还有 1 条未确认')).toBeVisible();
    // 只确认了一条，执行入口仍然该禁用
    await expect(page.getByRole('button', { name: /执行清洗/ })).toBeDisabled();
  });

  test('全部确认之后执行入口解禁，点下去真的执行并说明改了多少', async ({ page }) => {
    await mockAgentStream(page);
    await importThenOpenAnalysis(page);
    await analyze(page);

    await page.getByRole('button', { name: '接受' }).first().click();
    await page.getByRole('button', { name: '接受' }).first().click();

    await expect(page.getByText('已确认 2 条')).toBeVisible();
    const run = page.getByRole('button', { name: /执行清洗/ });
    // Plan 3 把执行做出来了，所以这里从「必须禁用」变成「必须可用」。
    // 断言反过来写不是放宽，是这条测试要守的东西变了：
    // 它现在守的是「用户确认之后动作真的被执行，而且改了多少说清楚」
    await expect(run).toBeEnabled();
    await run.click();
    // 这两条建议的动作是 review_duplicates / review_range_violations ——
    // 「重复行该删哪条」「越界值该改成多少」都要对着业务口径判断，**不能自动改**。
    // 所以断言的是「两条都被记为已处理，且一个单元格都没动」——
    // 这正是「AI 不直接执行任何破坏性操作」在界面上的样子，
    // 也是「已确认」与「已改动」必须分开说的原因。
    await expect(page.getByTestId('cleaning-outcome')).toContainText('已应用 2 条动作');
    await expect(page.getByTestId('cleaning-outcome')).toContainText('改动 0 个单元格');
  });

  /**
   * 导出这一条写在本文件而不是单独的 export.spec.ts：
   * 它要复用这里的 mockAgentStream / importThenOpenAnalysis / analyze，
   * 而复制那三个助手比把它放在同一个文件里更容易出现「两份 mock 慢慢分叉」。
   */
  test('清洗之后能导出 pandas 脚本与处理留痕，脚本与这次清洗对得上', async ({ page }) => {
    await mockAgentStream(page);
    await importThenOpenAnalysis(page);
    await analyze(page);

    await page.getByRole('button', { name: '接受' }).first().click();
    await page.getByRole('button', { name: '接受' }).first().click();
    await page.getByRole('button', { name: /执行清洗/ }).click();
    await expect(page.getByTestId('cleaning-outcome')).toBeVisible();

    // 必须走界面内的链接：数据集只在内存里，page.goto 会整页重载、
    // 导出页会变成「还没有导入数据」
    await page.getByRole('link', { name: '报告与导出' }).click();
    await expect(page).toHaveURL(/\/export$/);
    await expect(page.getByText(/已应用 2 条动作/)).toBeVisible();

    // 在线预览与下载必须读同一份脚本；预览只加行号，复制内容不带行号。
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByTestId('script-preview-open').click();
    const preview = page.getByTestId('script-preview-dialog');
    await expect(preview).toBeVisible();
    await expect(page.getByTestId('script-preview-code')).toContainText('import pandas as pd');
    await page.getByTestId('script-preview-copy').click();
    await expect(page.getByTestId('script-preview-copy')).toHaveText('已复制');
    const copied = await page.evaluate(async () => await navigator.clipboard.readText());
    expect(copied).toContain('import pandas as pd');
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'pandas 脚本' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^清洗脚本-.*\.py$/);
    const downloaded = readFileSync((await download.path())!, 'utf8');
    expect(copied.replace(/\r\n/g, '\n')).toBe(downloaded);

    const [provenanceDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: '处理留痕（JSON）' }).click(),
    ]);
    expect(provenanceDownload.suggestedFilename()).toMatch(/^处理留痕-.*\.json$/);
  });

  test('修改参数后按新参数执行，留痕与撤销都用这份修改', async ({ page }) => {
    await mockMergeIssueStream(page);
    await importThenOpenAnalysis(page);

    await page.getByPlaceholder(/这份数据，有什么问题/).fill('这份数据有什么问题');
    await page.getByRole('button', { name: '开始分析' }).click();
    await expect(page.getByText('还有 1 条未确认')).toBeVisible();

    // 打开参数编辑器，把原来只有「硕士/研究生」的分组改成两组
    await page.getByRole('button', { name: '修改' }).click();
    await page.getByLabel(/类别分组/).fill('硕士 研究生\n本科 本科在读');
    await page.getByRole('button', { name: '确认修改' }).click();

    await expect(page.getByText(/修改后执行/)).toBeVisible();
    await expect(review(page).locator('code')).toContainText('本科在读');

    // 执行前预览：用户点执行之前就应当看到会改多少、删多少，而不是执行后才被告知
    await expect(page.getByTestId('cleaning-preview')).toContainText('改动 2 个单元格');
    await expect(page.getByTestId('cleaning-preview')).toContainText('删除 0 行');
    await page.getByText('查看最多 3 格的修改示例').click();
    await expect(page.getByText(/本科在读.*→.*本科/)).toBeVisible();

    await page.getByRole('button', { name: /执行清洗/ }).click();
    await expect(page.getByTestId('cleaning-outcome')).toContainText('已应用 1 条动作');
    await expect(page.getByRole('heading', { name: '清洗已执行，可以去看报告了。' })).toBeVisible();
    // 原建议只归并「研究生→硕士」1 格；改后的第二组又归并「本科在读→本科」1 格
    await expect(page.getByTestId('cleaning-outcome')).toContainText('改动 2 个单元格');

    // 审计：处理留痕里必须是**改后的参数**。原建议不含「本科在读」，包含它才说明
    // 执行、留痕、撤销走的是同一份修改后的动作
    await page.getByRole('link', { name: '报告与导出' }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: '处理留痕（JSON）' }).click(),
    ]);
    const content = readFileSync((await download.path())!, 'utf8');
    expect(content).toContain('本科在读');
    expect(content).toContain('硕士');
    // 留痕不只有动作：人工决定也必须进文件，否则界面「动作、人工决定与数据指纹」
    // 这句说明就是假的。这次用例是「修改参数后执行」，应能读到 modified 记录。
    expect(content).toContain('"decisions"');
    expect(content).toContain('"decision": "modified"');
    expect(content).toContain('"title": "待核对：学历列有同义写法"');

    // 撤销：走的是 provenance 的版本栈，改过的参数也应能被回滚
    const undo = page.getByRole('button', { name: '撤销上一步' });
    await undo.click();
    await expect(undo).toBeDisabled();
  });

  test('执行清洗后进入新数据版本并锁定建议；撤销后回到原始数据并重新检查', async ({ page }) => {
    await mockMergeIssueStream(page);
    await importThenOpenAnalysis(page);

    await page.getByPlaceholder(/这份数据，有什么问题/).fill('这份数据有什么问题');
    await page.getByRole('button', { name: '开始分析' }).click();
    await expect(page.getByText('还有 1 条未确认')).toBeVisible();
    await page.getByRole('button', { name: '修改' }).click();
    await page.getByLabel(/类别分组/).fill('硕士 研究生\n本科 本科在读');
    await page.getByRole('button', { name: '确认修改' }).click();
    await page.getByRole('button', { name: /执行清洗/ }).click();
    await expect(page.getByTestId('cleaning-outcome')).toContainText('已应用 1 条动作');

    // 执行就是一次数据变更：版本推进、上下文标明是清洗后数据、建议锁定
    await expect(page.getByTestId('data-context')).toContainText('数据版本 v2');
    await expect(page.getByTestId('data-context')).toContainText('清洗后数据');
    await expect(page.getByText('已执行 · v2')).toBeVisible();
    await expect(page.getByRole('button', { name: /执行清洗/ })).toBeDisabled();

    // 检查页按新版本重算 —— 旧结论不能继续以当前结果的样子出现
    await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();
    await expect(page).toHaveURL(/\/check$/);
    await expect(page.getByRole('heading', { name: '清洗后数据' })).toBeVisible();
    await expect(page.getByTestId('data-context')).toContainText('数据版本 v2');
    await expect(page.getByTestId('data-context').getByText('检查完成')).toBeVisible({
      timeout: 15_000,
    });

    // 撤销后数据回到原始版本，检查也要跟着重跑，而不是停在撤销前的结论上
    await page.getByTestId('sidebar').getByRole('link', { name: '报告与导出' }).click();
    await page.getByRole('button', { name: '撤销上一步' }).click();
    await expect(page.getByText(/已撤销到 v3/)).toBeVisible();
    await expect(page.getByRole('button', { name: '撤销上一步' })).toBeDisabled();

    await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();
    await expect(page.getByRole('heading', { name: '原始数据' })).toBeVisible();
    await expect(page.getByTestId('data-context')).toContainText('数据版本 v3');
    await expect(page.getByTestId('data-context').getByText('检查完成')).toBeVisible({
      timeout: 15_000,
    });
  });

  test('清洗后再次分析，摘要用的是工作数据而不是最初导入的数据', async ({ page }) => {
    // 回归：AI 摘要/工具曾一直读 parseResult.dataset，清洗后仍分析旧数据，
    // 却把建议按当前 dataVersion 记录 —— 版本保护因此形同虚设。
    let call = 0;
    let secondRequestBody = '';

    await page.route('**/api/agent', async (route) => {
      call += 1;
      if (call === 1) {
        await route.fulfill({
          status: 200,
          headers: SSE_HEADERS,
          body: uiMessageStream([
            { type: 'start', messageId: 'msg-clean' },
            { type: 'start-step' },
            ...submitStep('submit-remove', {
              checkId: 'duplicates',
              severity: 'medium',
              title: '数据里有完全重复的记录',
              description: '学号 002 出现了两次。',
              columns: [],
              suggestion: {
                action: 'remove_duplicates',
                params: { columns: [] },
                rationale: '完全重复的记录应删掉后一条',
                columns: [],
              },
              confidence: 0.9,
            }),
            { type: 'finish-step' },
            { type: 'finish' },
          ]),
        });
        return;
      }
      if (call === 2) {
        await route.fulfill({
          status: 200,
          headers: SSE_HEADERS,
          body: uiMessageStream([
            { type: 'start', messageId: 'msg-clean' },
            { type: 'start-step' },
            ...textStep('text-clean', '建议已整理。'),
            { type: 'finish-step' },
            { type: 'finish' },
          ]),
        });
        return;
      }

      // 第三次请求就是清洗后的第二次分析：把请求体留下来检查摘要。
      // 这一轮先提交一条新建议；工具结果会自动续跑出第四次请求，再由第四次返回收尾文本。
      if (call === 3) {
        const payload = route.request().postDataJSON() as {
          messages?: { role: string; content?: unknown }[];
        };
        const lastUserMessage = [...(payload.messages ?? [])]
          .reverse()
          .find((m) => m.role === 'user');
        secondRequestBody = JSON.stringify(lastUserMessage ?? payload);
        await route.fulfill({
          status: 200,
          headers: SSE_HEADERS,
          body: uiMessageStream([
            { type: 'start', messageId: 'msg-second' },
            { type: 'start-step' },
            ...submitStep('submit-second', {
              checkId: 'outliers',
              severity: 'high',
              title: '第二轮发现年龄取值越界',
              description: '年龄列仍有 999。',
              columns: ['年龄'],
              suggestion: {
                action: 'review_range_violations',
                params: {},
                rationale: '需要人工核对这条记录',
                columns: ['年龄'],
              },
              confidence: 0.8,
            }),
            { type: 'finish-step' },
            { type: 'finish' },
          ]),
        });
        return;
      }

      // 第四次请求：第二轮收尾
      await route.fulfill({
        status: 200,
        headers: SSE_HEADERS,
        body: uiMessageStream([
          { type: 'start', messageId: 'msg-second' },
          { type: 'start-step' },
          ...textStep('text-second', '第二次分析完成，使用的是清洗后的数据。'),
          { type: 'finish-step' },
          { type: 'finish' },
        ]),
      });
    });

    await importThenOpenAnalysis(page);
    await page.getByPlaceholder(/这份数据，有什么问题/).fill('先做一次清洗');
    await page.getByRole('button', { name: '开始分析' }).click();
    await expect(page.getByText('还有 1 条未确认')).toBeVisible();
    await page.getByRole('button', { name: '接受' }).click();
    await page.getByRole('button', { name: /执行清洗/ }).click();
    await expect(page.getByTestId('cleaning-outcome')).toBeVisible();

    // 工作数据变成 6 行（删掉 1 条完全重复），并等画像重算完
    await expect(page.getByTestId('data-context')).toContainText('6 行 × 5 列');

    await page.getByPlaceholder(/这份数据，有什么问题/).fill('再分析一次');
    // 画像没重算完时提交按钮是禁用的；等它可用，确保摘要读的是新数据
    await expect(page.getByRole('button', { name: '开始分析' })).toBeEnabled();
    await page.getByRole('button', { name: '开始分析' }).click();
    await expect(page.getByText('第二次分析完成，使用的是清洗后的数据。')).toBeVisible();

    // 摘要里的规模必须是清洗后的 6 行；旧实现会发 7 行
    expect(secondRequestBody).toContain('规模：6 行 × 5 列');
    expect(secondRequestBody).not.toContain('规模：7 行 × 5 列');

    // 清洗后重开一轮：executedVersion 已被 beginRun 清空，新一轮结论不能被上一轮的
    // appliedSteps 压成「清洗已执行、可以去看报告了」。
    await expect(page.getByText('还有 1 条未确认')).toBeVisible();
    await expect(page.getByRole('heading', { name: '检查完成，发现 1 个问题。' })).toBeVisible();
    await expect(page.getByText('其中 1 条清洗建议待确认；逐条处理后再执行。')).toBeVisible();
    await expect(page.locator('[aria-label="分析步骤"] [aria-current="step"]')).toContainText('人工确认');
  });

  test('窄屏下执行入口固定在底部操作区，不随列表滚走', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await mockAgentStream(page);
    await importFixture(page);

    // 手机上侧栏换成顶部横条
    await page.getByTestId('mobile-nav').getByRole('link', { name: 'AI 分析' }).click();
    await expect(page).toHaveURL(/\/analysis$/);
    await page.getByPlaceholder(/这份数据，有什么问题/).fill('这份数据有什么问题');
    await page.getByRole('button', { name: '开始分析' }).click();
    await expect(page.getByText('还有 2 条未确认')).toBeVisible();

    const actions = page.getByTestId('cleaning-actions');
    await expect(actions).toBeVisible();
    // 固定在视口底部：列表再长，确认入口也不该滚出屏幕
    await expect(actions).toHaveCSS('position', 'fixed');
    await expect(actions.getByRole('button', { name: /执行清洗/ })).toBeVisible();
  });

  test('工具调用中断后再次发送，不会报 Tool results are missing', async ({ page }) => {
    // 回归：流在 tool-input-start 之后断掉，助手消息里留下一条没有结果的工具调用。
    // 老实现直接 sendMessage，AI SDK 会抛 MissingToolResultsError，用户看到
    // 「Tool results are missing for tool calls …」—— 模型一次都没被调用。
    let call = 0;
    await page.route('**/api/agent', async (route) => {
      call += 1;
      if (call === 1) {
        await route.fulfill({
          status: 200,
          headers: SSE_HEADERS,
          body: uiMessageStream([
            { type: 'start', messageId: 'msg-dangling' },
            { type: 'start-step' },
            { type: 'tool-input-start', toolCallId: 'call-dangling', toolName: 'run_checks' },
            { type: 'finish-step' },
            { type: 'finish' },
          ]),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: SSE_HEADERS,
        body: uiMessageStream([
          { type: 'start', messageId: 'msg-recovered' },
          { type: 'start-step' },
          ...textStep('text-recovered', '补齐中断记录后继续分析。'),
          { type: 'finish-step' },
          { type: 'finish' },
        ]),
      });
    });

    await importThenOpenAnalysis(page);
    await page.getByPlaceholder(/这份数据，有什么问题/).fill('第一次分析');
    await page.getByRole('button', { name: '开始分析' }).click();
    // 半条工具调用留在界面上，界面应先诚实提示「模型没能把这一步发完」
    await expect(page.getByText('模型没能把这一步发完')).toBeVisible();

    // 再发一条：发送前应把残留调用补成失败结果，而不是让请求在转换历史时炸掉
    await page.getByPlaceholder(/这份数据，有什么问题/).fill('继续分析');
    await page.getByRole('button', { name: '开始分析' }).click();
    await expect(page.getByText('补齐中断记录后继续分析。')).toBeVisible();
    await expect(page.getByText(/Tool results are missing/)).toHaveCount(0);
    // 修复后的工具卡片要说明发生了什么，而不是留一张永远转圈的卡
    await expect(page.getByText(/上一次分析在这里中断了/)).toBeVisible();
  });

  test('拒绝之后该条不再计入可执行动作', async ({ page }) => {
    await mockAgentStream(page);
    await importThenOpenAnalysis(page);
    await analyze(page);

    await page.getByRole('button', { name: '接受' }).first().click();
    await page.getByRole('button', { name: '拒绝' }).first().click();
    // 第一次点是展开理由输入框，第二次才是确认
    await page.getByRole('button', { name: '确认拒绝' }).click();

    // 口径必须说清「处理了几条」与「几条会执行」。原先只显示「已确认 1 条」，
    // 会把拒绝掉的那条从用户视野里抹掉 —— 他明明处理了 2 条
    await expect(page.getByText('已处理 2 条，其中 1 条将执行')).toBeVisible();
  });

  test('检查页能按复核状态筛选，只关联有本地引用的具体问题', async ({ page }) => {
    await mockReviewStatusStream(page);
    await importThenOpenAnalysis(page);
    await page.getByPlaceholder(/这份数据，有什么问题/).fill('这份数据有什么问题');
    await page.getByRole('button', { name: '开始分析' }).click();
    await page.getByRole('button', { name: '按此计划执行' }).click();
    await expect(page.getByText('还有 3 条未确认')).toBeVisible();

    const cards = review(page).getByRole('listitem');
    await cards.nth(0).getByRole('button', { name: '接受' }).click();
    await cards.nth(1).getByRole('button', { name: '拒绝' }).click();
    await cards.nth(1).getByRole('button', { name: '确认拒绝' }).click();
    // 还有一条没处理，所以头部说的是「还有 1 条未确认」而不是「已处理 N 条」
    await expect(page.getByText('还有 1 条未确认')).toBeVisible();

    await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();
    await expect(page).toHaveURL(/\/check$/);

    const issueCard = (title: string) =>
      page.getByTestId('issue-card').filter({ hasText: title });

    // 每条规则问题拿到属于自己的状态徽章，而不是整表一个状态
    await expect(
      issueCard('发现 2 条完全重复的记录').getByTestId('issue-review-badge'),
    ).toHaveText('已接受');
    await expect(
      issueCard('「年龄」列中取值类型不一致').getByTestId('issue-review-badge'),
    ).toHaveText('已拒绝');
    await expect(
      issueCard('「学历」列存在同类别的多种写法').getByTestId('issue-review-badge'),
    ).toHaveCount(0);

    // 状态是怎么关联来的必须写出来，不能让用户以为是人工逐条标注的
    await expect(page.getByText(/引用了同一条本地检查结果/)).toBeVisible();

    await page.getByRole('button', { name: /已接受 1/ }).click();
    await expect(page.getByText(/显示 1 \/ 3 条/)).toBeVisible();
    await expect(issueCard('发现 2 条完全重复的记录')).toBeVisible();
    // 同字段但检查项不同的问题不能被「已接受」筛出来
    await expect(page.getByText('「年龄」列中取值类型不一致')).toHaveCount(0);

    await page.getByRole('button', { name: /已拒绝 1/ }).click();
    await expect(page.getByText(/显示 1 \/ 3 条/)).toBeVisible();
    await expect(issueCard('「年龄」列中取值类型不一致')).toBeVisible();
    await expect(page.getByText('发现 2 条完全重复的记录')).toHaveCount(0);

    // 再点一次取消筛选，回到全部
    await page.getByRole('button', { name: /已拒绝 1/ }).click();
    await expect(page.getByText(/显示 3 \/ 3 条/)).toBeVisible();
  });

  test('只记录人工确认时显示无数据改动，不给无引用问题标执行结果', async ({ page }) => {
    await mockReviewStatusStream(page);
    await importThenOpenAnalysis(page);
    await page.getByPlaceholder(/这份数据，有什么问题/).fill('这份数据有什么问题');
    await page.getByRole('button', { name: '开始分析' }).click();
    await page.getByRole('button', { name: '按此计划执行' }).click();
    await expect(page.getByText('还有 3 条未确认')).toBeVisible();

    const cards = review(page).getByRole('listitem');
    await cards.nth(0).getByRole('button', { name: '接受' }).click();
    await cards.nth(1).getByRole('button', { name: '拒绝' }).click();
    await cards.nth(1).getByRole('button', { name: '确认拒绝' }).click();
    await cards.nth(2).getByRole('button', { name: '接受' }).click();
    await expect(page.getByText('已处理 3 条，其中 2 条将执行')).toBeVisible();

    await page.getByRole('button', { name: /执行清洗/ }).click();
    await expect(page.getByTestId('cleaning-outcome')).toContainText('已应用 2 条动作');
    // 两条都是只记录人工判断、改动 0 格：不能把标题和上下文写成「清洗已执行 / 清洗后数据」。
    await expect(page.getByRole('heading', { name: '处理动作已记录，可以去看报告了。' })).toBeVisible();

    await page.getByTestId('sidebar').getByRole('link', { name: '质量检查' }).click();
    await expect(page).toHaveURL(/\/check$/);
    await expect(page.getByRole('heading', { name: '原始数据（已记录决定）' })).toBeVisible();
    await expect(page.getByTestId('data-context')).toContainText('原始数据 · 已记录决定');
    await expect(page.getByTestId('data-context')).not.toContainText('清洗后数据');

    const issueCard = (title: string) =>
      page.getByTestId('issue-card').filter({ hasText: title });
    await expect(
      issueCard('发现 2 条完全重复的记录').getByTestId('issue-review-badge'),
    ).toHaveText('无数据改动');
    await expect(
      issueCard('「年龄」列中取值类型不一致').getByTestId('issue-review-badge'),
    ).toHaveText('已拒绝');

    await page.getByRole('button', { name: /无数据改动 1/ }).click();
    await expect(page.getByText(/显示 1 \/ 3 条/)).toBeVisible();
    await expect(issueCard('「学历」列存在同类别的多种写法')).toHaveCount(0);
  });

  test('开始新一轮会清掉上一轮的结论', async ({ page }) => {
    await mockAgentStream(page);
    await importThenOpenAnalysis(page);
    await analyze(page);
    await page.getByRole('button', { name: '接受' }).first().click();
    await expect(page.getByText('还有 1 条未确认')).toBeVisible();

    // 再问一次：上一轮那两条不该还留在列表里，否则用户会执行到
    // 自己以为早就换掉的那批建议
    await page.getByPlaceholder(/这份数据，有什么问题/).fill('再看一遍');
    await page.getByRole('button', { name: '开始分析' }).click();

    await expect(page.getByText('还有 2 条未确认')).toBeVisible();
    // 上一轮那条「将执行」的说法不该还在
    await expect(page.getByText(/将执行/)).toHaveCount(0);
  });

  test('无控制台错误', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await mockAgentStream(page);
    await importThenOpenAnalysis(page);
    await analyze(page);

    expect(consoleErrors).toEqual([]);
  });
});
