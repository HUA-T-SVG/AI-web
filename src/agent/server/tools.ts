import { listChecks } from '@/core';
import { TOOL_INPUT_SCHEMAS } from '../shared/toolSchemas';
import { liveIssueSchema } from '../shared/schemas';

/**
 * 交给大模型的工具定义。
 *
 * 这里刻意不写 execute —— 没有 execute 的工具，AI SDK 不会在服务端执行，
 * 而是终止本轮循环、把工具调用交给客户端。客户端执行完用 addToolOutput
 * 回填，再由 sendAutomaticallyWhen 续跑下一轮。
 *
 * 这条路径是「原始数据不出浏览器」能成立的技术前提：工具一旦有 execute，
 * 数据就必须上传到 Node 侧才能执行。改动前请先看 tools.test.ts 里那条断言。
 *
 * 输入契约从 toolSchemas 取，与浏览器执行器共用同一个对象，
 * 避免「服务端说参数是 A、客户端按 B 解析」这类静默错位。
 */

/**
 * 可用检查项清单，从 core 动态生成。
 *
 * 不写死在这里：Plan 3 补齐单位一致性、类别归并、跨表键之后，
 * 工具描述与阶段 2 的提示会自动跟上，不需要改这个文件。
 */
const availableChecks = listChecks()
  .map((check) => `- ${check.id}（${check.title}）：${check.description}`)
  .join('\n');

export const agentTools = {
  plan_checks: {
    description:
      '开始检查之前，先提交你的检查计划：说明打算查哪些列、为什么。用户会看到这份计划，并可以取消其中几项。' +
      '计划要具体到列名与现象（例如「学历列出现『硕士』与『研究生』两种写法」），不要写「检查数据质量问题」这种空话。' +
      '计划提交后等待用户确认。收到确认后只执行勾选的检查和目标字段。',
    inputSchema: TOOL_INPUT_SCHEMAS.plan_checks,
  },
  run_checks: {
    description: `在用户浏览器内运行确定性数据质量检查，原始数据不会上传。一次可以传多个检查项。可用检查项：
${availableChecks}
类别同义写法（category-synonyms）会连同端侧语义层一起检查；结果里的 synonymCheck.status 为 degraded 表示语义层这次没有检查完，必须向用户说明，不能当作已经查过语义。`,
    inputSchema: TOOL_INPUT_SCHEMAS.run_checks,
  },
  describe_column: {
    description:
      '读取某一列的详细画像（类型、缺失率、取值分布、数值统计）。需要判断某个字段该怎么处理时用它。',
    inputSchema: TOOL_INPUT_SCHEMAS.describe_column,
  },
  submit_issue: {
    description:
      '提交一条检查结论，必须填 disposition。inform_only 仅展示；needs_clarification 需要核对，带问题时单独一步；propose_cleaning 带清洗建议及本轮证据，用户另行确认。每轮最多 8 条。',
    // 模型新输出必须带处置；浏览器的历史重放仍可解析旧版载荷。
    inputSchema: liveIssueSchema,
  },
  query_rules: {
    description:
      '按字段查询本批确认状态和知识库参考。本批已确认的口径优先；知识库命中不证明适用。' +
      '命中规则的适用字段与传入字段没有精确匹配时仍会返回，但会标「字段适用性：未确认适用」并列出它的适用字段 —— ' +
      '这类规则只能当线索，不能当字段级依据（没有 evidenceId）。' +
      '如果用户明确给出某一码，传入 code 和唯一的 columns 字段，浏览器会返回本批已确认的含义或 unknown。',
    inputSchema: TOOL_INPUT_SCHEMAS.query_rules,
  },
  ask_clarification: {
    description:
      '当摘要里没有、但会显著改变结论的领域信息缺失时向用户确认：缺失值编码、单位、量表/满分制、重复测量结构、反向题。' +
      '一次最多 3 题、每题 ≤120 字、选项 ≤6 个。**必须单独占一步**，调用后停下等用户回答（回答后系统自动继续）。' +
      '每轮最多问 1 次；用户跳过时按现有信息继续并调低 confidence。摘要里已有的信息不要重复问。',
    inputSchema: TOOL_INPUT_SCHEMAS.ask_clarification,
  },
  recommend_chart: {
    description:
      '当用户明确要求推荐图表或可视化时，推荐一张适合展示的图。只传图表种类、需要的列名、标题和推荐理由；' +
      '不要传具体数值、样例或 ECharts 配置 —— 浏览器会按本轮数据在本地绘制。' +
      '可选种类：missing-rate（缺失率排行，不需要 column）、category-distribution（分类/布尔列的取值分布，需要 column）、' +
      'numeric-distribution（数值列的分箱分布，需要 column）。每次调用一张，最多推荐 3 张；' +
      '正常质量分析仍先完成检查和问题提交，图表不能替代检查结论。没有明确要求时不要主动调用。',
    inputSchema: TOOL_INPUT_SCHEMAS.recommend_chart,
  },
} as const;
