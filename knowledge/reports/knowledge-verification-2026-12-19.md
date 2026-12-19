# 知识库核验记录 · AI 公开来源初核（2026-12-19）

> 真源：`knowledge/知识库模板.xlsx`；本文件是本次 AI 初核的说明，供团队抽查与交接。

## 结论

- 本次将 **40 条** `待核对` 条目按公开来源做 AI 初核，在模板中补/改来源、核对日期，并把 `核验状态` 改为 `已核对`。
- 累计：**178 条 = 144 条已核对 / 34 条待核对**。其中 104 条是团队原有已核对；40 条是本次 AI 公开来源初核，**仍待团队抽查**。
- 不修改规则正文、正例、反例；只在有公开来源的条目上补来源 URL，并将对应的权威度从「团队经验」调整为「行业」。
- 本次改动的 26 条补/改了公开来源；其余 14 条沿用原有来源，仅复核并更新核验状态。

## 使用边界

- AI 初核不等于团队签字。答辩前建议团队点开来源链接，重点抽查新增来源的条目。
- 来源的核验日期写作「核对日期：2026-12-19（AI 初核，待团队抽查）」；`knowledge/README.md` 与界面均显示当前核验状态。
- 本轮没有把 34 条仍缺合适公开来源的条目硬凑成「已核对」，也没有替具体数据集确认码表、制度或实验记录。

## 本次 40 条

