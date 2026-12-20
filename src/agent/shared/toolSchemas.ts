import { z } from 'zod';
import { checkPlanSchema, clarificationSchema, issueSchema } from './schemas';

const recommendedChartTitle = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .describe('图表标题，给用户看，例如「学历分布」「缺失率最高的字段」');
const recommendedChartReason = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe('为什么推荐这张图；只写推荐理由，不要编造图表中的具体数值');
const recommendedChartColumn = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe('列名，必须与数据里的列名完全一致');

/**
 * 工具输入契约。
 *
 * 放在 agent/ 而不是 ui/：这是服务端（告诉模型该传什么）与浏览器
 * （照它校验后再执行）之间的契约，归 agent 所有，ui 只是实现方。
 * 反过来放，Node 侧的模块就要去 import 界面目录，层次就乱了。
 *
 * 描述文字会随 schema 一起交给模型，直接影响它填对参数的概率 ——
 * 所以 each 字段都写上「该填什么」，不要省。
 */
export const TOOL_INPUT_SCHEMAS = {
  run_checks: z.object({
    checkIds: z
      .array(z.string())
      .describe('要运行的检查项标识，取值必须是可用检查项之一，可传多个'),
    columns: z.array(z.string()).optional().describe('限定只在这几列上运行；不传表示跑全表'),
  }),
  describe_column: z.object({
    column: z.string().min(1).describe('列名，必须与数据里的列名完全一致'),
  }),
  /**
   * 提交一条问题。
   *
   * 刻意是「一条」而不是「一份报告」：整份报告塞进一次调用时，工具输入会
   * 流不完、永远停在 input-streaming，用户一条结论都拿不到（真模型实测过）。
   * 一次一条，载荷小，而且审阅列表能边查边填。
   */
  submit_issue: issueSchema,
  /**
   * 提交检查计划。
   *
   * spec §5.2 阶段 2 的明文要求：用户要能看到 AI「打算做什么」，并能在执行前干预。
   * 与 `submit_issue` 同一个载荷理由：一次最多 8 条、每条理由 120 字，
   * 够用且不会流不完。
   */
  plan_checks: checkPlanSchema,
  /**
   * 检索领域规则库。
   *
   * 为什么需要它：学科口径与编码标准既无法通过微调获得，也不适合硬编码进 Prompt
   * （设计文档 §5.4 的「预答」）。检索结果里含规则正文与来源，供模型在给出
   * 判断时引用依据。
   */
  query_rules: z.object({
    query: z
      .string()
      .min(1)
      .max(200)
      .describe('检索意图，通常由列名与该列的取值分布拼成，例如「学历 硕士 研究生 本科」'),
    columns: z
      .array(z.string())
      .optional()
      .describe(
        '当前相关的列名。它既用于给规则加权，也用于核对规则声明的适用字段；' +
          '不传时无法确认字段，只返回通用参考。按字段查规则时请传',
      ),
    code: z.string().trim().min(1).max(80).optional()
      .describe('只有用户明确提到某一码且需要判断它的含义时才填；同时只传一个明确的 columns 字段。浏览器只返回语义状态，不回传本地定义。'),
    subject: z
      .string()
      .min(1)
      .optional()
      .describe(
        '当前数据的学科，可选。取值必须是规则库里真实存在的学科名 —— ' +
          '传了该学科的条目会排得更前，传错会被拦下并告知可用的有哪些。' +
          '不确定就不要传：不传时全部学科的规则都可被召回，只是不做加权',
      ),
  }),
  /**
   * 向用户追问。
   *
   * 与其他工具的区别：不执行计算、不产生业务结果，只把一次工具调用变成
   * 界面的暂停点。所以它必须单独占一步，客户端也刻意不回填结果。
   */
  ask_clarification: clarificationSchema,
  /**
   * 推荐一张适合展示的图表。
   *
   * 模型只选「图表种类 + 字段」，不生成 ECharts 配置、也不传图表数据。
   * 浏览器按本轮数据快照计算，数据不出本机；白名单种类让模型只能选择
   * 产品真正支持的图，而不是自由拼装一个可能误导用户的配置。
   */
  recommend_chart: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('missing-rate').describe('缺失率最高的字段排行，无需指定列'),
      title: recommendedChartTitle,
      reason: recommendedChartReason,
    }),
    z.strictObject({
      kind: z.literal('category-distribution').describe('一个分类列/布尔列的取值分布'),
      column: recommendedChartColumn,
      title: recommendedChartTitle,
      reason: recommendedChartReason,
    }),
    z.strictObject({
      kind: z.literal('numeric-distribution').describe('一个数值列的取值分布'),
      column: recommendedChartColumn,
      title: recommendedChartTitle,
      reason: recommendedChartReason,
    }),
  ]),
} as const;

export type ToolName = keyof typeof TOOL_INPUT_SCHEMAS;
