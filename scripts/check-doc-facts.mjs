#!/usr/bin/env node
/**
 * 技术文档的**事实校验**：文档里的关键数字必须能在仓库产物里找到出处。
 *
 * ## 为什么需要它
 *
 * 技术文档最容易出的问题不是写错字，是**数字漂移**：某天重跑了评测、或改了检查口径，
 * 报告里的数变了，而文档里仍留着旧数字。评委只要拿文档和仓库对一下就会发现 ——
 * 而这种不一致，比少写一节更伤可信度。
 *
 * 所以每一处关键数字都登记成「文档里必须出现什么」+「它必须能在哪个文件里找到」。
 * 文档改了没同步报告、或报告重跑后忘了改文档，这个脚本都会红。
 *
 * **它查不出的**：同一个数字在文档里出现多份、其中一份被改坏 —— 脚本只查「存在且出处
 * 对得上」，不做全文数值一致性比对。这类得靠通读与评审。本脚本是「防漂移」不是「防笔误」。
 *
 * ## 用法
 *
 *     node scripts/check-doc-facts.mjs
 *
 * 退出码非 0 表示有数字对不上。**改文档或重跑评测之后都要跑它。**
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const DOC = process.env.DOC_PATH ?? 'docs/技术文档.md';

/**
 * 每条断言：`doc` 是文档里必须出现的写法，`sources` 是这些数字的出处，
 * `raw` 是出处文件里必须能找到的原始写法（多个 = 都要找到）。
 */
const FACTS = [
  {
    label: 'L1 检查引擎：精确率 93.3% / 召回率 100%（14/14）',
    doc: ['93.3%', '100.0%', '14/14'],
    sources: ['knowledge/reports/eval-l1.md'],
    raw: ['93.3%', '100.0%', '14/14'],
  },
  {
    label: 'L3 检索：Hit@1 84.2% / Hit@5 100.0% / MRR 0.9123（分母 19，178 条索引）',
    doc: ['84.2%', '100.0%', '0.9123'],
    sources: ['knowledge/reports/eval-retrieval.md'],
    raw: ['84.2%', '100.0%', '0.9123'],
  },
  {
    label: 'L5 系统：剖析 965 ms / 确定性检查 3453 ms（预算 3000 / 30000）',
    doc: ['965', '3453'],
    sources: ['knowledge/reports/eval-system.md'],
    raw: ['965', '3453'],
  },
  {
    label: 'Worker 化：主线程阻塞 4095 → 184 ms（两次克隆，各 92 ms）',
    doc: ['4095', '184', '92 ms'],
    sources: ['knowledge/reports/eval-system.md'],
    raw: ['4095', '184', '92 ms'],
  },
  {
    label: '出站规模：摘要 8099 字符 / 约 2674 输入 token',
    doc: ['8099', '2674'],
    sources: ['knowledge/reports/eval-system.md'],
    raw: ['8099', '2674'],
  },
  {
    label: '字面级阈值：0.95（自动档）/ 0.84（待确认档）',
    doc: ['0.95', '0.84'],
    sources: ['docs/开发交接说明.md'],
    raw: ['0.95', '0.84'],
  },
  {
    label: 'L4 Agent 评测：工具成功率 96.2%（451/469）、截断 11/36',
    doc: ['96.2%', '451/469', '11/36'],
    sources: ['knowledge/reports/eval-agent.md'],
    raw: ['96.2%', '451/469', '11/36'],
  },
  {
    // 2026-11-15 更新：旧的 885/73/95 是 v0.2 基线，文档里改为保留为「历史基线」，
    // 当前规模以最新实测为准。doc 用技术文档里当前那行（932 通过 / 10 跳过 / 80 个文件通过），
    // raw 用交接说明里同一份实测（932 通过 / 10 跳过 / 83 文件）。
    label: '测试规模：932 单测通过 / 10 跳过 / 83 文件（80 个文件通过）',
    doc: ['932', '10', '80'],
    sources: ['docs/开发交接说明.md'],
    raw: ['932', '10', '83'],
  },
  {
    // 「37 项相关浏览器回归」的证据放在 knowledge/reports/e2e-targeted.md：
    // 口径 = data-dictionary(3) + batch-policy(2) + analysis(29) + mobile-a11y(3)。
    // 用例增减时两份都要同步，否则 check:doc 会红。
    label: '相关浏览器回归：37 项（2026-11-13～11-15 改动相关 spec）',
    doc: ['37 项'],
    sources: ['knowledge/reports/e2e-targeted.md'],
    raw: ['37'],
  },
  {
    label: '追问上限：一次 1–3 题、每题 ≤120 字',
    doc: ['1–3 题', '≤120 字'],
    sources: ['src/agent/shared/schemas.ts'],
    // 只校验 max(120) 不够：题数上限（max(3)）与非空（min(1)）同样是硬约束
    raw: ['max(120)', 'max(3)', 'min(1)'],
  },
  {
    label: '追问预算：每轮最多问 1 次（Prompt 纪律）',
    doc: ['每轮最多问 1 次'],
    sources: ['src/agent/shared/prompt.ts'],
    raw: ['每轮分析最多问 1 次'],
  },
  {
    label: '追问预算实现：锚定「开始分析」',
    doc: ['预算锚定'],
    sources: ['src/ui/lib/clarifications.ts'],
    // Prompt 只是提示；预算锚点改坏过（计划指令会重置），这条钉住实现
    raw: ['isAnalysisStart'],
  },
  {
    label: '研究场景入口：问卷数据 / 实验数据 / 教育数据三个场景',
    doc: ['问卷数据', '实验数据', '教育数据'],
    sources: ['src/ui/lib/scenarios.ts'],
    raw: ['问卷数据', '实验数据', '教育数据'],
  },
  {
    label: 'L1 自定达标线：Precision ≥ 0.50、Recall ≥ 0.90（0.95 属 L2）',
    doc: ['Precision ≥ 0.50', 'Recall ≥ 0.90'],
    sources: ['src/core/evaluate/l1Eval.test.ts'],
    raw: ['precision >= 0.5', 'recall >= 0.9'],
  },
  // 原先这里有一条「提交数：132」。删掉的原因不是它难查，而是**写死提交数必然过期**：
  // 每提交一次文档就与仓库对不上一次，而这个脚本只能证明「稿子里那个数当时是对的」。
  // 文档现在只写「保留完整提交历史（未 squash）」—— 这是可以长期成立的表述。
  {
    label: 'L4 真实 token：输入 2,923,021 / 输出 104,283（36 次对话合计）',
    doc: ['2,923,021', '104,283'],
    sources: ['knowledge/reports/eval-agent.md'],
    raw: ['2,923,021', '104,283'],
  },
  {
    label: '部署地址与平台',
    doc: ['https://www.ai-web.me'],
    sources: ['docs/开发交接说明.md'],
    raw: ['https://www.ai-web.me'],
  },
  {
    label: '知识库规模：178 条 = 通用 126 + 学科 52',
    doc: ['178', '126', '52'],
    sources: ['docs/开发交接说明.md'],
    raw: ['178', '126', '52'],
  },
  {
    label: '知识库核验状态：104 已核对 / 74 待核对',
    doc: ['104', '74'],
    sources: ['docs/开发交接说明.md'],
    raw: ['104', '74'],
  },
];