| # | id | 标题 | 类别 | 适用学科 | 本次处理 | 来源（XLSX / YAML 内为完整文本） |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `general-excel-merged-cells` | Excel 合并单元格只留左上角值 | 数据标准 | 通用 | 复核原来源并改状态 | https://pandas.pydata.org/docs/reference/api/pandas.read_excel.html |
| 2 | `general-interval-text` | 区间型取值需保留边界与顺序 | 数据标准 | 通用 | 复核原来源并改状态 | https://pandas.pydata.org/docs/user_guide/categorical.html |
| 3 | `general-timestamp-precision` | 时间戳精度不一致 | 数据标准 | 通用 | 复核原来源并改状态 | https://pandas.pydata.org/docs/reference/api/pandas.to_datetime.html |
| 4 | `general-small-n-unstable` | 小样本分组的比率不可靠 | 口径规则 | 通用 | 复核原来源并改状态 | https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats._result_classes.BinomTestResult.proportion_ci.html |
| 5 | `general-license-and-consent-scope` | 可下载数据不等于可任意再利用 | 口径规则 | 通用 | 复核原来源并改状态 | https://specs.frictionlessdata.io/data-package/ |
| 6 | `general-rule-effective-version` | 知识规则需记录版本与适用时段 | 口径规则 | 通用 | 复核原来源并改状态 | https://www.w3.org/TR/prov-o/ |
| 7 | `general-retrieval-score-not-rule-validity` | 检索命中与规则正确适用需分别验证 | 口径规则 | 通用 | 复核原来源并改状态 | https://www.w3.org/TR/vocab-dqv/ |
| 8 | `general-case-overlapping-sources` | 两份来源有重叠样本 | 清洗案例 | 通用 | 复核原来源并改状态 | https://pandas.pydata.org/docs/reference/api/pandas.merge.html |
| 9 | `general-case-multi-source-unit-different` | 两个来源同一字段用了不同单位 | 清洗案例 | 通用 | 复核原来源并改状态 | https://www.nist.gov/pml/owm/metric-si-prefixes |
| 10 | `ds-case-log-timezone` | 日志时间戳的时区不统一 | 清洗案例 | 数据科学与大数据技术 | 复核原来源并改状态 | https://pandas.pydata.org/docs/reference/api/pandas.to_datetime.html |
| 11 | `general-preview-sample-coverage` | 预览样本不能直接代表全量质量 | 清洗案例 | 通用 | 复核原来源并改状态 | https://pandas.pydata.org/docs/reference/api/pandas.DataFrame.sample.html |
| 12 | `general-gb-education-code` | 学历代码与专业目录需分别核对 | 数据标准 | 通用 | 复核原来源并改状态 | https://std.samr.gov.cn/gb/search/gbDetailed?id=71F772D7C819D3A7E05397BE0A0AB82A |
| 13 | `general-gb-address-code` | 行政区划代码需核对层级与有效时间 | 数据标准 | 通用 | 复核原来源并改状态 | https://www.moj.gov.cn/pub/sfbgw/flfggz/flfggzbmgz/202512/t20251204_528920.html |
| 14 | `ds-grade-curve-rounding` | 成绩核算的进位与截断口径 | 口径规则 | 数据科学与大数据技术 | 复核原来源并改状态 | https://docs.python.org/3/library/decimal.html |
| 15 | `education-age-at-reference-date` | 年龄分组需使用声明的统计基准日 | 数据标准 | 教育学 | 补/改来源并改状态 | https://www.uis.unesco.org/sites/default/files/medias/fichiers/2026/05/UIS_Glossary_Education%20Metadata_0.pdf |
| 16 | `general-boolean-variants` | 布尔列的多种写法 | 数据标准 | 通用 | 补来源并改状态 | https://pandas.pydata.org/docs/reference/api/pandas.read_csv.html |
| 17 | `general-accounting-negative` | 负数用括号或尾部负号表示 | 数据标准 | 通用 | 补来源并改状态 | https://support.microsoft.com/en-us/excel/change-the-way-negative-numbers-are-displayed |
| 18 | `general-case-vlookup-approximate` | 近似匹配导致错行对齐 | 清洗案例 | 通用 | 补来源并改状态 | https://support.microsoft.com/en-us/excel/functions/vlookup-function |
| 19 | `general-case-formula-range-shift` | 公式填充范围错位 | 清洗案例 | 通用 | 补来源并改状态 | https://support.microsoft.com/en-us/excel/switch-between-relative-absolute-and-mixed-references |
| 20 | `general-case-sample-size-unexplained` | 清洗前后样本量对不上 | 清洗案例 | 通用 | 补来源并改状态 | https://www.strobe-statement.org/download/strobe-checklist-cohort-case-control-and-cross-sectional-studies-combined |
| 21 | `general-case-manual-fix-no-record` | 手工改过的单元格没有留痕 | 清洗案例 | 通用 | 补来源并改状态 | https://www.icpsr.umich.edu/files/ICPSR/access/dataprep.pdf |
| 22 | `ds-case-nested-null-forms` | 嵌套结构里的空值形态不一 | 清洗案例 | 数据科学与大数据技术 | 补来源并改状态 | https://www.rfc-editor.org/rfc/rfc8259 |
| 23 | `ds-case-upstream-schema-change` | 上游改结构导致下游静默错位 | 清洗案例 | 数据科学与大数据技术 | 补来源并改状态 | https://avro.apache.org/docs/1.11.0/spec.html |
| 24 | `ds-case-partition-key-format` | 分区键格式不一致导致漏读 | 清洗案例 | 数据科学与大数据技术 | 补来源并改状态 | https://spark.apache.org/docs/latest/sql-data-sources-parquet.html |
| 25 | `ds-case-row-order-not-guaranteed` | 分布式处理的输出顺序不保证 | 清洗案例 | 数据科学与大数据技术 | 补来源并改状态 | https://spark.apache.org/docs/4.2.1/api/java/org/apache/spark/sql/Dataset.html |
| 26 | `general-age-standardization` | 年龄结构不同时分组率不可直比 | 口径规则 | 通用 | 补来源并改状态 | https://www.cdc.gov/nchs/hus/sources-definitions/age-adjustment.htm |
| 27 | `general-nominal-vs-real-amount` | 跨年比较金额要区分名义与实际 | 口径规则 | 通用 | 补来源并改状态 | https://databank.worldbank.org/metadataglossary/world-development-indicators/series/NY.GDP.MKTP.KD |
| 28 | `general-coverage-rate-denominator` | 覆盖率类指标的分母要对齐 | 口径规则 | 通用 | 补来源并改状态 | https://www.who.int/teams/immunization-vaccines-and-biologicals/immunization-analysis-and-insights/global-monitoring/immunization-coverage/administrative-method |
| 29 | `ds-label-positive-class` | 二值字段的方向必须写明 | 数据标准 | 数据科学与大数据技术 | 补来源并改状态 | https://scikit-learn.org/stable/modules/generated/sklearn.preprocessing.LabelEncoder.html |
| 30 | `general-missing-negative-code` | 负数编码表示未回答 | 数据标准 | 通用 | 补来源并改状态 | https://www.icpsr.umich.edu/files/ICPSR/access/dataprep.pdf |
| 31 | `general-missing-sentinel` | 哨兵值当作缺失 | 数据标准 | 通用 | 补来源并改状态 | https://www.icpsr.umich.edu/files/ICPSR/access/dataprep.pdf |
| 32 | `general-skip-logic-missing` | 跳转题造成的结构性缺失 | 数据标准 | 通用 | 补来源并改状态 | https://www.icpsr.umich.edu/files/ICPSR/access/dataprep.pdf |
| 33 | `general-weight-column-detected` | 抽样权重列被当成普通变量 | 数据标准 | 通用 | 补来源并改状态 | https://www.icpsr.umich.edu/files/ICPSR/access/dataprep.pdf |
| 34 | `general-case-unit-conversion-direction` | 单位换算方向搞反 | 清洗案例 | 通用 | 补来源并改状态 | https://www.nist.gov/pml/owm/metric-si-prefixes |
| 35 | `ds-case-instrument-range` | 实验数据超出仪器量程的取值 | 清洗案例 | 数据科学与大数据技术 | 补来源并改状态 | https://www-s.nist.gov/loda/lod_definitions.htm |
| 36 | `general-id-checksum` | 身份证号有校验位且有两代长度 | 数据标准 | 通用 | 补来源并改状态 | https://std.samr.gov.cn/gb/search/gbDetailedCNF?id=71F772D75D5FD3A7E05397BE0A0AB82A |
| 37 | `general-gb-ethnic-code` | 民族编码与自由填写 | 数据标准 | 通用 | 补来源并改状态 | https://std.samr.gov.cn/gb/search/gbDetailed?id=71F772D799EFD3A7E05397BE0A0AB82A |
| 38 | `general-column-name-duplicate` | 表头有重复列名 | 数据标准 | 通用 | 补来源并改状态 | https://pandas.pydata.org/pandas-docs/version/1.5.3/reference/api/pandas.read_csv.html |
| 39 | `general-simpson-aggregation-reversal` | 分组趋势与合并趋势可能反向 | 清洗案例 | 通用 | 补来源并改状态 | https://qualitysafety.bmj.com/content/23/9/701.full |
| 40 | `general-case-duplicate-by-spelling` | 同一实体因写法不同未被识别为重复 | 清洗案例 | 通用 | 补来源并改状态 | https://datacarpentry.github.io/OpenRefine-ecology-lesson/instructor/04-transforming-data.html |

## 仍未核对的 34 条

名单见 `knowledge/reports/build-report.md` 第五节；其中既有需要团队内部制度/码表的条目，也有未找到足够直接公开来源的通用规则。
