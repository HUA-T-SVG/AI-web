import { describe, it, expect } from 'vitest';
import { profileDataset, type Dataset } from '@/core';
import { buildDataSummary, isPersonalIdentifierColumn, maskSample } from './summary';

function makeDataset(): Dataset {
  return {
    rowCount: 6,
    columns: [
      { name: '年龄', values: [23, 24, 22, 25, null, 23] },
      { name: '学历', values: ['本科', '本科', '本科', '硕士', '硕士', '本科在读'] },
    ],
  };
}

function summaryOf(dataset: Dataset, maskSamples?: boolean) {
  return buildDataSummary({
    dataset,
    profile: profileDataset(dataset),
    fileName: 'sample.csv',
    maskSamples,
  });
}

describe('结构摘要', () => {
  it('包含行列数与每列的聚合统计', () => {
    const summary = summaryOf(makeDataset());

    expect(summary.rowCount).toBe(6);
    expect(summary.columnCount).toBe(2);
    expect(summary.columns.map((column) => column.name)).toEqual(['年龄', '学历']);
  });

  it('数值列给出范围与均值，不发原始取值', () => {
    const summary = summaryOf(makeDataset());
    const age = summary.columns.find((column) => column.name === '年龄');

    expect(age?.numeric).toEqual({ min: 22, max: 25, mean: 23.4, median: 23 });
    // 数值列没有取值分布 —— 那是分类列才有的字段
    expect(age?.distribution).toBeUndefined();
  });

  it('绝不包含整列原始取值', () => {
    const summary = summaryOf(makeDataset());
    const serialized = JSON.stringify(summary);

    // 年龄列的完整取值序列不得出现
    expect(serialized).not.toContain('[23,24,22,25,null,23]');
    expect(serialized).not.toContain('23,24,22,25');
  });

  it('低频样例排在前面 —— 低频才是脏写法的信号', () => {
    const summary = summaryOf(makeDataset(), false);
    const education = summary.columns.find((column) => column.name === '学历');

    // 「本科在读」只出现 1 次，是最该被看见的写法；「本科」出现 3 次是正常取值。
    // 只有 3 个唯一值、上限 5，所以三个都会入选，能验的是顺序而不是取舍。
    expect(education?.samples[0]).toBe('本科在读');
    expect(education?.samples[1]).toBe('硕士');
  });

  it('唯一值多于上限时，高频取值被挤掉', () => {
    // 出现次数分别是 1、2、3、4、5、6；样例上限 5，出现 6 次的那个应被挤掉
    const values = [
      ...Array(6).fill('F'),
      ...Array(5).fill('E'),
      ...Array(4).fill('D'),
      ...Array(3).fill('C'),
      ...Array(2).fill('B'),
      'A',
    ];
    const dataset: Dataset = { rowCount: values.length, columns: [{ name: '取值', values }] };

    const samples = summaryOf(dataset, false).columns[0]?.samples ?? [];

    expect(samples.length).toBe(5);
    expect(samples).toContain('A');
    expect(samples).not.toContain('F');
  });

  it('样例数量与单个长度都有硬上限', () => {
    const values = Array.from({ length: 50 }, (_, index) => `取值${index}${'长'.repeat(60)}`);
    const dataset: Dataset = { rowCount: values.length, columns: [{ name: '备注', values }] };

    const samples = summaryOf(dataset, false).columns[0]?.samples ?? [];

    expect(samples.length).toBeLessThanOrEqual(5);
    for (const sample of samples) expect(sample.length).toBeLessThanOrEqual(40);
    // 超长的要留下截断痕迹，别让人以为原文就这么短
    expect(samples[0]?.endsWith('…')).toBe(true);
  });

  it('默认开启脱敏：样例给的是形状，不是原文', () => {
    const summary = summaryOf(makeDataset());
    const education = summary.columns.find((column) => column.name === '学历');

    expect(education?.samples.join('')).not.toContain('本科在读');
    // 但仍要能看出「有这么一类低频取值」，脱敏不等于删掉
    expect(education?.samples.length).toBeGreaterThan(0);
  });

  it('普通分类列的取值分布保留原始写法 —— 这是刻意的', () => {
    // 边界说明：脱敏保护的是「样例」与个人标识字段，
    // 普通类别列必须看得见 硕士 / 研究生 / 硕士研究生 的具体写法，
    // 全抹掉同义归并就废了（设计文档 §3.3 的摘要示例本就带分布）。
    const summary = summaryOf(makeDataset());
    const education = summary.columns.find((column) => column.name === '学历');

    expect(education?.distribution).toEqual({ 本科: 3, 硕士: 2, 本科在读: 1 });
    expect(education?.distributionMasked).toBeUndefined();
  });

  it('姓名列的取值原文不外发：只保留取值个数', () => {
    const dataset: Dataset = {
      rowCount: 4,
      columns: [
        { name: '姓名', values: ['张伟', '李娜', '张伟', '王芳'] },
        { name: '学历', values: ['本科', '硕士', '本科', '硕士'] },
      ],
    };

    const summary = summaryOf(dataset);
    const name = summary.columns.find((column) => column.name === '姓名');
    const education = summary.columns.find((column) => column.name === '学历');

    expect(name?.distribution).toBeUndefined();
    expect(name?.distributionMasked).toBe(true);
    expect(name?.uniqueCount).toBe(3);
    // 唯一测试标记（三个真名）一个都不能出现在出站摘要里
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain('张伟');
    expect(serialized).not.toContain('李娜');
    expect(serialized).not.toContain('王芳');
    // 非标识列不受影响
    expect(education?.distribution).toEqual({ 本科: 2, 硕士: 2 });
  });

  it('文件名也可能带个人信息：只保留扩展名', () => {
    const summary = summaryOf(makeDataset());

    expect(summary.fileName).toContain('.csv');
    expect(summary.fileName).not.toContain('sample');
  });

  it('个人标识的数值列也不发极值与均值', () => {
    const dataset: Dataset = {
      rowCount: 4,
      columns: [{
        name: '手机号',
        values: [13800138000, 13900139000, 13700137000, 13600136000],
      }],
    };

    const summary = summaryOf(dataset);
    const phone = summary.columns[0];

    expect(phone?.type).toBe('number');
    expect(phone?.numeric).toBeUndefined();
    expect(phone?.numericMasked).toBe(true);
    expect(JSON.stringify(summary)).not.toContain('13800138000');
  });

  it('取值分布最多保留前 20 个，避免宽表把摘要撑爆', () => {
    const values = Array.from({ length: 40 }, (_, index) => `取值${index}`);
    const dataset: Dataset = { rowCount: values.length, columns: [{ name: '备注', values }] };

    const distribution = summaryOf(dataset).columns[0]?.distribution ?? {};
    expect(Object.keys(distribution).length).toBeLessThanOrEqual(20);
  });
});