/** 赛项要求的 9 章（标题必须一一出现） */
const CHAPTERS = [
  '项目概述',
  '需求分析',
  '系统架构设计',
  '核心功能实现',
  'AI 技术方案',
  '创新点说明',
  '测试与部署',
  '总结与展望',
  '附录',
];

/** 文档里引用的界面截图必须都存在 */
const IMAGE_DIR = 'docs';

function readFile(path) {
  const full = resolve(path);
  if (!existsSync(full)) return null;
  return readFileSync(full, 'utf8');
}

function main() {
  const doc = readFile(DOC);
  if (doc === null) {
    console.error(`找不到文档：${DOC}`);
    return 1;
  }

  const failures = [];
  const rows = [];

  // ① 结构：9 章是否齐全
  for (const [index, chapter] of CHAPTERS.entries()) {
    const pattern = new RegExp(`^# ${index + 1}\\s+${chapter}`, 'm');
    const ok = pattern.test(doc);
    rows.push({ check: `第 ${index + 1} 章「${chapter}」`, ok });
    if (!ok) failures.push(`缺少章节标记：第 ${index + 1} 章「${chapter}」`);
  }

  // ② 数字：文档里出现 + 出处文件里也能找到
  for (const fact of FACTS) {
    const docMissing = fact.doc.filter((needle) => !doc.includes(needle));
    if (docMissing.length > 0) {
      rows.push({ check: fact.label, ok: false, note: `文档缺：${docMissing.join('、')}` });
      failures.push(`文档缺「${fact.label}」的写法：${docMissing.join('、')}`);
      continue;
    }

    const sourceMissing = [];
    for (const source of fact.sources) {
      const content = readFile(source);
      if (content === null) {
        sourceMissing.push(`${source}（文件不存在）`);
        continue;
      }
      for (const needle of fact.raw) {
        if (!content.includes(needle)) sourceMissing.push(`${source} 缺「${needle}」`);
      }
    }
    if (sourceMissing.length > 0) {
      rows.push({ check: fact.label, ok: false, note: sourceMissing.join('；') });
      failures.push(`出处对不上「${fact.label}」：${sourceMissing.join('；')}`);
      continue;
    }
    rows.push({ check: fact.label, ok: true });
  }

  // ③ 图片：markdown 里引用的每张图都必须存在
  const images = [...doc.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((match) => match[1]);
  rows.push({ check: `界面截图 ${images.length} 张`, ok: images.length > 0 });
  if (images.length === 0) failures.push('一张界面截图都没有');
  for (const relative of images) {
    const exists = existsSync(resolve(IMAGE_DIR, relative));
    rows.push({ check: `图片 ${relative}`, ok: exists });
    if (!exists) failures.push(`图片缺失：${IMAGE_DIR}/${relative}`);
  }

  // 输出
  const width = Math.max(...rows.map((row) => row.check.length));
  for (const row of rows) {
    const mark = row.ok ? '✅' : '❌';
    const note = row.note === undefined ? '' : `  ← ${row.note}`;
    console.log(`${mark}  ${row.check.padEnd(width)}${note}`);
  }

  console.log('');
  if (failures.length > 0) {
    console.log(`❌ ${failures.length} 处对不上：`);
    for (const failure of failures) console.log(`   · ${failure}`);
    return 1;
  }
  console.log(`✅ ${rows.length} 项全部通过：章节结构完整，关键数字都能在仓库产物里找到出处。`);
  return 0;
}

process.exit(main());
