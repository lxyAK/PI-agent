# 文献全景：梅奥肥胖表型分型的论文脉络

## 关键认知修正

**2015 Gastroenterology 论文不是"梅奥分型法"本身。**

2015 论文做的是**机制研究**（PCA 识别 4 个统计维度），不是临床分型工具。命名表型（Hungry Brain / Hungry Gut / Emotional Eating / Slow Metabolism）是在后续论文中逐步发展出来的。

### 文献时间线

| 年份 | PMID | 论文 | 角色 |
|:----:|------|------|------|
| 2015 | 25486131 | Gastroenterology | 🔬 证明肥胖有不同生理-心理维度（PCA 4 维度，解释 81% 变异） |
| 2016 | 26271184 | Gastrointest Endosc | 胃肠特征指导个体化治疗（早期综述） |
| 2021 | 33759389 | Obesity | ⭐ **按表型选药减重效果更好**（实用临床试验） |
| 2021 | 33518159 | Gastroenterol Clin | 精准医学与肥胖（综述） |
| 2023 | 37007741 | EClinicalMedicine | ⭐ **按表型定制生活方式干预更有效**（概念验证） |
| 2023 | 36193713 | Diabetes Obes Metab | 利拉鲁肽减重成功预测因素 |
| 2024 | 38418919 | Int J Obes | 表型累积效应对体重/BMI 影响 |
| 2025 | 39127792 | Int J Obes | 精准医学最新综述 |
| 2025 | 40482646 | Cell Metab | 饱腹感变异的基因/生理机制 |
| 2025 | 40636093 | J Endocr Soc | 精准医学治疗肥胖 |

### 引用建议

报告中应分层引用：
- **奠基**: Acosta 2015（证明维度存在）
- **分型框架**: Acosta 2021/2023 系列（定义命名表型+验证临床价值）
- **最新进展**: 2024-2025 综述

## PubMed/PMC 论文下载方法

### 可用的 API 链路（按可靠性排序）

```
1. NCBI E-utilities efetch（最稳定）
   eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id={PMC_ID}&rettype=xml
   → 全文 XML（开放获取论文）

2. NCBI elink（查 PMC ID）
   eutils.ncbi.nlm.nih.gov/entrez/eutils/elink.fcgi?dbfrom=pubmed&db=pmc&id={PMID}&retmode=json

3. NCBI esummary（元数据）
   eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id={PMID}&retmode=json

4. Unpaywall（查 OA PDF 链接）
   api.unpaywall.org/v2/{DOI_ENCODED}?email=xxx
```

### 已知的坑

- PMC PDF 直链（`/pdf/` 路径）被反爬，返回 2KB 非 PDF
- Europe PMC 的 `?pdf=render` 可能返回 500
- `eutils efetch db=pmc` 返回 XML 全文是最可靠路径
- 非 OA 论文只能拿 PubMed 摘要（`db=pubmed&rettype=abstract&retmode=text`）
- 大量同名作者（Acosta）需按标题关键词过滤（排除 testicular/renal/plant 等）

### Python 模板

```python
import urllib.request, ssl, json
ctx = ssl.create_default_context()
ctx.check_hostname = False
ctx.verify_mode = ssl.CERT_NONE
headers = {"User-Agent": "Mozilla/5.0"}

# 1. 查 PMC ID
url = f"https://eutils.ncbi.nlm.nih.gov/entrez/eutils/elink.fcgi?dbfrom=pubmed&db=pmc&id={PMID}&retmode=json"

# 2. 如有 PMC ID，下载全文 XML
url = f"https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id={PMC_ID}&rettype=xml"

# 3. 解析 XML → Markdown
import xml.etree.ElementTree as ET
tree = ET.fromstring(xml_data)
title = " ".join(tree.find(".//article-title").itertext())
abstract = " ".join(tree.find(".//abstract").itertext())
body = " ".join(tree.find(".//body").itertext())
```

## 论文库组织模式

建立 `论文目录/` 按优先级分层：
- `论文清单.json` — 结构化索引（PMID/year/priority/relevance）
- P1/P2/P3 三个优先级，并行下载
- 每篇保存 XML 全文（如有）+ 摘要文本 + 索引 MD
- 双语对照版：英文原文段落后紧跟 `> ` 引用块的中文翻译