describe('样例脱敏', () => {
  it('纯中文只保留长度', () => {
    expect(maskSample('本科在读')).toBe('4 个中文字符');
  });

  it('日期型取值只说明是日期', () => {
    expect(maskSample('2024-01-01')).toBe('日期型取值');
  });

  it('其他一律只报字符数', () => {
    expect(maskSample('abc123')).toBe('字符数 6');
  });

  it('超长取值报出真实长度', () => {
    expect(maskSample('长'.repeat(80))).toContain('80');
  });

  it('两端空白先进去，别让一个空格改变判定', () => {
    expect(maskSample('  本科  ')).toBe('2 个中文字符');
  });
});

describe('个人标识列名过滤', () => {
  it('覆盖常见中文、英文及“角色+编号”列名，同时不误伤普通编号列', () => {
    for (const name of [
      '姓名', '学号', '手机号', '身份证号', '联系方式', '邮箱', '家庭住址',
      '学生编号', '准考证号', 'QQ号', '微信号', 'wechat', 'openid', '出生日期',
      '患者ID', 'patient_id', 'employee_id', 'subject_id', 'student_no', 'phone_number',
    ]) {
      expect(isPersonalIdentifierColumn(name), name).toBe(true);
    }
    for (const name of ['课程编号', '学历', '分组', '成绩', 'valid', 'grid']) {
      expect(isPersonalIdentifierColumn(name), name).toBe(false);
    }
  });
});
