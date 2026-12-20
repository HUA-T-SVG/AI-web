# 白瓷研究台前端改版 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把现有深青后台风格升级成「暖瓷白 + 墨黑 + 一点橙」的 AI 研究工作台，先落地 AI 分析页（A）与新增的工作台首页（B），功能与数据边界不变。

**Architecture:** 先改全站 design token 与基础组件，再重构 `AgentPanel` 的页面骨架（空态 hero、细进度条、对话 + 右栏、审阅区），最后新增 `/` 工作台页并接入现有 dataset/review/provenance store。工作台首页的文案和下一步由纯函数根据现有 store 推导，新增独立单测；AI 页保留所有既有 testid、按钮名、工具循环与审阅逻辑。

**Tech Stack:** Next.js App Router、React、Tailwind CSS v4（tokens 在 `src/app/globals.css`）、zustand、E2E Playwright。

**Spec:** 设计稿在 `.tmp/design-preview/ai-research/index.html` 与 `.tmp/design-preview/workbench/index.html`（本地预览，不入库）；范围以本轮确认的 A + B 落地建议为准。

## Global Constraints

- 不改原始数据不出本机、工具输出白名单、既有 AI 工具链与人工确认流程。
- 保留现有 E2E 依赖的 testid、按钮/链接可访问名称与输入 label；确实需要改的测试锚点要同步更新并在 PR 写明。
- 橙色只绑定 AI 与 AI 图表；确定性操作用墨黑；青瓷保留给本机/数据/完成语义。
- 新增文案不写营销黑话，不承诺未实现能力（例如「不训练模型」不要写）。
- 移动端触控目标 ≥44px，保留 `prefers-reduced-motion`。
- 测试数字变化后同步 README、技术文档、作品介绍、交接文档、`check-doc` 事实与 Word/PDF。
- 不提交 `.tmp/` 与 `国赛建议/`。

## Review Focus

- 首页在有数据/无数据/示例加载失败/刷新恢复四种情况下都不能误报数据来源或把旧结论当当前结论。
- 首页「继续处理」的主按钮必须与真实 store 状态一致：待确认结论、已执行动作、仅检查完成，不能只按视觉稿写死数字。
- AI 页进入计划、追问、流式、工具失败、审阅、停止等既有状态时，新布局不能遮住错误提示或操作按钮。
- 移动端和 768–1279px 折叠导航下，新首页与 AI 页不能横向溢出，导航按钮仍可点到。
- 根路径改为工作台后，原有 `/import` 入口、示例加载、刷新恢复和真实模型路径仍通。

---

### Task 1: Design tokens、基础组件与外壳

**Files:**
- Modify: `src/app/globals.css`
- Modify: `src/ui/components/base/Button.tsx`, `Card.tsx`, `PageHeader.tsx`, `Stat.tsx`, `Badge.tsx`, `Notice.tsx`
- Modify: `src/ui/components/AppSidebar.tsx`, `SidebarFrame.tsx`, `MobileNav.tsx`, `DataContextBar.tsx`
- Modify: `src/ui/lib/navigation.ts`
- Test: `src/ui/lib/navigation.test.ts`（如新增工具函数则补）、现有 E2E 导航/响应式用例

**Interfaces:**
- 新增 CSS 语义 token：`--color-canvas`、`--color-surface`、`--color-ink`、`--color-ink-muted`、`--color-line`、`--color-ai-50/100/200/500/600/700`、`--color-brand-*`（青瓷系）。
- `buttonStyles` variants 增加 `ai`；`primary` 改为墨黑；`secondary` 保持白底细边；`ghost` 用暖灰 hover。
- `NAV_GROUPS` 增加「总览 → 工作台 `/`」；`NEXT_ROUTE_AFTER['/'] = '/import'`。
- `DataContextBar` 在 `/` 与 `/import` 返回 null；工作页顶部显示「工作台 / 页名」+ 数据胶囊；保留 `data-testid="data-context"` 与既有文本。

**Steps:**
- [ ] 改 `globals.css` token：暖瓷白画布、墨黑正文、暖灰边线、青瓷 brand、AI 橙、字体栈加入 MiSans、`.page-shell` 放宽到 1360px 并调整留白。
- [ ] 改 `Button` / `Card` / `PageHeader` / `Stat` / `Badge` / `Notice` 的圆角、阴影、字号与颜色映射，保持 44px 触控下限和 focus 样式。
- [ ] 改 `AppSidebar` 为悬浮白色 dock（218px、26px 圆角、黑胶囊 active + 橙点、底部隐私卡）；更新 `SidebarFrame` 收起按钮以适配外新布局；`MobileNav` 改成同色系顶部导航。
- [ ] 改 `DataContextBar` 为工作页顶栏：左侧面包屑，右侧文件、行列、版本、状态徽章；保留所有现有文字。
- [ ] 更新导航 E2E：`allItems.length` 自动包含工作台；确认 768–1279 折叠与键盘路径仍通过。
- [ ] 运行 `pnpm typecheck` 与相关 E2E（`upload.spec.ts`、`responsive.spec.ts`、`persistence.spec.ts`）。

### Task 2: AI 分析页（A 方案）

**Files:**
- Modify: `src/app/analysis/page.tsx`
- Modify: `src/ui/components/AgentPanel.tsx`
- Modify: `src/ui/components/RecommendedChartCard.tsx`、`CheckPlanPanel.tsx`、`ClarificationPanel.tsx`（只改外观，不改状态逻辑）
- Modify: `tests/e2e/analysis.spec.ts`、`clarification.spec.ts`、`plan-and-rules.spec.ts`（仅改结构性锚点或标签）
- Test: `tests/e2e/analysis.spec.ts`、`plan-and-rules.spec.ts`、`clarification.spec.ts`、`error-recovery.spec.ts`、`batch-policy.spec.ts`

