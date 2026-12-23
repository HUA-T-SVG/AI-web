import type { ColumnProfile, Dataset, DatasetProfile } from '@/core';

/** 单条样例的字符上限。低频取值也可能是一整段备注，不截断等于把原文送出去。 */
const MAX_SAMPLE_LENGTH = 40;
/** 每列最多给出的样例数。样例是摘要里唯一受脱敏控制的原始内容，宁少勿多。 */
const MAX_SAMPLES = 5;
/** 取值分布最多保留的高频取值个数。宽表有几百个唯一值时，全发会把摘要撑爆。 */
const MAX_DISTRIBUTION_ENTRIES = 20;

export interface SummaryColumn {
  name: string;
  type: ColumnProfile['type'];
  missingRate: number;
  uniqueCount: number;
  /** 仅数值列 */
  numeric?: { min: number; max: number; mean: number; median: number };
  /**
   * 取值分布，仅分类与布尔列。
   *
   * 注意这里**保留原始写法**，不脱敏 —— 类别归并必须看得见
   * 「硕士 / 研究生 / 硕士研究生」的具体差异，抹掉这个功能就不成立。
   * 脱敏保护的是下面的 samples，不是这里。
   */
  distribution?: Record<string, number>;
  /**
   * 取值原文被隐私策略隐藏。
   *
   * 姓名、学号、联系方式这类字段即使被推断成「类别型」，也不能把原文发给模型 ——
   * 2 个不同取值的「姓名」列，分布里就是两个真名。这类列只发取值个数，
   * 模型仍然知道它是类别列，但不能据此做同义归并（也不应该做）。
   */
  distributionMasked?: boolean;
  /** 个人标识列：数值聚合也一并隐藏（手机号/学号的极值同样能反推信息） */
  numericMasked?: boolean;
  /** 低频样例，默认脱敏成字符形状 */
  samples: string[];
}

/** 列名里出现这些词，按个人标识处理：取值原文一律不发。 */
const PERSONAL_NAME_HINTS = [
  '姓名', '名字', '联系人', '被试', '受访者', '患者', '家长', '考生',
  '身份证', '证件号', '护照', '学号', '工号', '手机', '电话', '联系方式',
  '邮箱', '住址', '地址', '微信', '账号', '卡号', '受试者', '准考证', '考号',
  '出生', '生日', '钉钉', '户籍', '医保', '社保', '银行卡', 'QQ',
];

/** 归一化后的整列名匹配：这类词单独出现就是标识，出现在复合词里未必（如「课程编号」）。 */
const PERSONAL_NAME_EXACT = new Set(['id', '编号', '序号']);

/** 英文列名：归一化后整名匹配，或以这些词结尾（student_name / user_phone 都能覆盖）。 */
const PERSONAL_NAME_EN_EXACT = new Set([
  'name', 'fullname', 'realname', 'username', 'studentname', 'studentid',
  'userid', 'participantid', 'respondentid', 'phone', 'mobile', 'email',
  'address', 'contact', 'idcard', 'openid', 'wechat', 'wechatid', 'unionid',
  'qqid', 'patientid', 'employeeid', 'subjectid', 'accountid', 'birthdate',
  'birthday', 'dateofbirth', 'dob',
]);
const PERSONAL_NAME_EN_SUFFIX = ['name', 'phone', 'mobile', 'email', 'address', 'idcard'];
/** 语义角色 + 标识后缀（student_no、patient_id 等）。 */
const PERSONAL_NAME_ROLE_ID = /(student|teacher|employee|staff|patient|subject|user|member|customer|participant|respondent)[\s_-]*(id|no|number|name|phone|mobile|email|account)/i;
/** 独立英文标识词，避免把 valid / grid 这类普通单词误判。 */
const PERSONAL_NAME_EN_TOKEN = /(^|[\s_\-()（）])(id|name|phone|mobile|email|address|contact|account|openid|wechat|qq|birth|birthday|dob|patient|employee|staff)(?=$|[\s_\-()（）])/i;
/** 中文“人 + 编号/账号”的复合列名，如“学生编号”“受试者账号”。 */
const PERSONAL_NAME_CN_ROLE_ID = /(学生|教师|员工|职工|患者|被试|受试者|考生|用户|会员|客户|人员|家属|联系人).*(编号|号码|证件|账号|id)/i;

/**
 * 这一列看起来是不是个人标识。
 *
 * 只做**列名**判断，不猜内容：内容层面「姓名」与「学历」都是短中文类别，
 * 靠分布分不开；按列名宁严勿松，误判的代价是模型看不到几个取值原文，
 * 漏判的代价是真名出现在请求里。
 */
export function isPersonalIdentifierColumn(name: string): boolean {
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  const compact = lower.replace(/[\s_\-()（）]/g, '');
  if (PERSONAL_NAME_EXACT.has(compact) || PERSONAL_NAME_EN_EXACT.has(compact)) return true;
  if (PERSONAL_NAME_HINTS.some((hint) => lower.includes(hint.toLowerCase()))) return true;
  if (PERSONAL_NAME_CN_ROLE_ID.test(trimmed) || PERSONAL_NAME_ROLE_ID.test(trimmed) ||
    PERSONAL_NAME_EN_TOKEN.test(trimmed)) return true;
  return PERSONAL_NAME_EN_SUFFIX.some(
    (suffix) => compact.length > suffix.length && compact.endsWith(suffix),
  );
}

/**
 * 文件名同样可能带个人信息（「张三-问卷.xlsx」）。
 *
 * 模型不需要知道真实文件名，只需要知道格式；保留扩展名足够判断解析方式。
 */
export function maskFileName(name: string): string {
  const extension = /\.[A-Za-z0-9]{1,8}$/.exec(name.trim())?.[0] ?? '';
  return `（文件名已隐藏）${extension}`;
}

export interface DataSummary {
  fileName: string;
  rowCount: number;
  columnCount: number;
  duplicateColumnNames: string[];
  columns: SummaryColumn[];
}

/**
 * 把取值脱敏成「形状」而不是内容。
 *
 * 默认开启的原因：备注、姓名这类自由文本列里最可能藏着可识别的个人信息，
 * 而这类列恰恰是靠 samples 被送出去的。脱敏后仍能看出「这里有一类 4 个
 * 中文字符的低频取值」，足够支撑「疑似写法不统一」的判断，但拿不到原文。
 */
export function maskSample(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') return '空白';
  if (/^[\u4e00-\u9fa5]+$/.test(trimmed)) return `${trimmed.length} 个中文字符`;
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return '日期型取值';
  return `字符数 ${trimmed.length}`;
}

/**
 * 按出现次数升序取样例。
 *
 * 低频才是「脏写法」的信号：一个只出现 1 次的「本科在读」值得看，
 * 出现 400 次的上千个「本科」没有任何诊断价值，白白扩大外传面。
 */
function pickSamples(column: ColumnProfile, dataset: Dataset, mask: boolean): string[] {
  const index = dataset.columns.findIndex((item) => item.name === column.name);
  if (index < 0) return [];

  const counts = new Map<string, number>();
  for (const raw of dataset.columns[index]?.values ?? []) {
    if (raw === null || raw === undefined) continue;
    const text = String(raw).trim();
    if (text === '') continue;
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => a[1] - b[1])
    .slice(0, MAX_SAMPLES)
    .map(([text]) => {
      if (mask) return maskSample(text);
      // 截断时留出省略号的位置，让样例长度硬上限成立（40 就是 40，不是 41）
      return text.length > MAX_SAMPLE_LENGTH
        ? `${text.slice(0, MAX_SAMPLE_LENGTH - 1)}…`
        : text;
    });
}

export function buildDataSummary(input: {
  dataset: Dataset;
  profile: DatasetProfile;
  fileName: string;
  /** 默认 true。只有本地调试才建议关掉。 */
  maskSamples?: boolean;
}): DataSummary {
  const mask = input.maskSamples ?? true;

  return {
    fileName: maskFileName(input.fileName),
    rowCount: input.profile.rowCount,
    columnCount: input.profile.columnCount,
    duplicateColumnNames: input.profile.duplicateColumnNames,
    columns: input.profile.columns.map((column) => {
      // 类别归并要看见原文，但个人标识列例外：2 个取值的姓名列，分布就是两个真名。
      const maskedDistribution = isPersonalIdentifierColumn(column.name);
      return {
        name: column.name,
        type: column.type,
        missingRate: Number(column.missingRate.toFixed(4)),
        uniqueCount: column.uniqueCount,
        numeric: column.numeric && !maskedDistribution
          ? {
              min: column.numeric.min,
              max: column.numeric.max,
              mean: Number(column.numeric.mean.toFixed(2)),
              median: column.numeric.median,
            }
          : undefined,
        ...(maskedDistribution && column.numeric ? { numericMasked: true } : {}),
        distribution: maskedDistribution
          ? undefined
          : column.valueDistribution
            ? Object.fromEntries(
                Object.entries(column.valueDistribution)
                  .sort((a, b) => b[1] - a[1])
                  .slice(0, MAX_DISTRIBUTION_ENTRIES),
              )
            : undefined,
        ...(maskedDistribution ? { distributionMasked: true } : {}),
        // 刻意不用 column.samples：那个字段取的是行序前 5 个值（见 core/types.ts
        // 的注释），既没有诊断价值又可能带出原文。这里自己按频次重新挑。
        samples: pickSamples(column, input.dataset, mask),
      };
    }),
  };
}