**Interfaces:**
- `AgentPanel` 输出保留：`check-plan-panel`、`issue-review`、`tool-error-recoverable`、`llm-error`、`plan-ready-hint`、`clarification-panel`、`agent-input`、`开始分析`、`按此计划执行` 等锚点。
- 空态条件：`messages.length === 0 && reviewCount === 0 && !error && !stopped`；显示 hero、输入框、四张建议 chips、摘要 disclosure、流程提示。
- 活动态：动态标题 + 细进度条 + `min-[1400px]:grid-cols-[minmax(0,1fr)_300px]` 的对话/右栏布局；IssueReview 在网格下方通栏。
- 输入 placeholder 改为「这份数据，有什么问题？」，全局测试锚点改为 `/这份数据，有什么问题/`；保留 `id="agent-input"` 与「开始分析」按钮名。
- 右侧「本次分析」显示真实 reviewCount / dataVersion / 当前阶段，并提供当前下一步按钮（确认计划 / 审阅结论 / 查看报告）。

**Steps:**
- [ ] 抽出轻量 `AnalysisStepper` 与 `AnalysisRail`（可放 `AgentPanel.tsx` 或新文件），用 `PHASES`、`phaseIndex`、`reviewCount`、`dataVersion` 渲染；不新增 store。
- [ ] 重构 `AgentPanel` return：空态 hero（大标题、输入卡片、AI 橙按钮、快捷 chips、摘要、流程行）；活动态标题、细进度条、两栏布局、通栏 `IssueReview`。
- [ ] 保留 `CheckPlanPanel`、`ClarificationPanel`、错误/停止/卡住提示、审阅入口、`analysis-profile-pending` 在正确状态可见；样式改为白底大圆角卡片。
- [ ] 重排消息视觉：用户消息墨黑气泡，AI 消息带「分析助手」标记和无边框内容；工具完成行改成轻量时间线；保留所有 tool testid。
- [ ] 更新 `RecommendedChartCard` 为新卡片样式（当前已实现图表数据留在本地；只改视觉）。
- [ ] 改 `analysis/page.tsx`：ready 状态不再渲染旧 PageHeader；无数据仍给引导；保留 stale-conclusions Notice。
- [ ] 同步 placeholder 测试锚点；跑 analysis / plan / clarification / error / batch / semantic E2E。

### Task 3: 工作台首页（B 方案）

**Files:**
- Create: `src/ui/lib/workbench.ts`、`src/ui/lib/workbench.test.ts`
- Create: `src/ui/components/WorkbenchHome.tsx`、`src/ui/components/WorkbenchHome.module.css`（或 `src/app/workbench.css`；二选一，最终保持一个）
- Modify: `src/app/page.tsx`（不再 redirect，渲染工作台）
- Modify: `src/ui/components/AppShell.tsx`（如需要为首页包布局）
- Test: `tests/e2e/workbench.spec.ts`（新建）、`tests/e2e/upload.spec.ts`（根路径用例）
- Docs: README、技术文档、作品介绍、交接文档、Word/PDF

**Interfaces:**
- `deriveWorkbenchView({ hasData, fileName, rows, columns, dataVersion, checksStatus, pendingConclusions, appliedSteps })` 返回：`mode: 'home' | 'continue'`、标题/副文案、主次动作、统计、待确认列表（顶部最多 2 条）。
- 首页在主视图有数据时显示 continue：主按钮按状态映射到 `/analysis`、`/check` 或 `/export`；副按钮按状态映射；无数据时显示 landing：
  - 主 CTA「导入数据」→ `/import`，次 CTA「体验示例数据」加载 `survey` 示例后进 `/check`。
  - 三张场景卡复用 `SCENARIOS`，每张按钮加载对应示例后进 `/check`。
- 首页用现有 `loadSample`，失败时显示可读 Notice，不伪造成功。
- 低风险尺寸：新增根路由后，原有 `/import` 页面内导入示例的路径保持不变；首页的示例入口是额外快捷方式。

**Steps:**
- [ ] 写 `workbench.test.ts` 覆盖无数据、有待确认结论、仅检查完成、已执行动作四个分支和动作映射。
- [ ] 实现 `workbench.ts` 纯函数与单测。
- [ ] 实现 `WorkbenchHome.tsx` + 样式：顶部数据胶囊/隐私 pill、hero、报告预览卡、场景卡、墨黑信任带；有数据时切换 continue 卡与真实统计/待确认列表；加载示例的 pending/error 状态。
- [ ] 改 `src/app/page.tsx` 渲染工作台；`AppShell` 在首页时不显示重复的数据上下文条（DataContextBar 已按 path 隐藏）。
- [ ] 更新根路径 E2E；新增首页 E2E：无数据主 CTA、场景示例加载并跳转、导入后回首页显示继续状态。
- [ ] 检查首页在 390px 与 1280px 不溢出；按钮高度与可访问名称。

### Task 4: 全量验证、文档与交付

**Files:**
- Modify: README、`docs/技术文档.md`、`docs/作品介绍文档.md`、`docs/国赛开发交接-2026-12-15.md`、`scripts/check-doc-facts.mjs`、Word/PDF
- Test: 全量 `pnpm test`、`pnpm test:e2e`、`pnpm typecheck`、`pnpm build`、`pnpm check:doc`

**Steps:**
- [ ] 全量跑门禁；修复回归，确认测试数量并更新所有文档数字与事实表。
- [ ] 重建技术文档（≤30 页）与作品介绍（≤10 页），更新图片/截图如需要。
- [ ] 写交接记录：A/B 方案边界、首页状态推导、未做的其它页重排。
- [ ] 提交、推送、创建 PR、等三个 required checks、rebase merge、确认线上 200。
