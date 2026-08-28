---
name: 梅奥减重分型报告
description: 梅奥减重分型评估 + 医学风 HTML 报告生成 + PDF 输出全流程。基于梅奥诊所公开的减重表型评估框架，通过 20 题问卷评估用户在 4 个核心维度的分型倾向，生成专业医学风格的可交互 HTML 报告，并自动转换为 PDF。
---

# 🏥 梅奥减重分型报告

基于**梅奥诊所减重分型法**（Mayo Clinic Obesity Phenotyping）通用参考框架，结合**中国居民膳食指南（2022）** 的评估与报告生成工具。

> 📚 **核心文献**：Acosta A, et al. *Quantitative Gastrointestinal and Psychological Traits Associated With Obesity and Response to Weight-Loss Therapy*. **Gastroenterology**. **2015**;148(3):537-546.e4. doi:10.1053/j.gastro.2014.11.020
>
> 该文献由梅奥诊所（Mayo Clinic）胃肠病与肝病科 Acosta 和 Camilleri 团队发表，是肥胖表型分型的奠基性研究。**注意**：该论文是机制研究（PCA 识别维度），命名表型（Hungry Brain 等）和临床分型工具是后续论文发展的（2021-2023）。详见 `references/literature-landscape-and-download.md`。

## 功能

| 环节 | 说明 |
|------|------|
| 📋 **分型评估** | 20 题问卷，覆盖 4 个核心分型维度（brain/gut/emotion/metabolism） |
| 🧠 **判型算法** | 基于评分阈值 + 差距分析的混合型判定 |
| 📄 **HTML 报告** | claude-design 风格：克制用色、排版驱动层级、数据驱动雷达图 + 分数条 |
| 📕 **PDF 输出** | 通过 Edge Headless 自动转换，Windows 下零额外依赖 |
| 🌐 **离线可用** | 所有样式/图表内嵌，单文件可离线打开 |

## 分型体系（4 维度 + 混合型）

| 维度 | 英文 | 核心特征 | 评估重点 |
|------|------|---------|---------|
| 🧠 **大脑驱动型** | Hungry Brain | 对食物信号过度敏感，饱腹感弱 | 饱腹感信号、食物渴望 |
| 🫀 **肠道驱动型** | Hungry Gut | 胃肠排空快，饥饿激素水平高 | 胃排空速度、饥饿激素 |
| 😢 **情绪进食型** | Emotional Eating | 情绪波动触发进食行为 | 情绪触发进食 |
| 🐢 **代谢缓慢型** | Slow Metabolism | 基础代谢率偏低 | 基础代谢率、能量消耗 |
| 🔀 **混合型** | Mixed | 两种及以上分型共存 | 多维度综合评估 |

> ⚠️ **声明**：本工具基于通用公开评估框架设计，仅供辅助参考，**不构成临床诊断或治疗方案**。如需药物干预，请咨询专业医生。

## 使用方式

```bash
# 方式一：交互式问卷
python scripts/mayo_report.py --interactive --bmi 27.5

# 方式二：演示数据
python scripts/mayo_report.py --demo --name "张三" --bmi 27.3

# 方式三：JSON 输入
python scripts/mayo_report.py --json result.json -o 报告

# 方式四：个性化报告（传入患者档案 JSON）
python scripts/mayo_report.py --json scores.json --profile profile.json --name "李薇" --bmi 27.0
```

工作流管道：
```
mayo_classifier (判型) → generate_html (claude-design模板) → Edge Headless → PDF
```

JSON 输入格式：
```json
{"brain": 21, "gut": 18, "emotion": 9, "metabolism": 11, "bmi": 27.3}
```

## 输出文件

| 文件 | 类型 | 说明 |
|------|------|------|
| `*.html` | HTML | 可直接打开，所有样式内嵌，claude-design 风格 |
| `*.pdf` | PDF | 通过 Edge Headless 生成，可直接打印/分享 |
| `*.md` | Markdown | 仅在使用 `--report` 时生成 |

## 参数说明

### `mayo_report.py`

```bash
python scripts/mayo_report.py [--json FILE | --interactive | --demo] [--name NAME] [--bmi VAL] [-o PREFIX] [--no-pdf] [--open]
```

| 参数 | 说明 |
|------|------|
| `--json FILE` | 从 JSON 文件读取判型数据 |
| `--interactive` | 交互式问卷模式 |
| `--demo` | 使用演示数据生成报告 |
| `--name NAME` | 患者姓名 |
| `--gender GENDER` | 性别 |
| `--age AGE` | 年龄 |
| `--bmi VAL` | BMI 值 |
| `-o PREFIX` | 输出文件前缀（默认：梅奥减重分型报告） |
| `--no-pdf` | 仅生成 HTML，不转 PDF |
| `--open` | 生成后自动在浏览器打开 |
| `--profile FILE` | 患者档案 JSON（Phase 2 个性化数据，可选）。模板见 `templates/patient-profile.json` |

### `mayo_classifier.py`

```bash
python scripts/mayo_classifier.py [--json FILE] [--bmi VAL] [--report] [-o FILE]
```

## 视觉设计原则（claude-design 风格）

HTML 模板遵循 `claude-design` skill 的设计原则，核心要素：

### 布局
- **单栏纸张**：`max-width: 840px`，居中白色纸面 + 圆角阴影
- **层级靠排版**：字号/字重/间距做层级，标题前 3px 竖条（`::before`），不靠卡片堆叠

### 用色克制
- 全文一个主色 teal（`#0d9488`）+ 状态色（红/橙/绿/靛蓝）
- 无渐变彩虹、无玻璃拟态、无大渐变背景
- 主分型横幅按分型使用对应的浅色渐变底（如情绪型=粉橙系）

### CSS 变量体系
```css
:root {
  --accent: #0d9488;       /* teal 主色 */
  --danger: #dc2626;       /* 高度倾向 */
  --warn: #d97706;         /* 中度倾向 */
  --ok: #16a34a;           /* 低度倾向 */
  --mono: 'SF Mono', Consolas, monospace;  /* 分数用等宽字体 */
}
```

### 数据可视化
- **分数条**：水平进度条，颜色按等级（红/橙/灰），等宽字体显示数值
- **雷达图**：原生 SVG，数据驱动，4 轴（上=情绪/右=大脑/下=代谢/左=肠道）

### 打印适配
- `@media print` 隐藏打印按钮，去掉阴影
- 单栏布局天然适合 PDF（840px → A4 宽度）

## 判型算法规则

```
每个分型 5 题，每题 1-5 分，总分范围 5-25。

≥ 18 分 → 高度倾向
14-17 分 → 中度倾向
< 14 分  → 低度倾向

混合型判定: 最高分与次高分差距 < 4 分 且 两者均 ≥ 14 分
```

## 测试方法

### ① 快速冒烟测试（30 秒）

验证算法+报告没坏：
```python
import sys; sys.path.insert(0, "scripts")
from mayo_classifier import classify, generate_md_report
r = classify({"brain":15,"gut":10,"emotion":20,"metabolism":13})
print(generate_md_report(r, patient_name="测试"))
```

### ② CLI 命令测试（1 分钟）

验证完整渲染管线：
```bash
python scripts/mayo_report.py --demo --name "测试" --bmi 27.3
```

### ③ 系统审计（2 分钟）

用审计脚本做 AST 分析+文档一致性检查：
```bash
python scripts/review_skill.py
```

### ④ 交互式问卷测试（5 分钟）

模拟真实用户体验：
```bash
python scripts/mayo_report.py --interactive --bmi 27.3
```

## 依赖

- Python 3.8+
- Microsoft Edge (Windows) — 自动检测 `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`
- 若未检测到 Edge，仅生成 HTML，提示手动打印为 PDF

## 参考文件

- `references/known-bugs-and-compliance.md` — 问题跟踪清单 + 合规红线 + review 方法论（修改代码前必读）
- `scripts/review_skill.py` — Skill 代码审计脚本：AST 静态分析 + 文档一致性检查 + 死代码检测
- `references/edge-headless-pdf.md` — Edge Headless PDF 生成技术细节
- `references/windows-edge-pdf.md` — Windows 环境下 Edge 路径检测
- `references/academic-citation-verification.md` — 学术引用核实流程（含梅奥文献核实案例）
- `references/acosta-camilleri-research.md` — Acosta/Camilleri 团队研究脉络（2015 奠基 → 2025 最新）
- `references/single-round-prompt.md` — **一轮生成提示词**：skill 知识浓缩为自包含 prompt，无脚本管线时直接驱动模型生成报告
- `references/user-acceptance-checklist.md` — **用户验收标准**：内容质量/专业深度/个性化/视觉/PDF/合规 6 维度核验清单

## 📈 升级路线图

### 目标

> 让分析报告**有理有据、更专业、体现个性化**，论文数据作为基石。

```
现状：通用分型分类器 + 通用建议 + 好看的皮
目标：有文献背书的分型 + 有科学机制的解读 + 有个体数据的建议 + 好看的皮
         (论文基石)          (P0文案)           (方案B数据管道)      (已完成)
```

### 文献基础（已完成）

论文库：`C:\Users\86176\Desktop\梅奥分析相关论文\`，17 篇全文（2015-2026），三级索引。

核心支撑论文：
| 论文 | 价值 |
|------|------|
| Acosta 2015, Gastroenterology | PCA 识别 4 维度，奠基性研究 |
| Acosta 2021, Obesity | 表型选药减重 15.9% vs 9.0%，验证表型有临床意义 |
| Acosta 2023, EClinicalMedicine | 表型定制干预 -7.4kg vs -4.3kg，验证表型定制更有效 |

### 分阶段计划

#### Phase 0：解读文案科学化（P0，✅ 已完成）

**目标**：分型解读从"通用套话"升级为"有科学机制支撑的专业描述"。

**改动范围**：仅 `mayo_report.py` 的 `interpretations` 字典 + HTML 模板新增"科学基础"板块。

**原则**：
- 论文机制是通用底座（对同分型所有人一样）
- 每个分型的解读补充该维度的生理机制（来自论文）
- 诚实标注边界：我们的工具是行为表型筛查，不是论文的客观生理测量

**验收标准**：✅ 情绪型解读已包含"心理因素通过干扰饱腹激素信号驱动非生理性进食（Acosta 2015 PCA 中解释 13% 变异）"，每个卡片底部显示科学机制说明（sci-note）

#### Phase 1：报告引用体系更新（P1，✅ 已完成）

**目标**：从只引 2015 一篇 → 引用 3 篇核心论文，分清"奠基"和"验证"。

**改动范围**：`mayo_report.py` 的 HTML 模板 footer 部分 + `mayo_classifier.py` 的 `generate_md_report()` 参考来源段。

**验收标准**：✅ 报告 footer 引用体系：
```
1. 奠基性研究：Acosta 2015, Gastroenterology
2. 表型选药验证：Acosta 2021, Obesity
3. 表型定制干预验证：Acosta 2023, EClinicalMedicine
4. 中国居民膳食指南 (2022)
```
并增加诚实声明："本工具是行为表型筛查，不等同于论文中的客观生理测量"

#### Phase 2：个性化数据管道（方案B，架构级，✅ 已完成）

**目标**：`generate_html()` 接受可选的 `patient_profile` 参数，将患者档案数据融入报告。

**已实现**：
- `generate_html()` 新增 `profile: Optional[Dict]` 参数
- 6 个数据块（全部可选）：weight_history、nutrition、behaviors、medical、compliance、strategies
- 3 个个性化板块：减重进展（进度条）、营养摄入分析（数据行+预警色）、分阶段策略（已完成项标✓）
- 解读卡片个性化注释：behaviors→情绪/大脑型，medical+compliance→代谢型
- 风险提示个性化：甲减用药监测、平台期应对、情绪健康
- `main()` 新增 `--profile` CLI 参数
- 无 profile 时 100% 向后兼容（通用报告不受影响）

**Profile 生成方式**：AI 从非结构化患者档案（任意格式 Markdown）直接提取 → JSON。不写解析器脚本（格式不固定=解析器必挂）。详见 `references/profile-from-unstructured-records.md`。

**验收标准**：✅ 李薇的报告自动展示"已减7.4kg（34.9%）""下午3:30高危时段""甲减史服药中""蛋白质52g偏低""Phase 1/2分阶段策略"等个性化内容。无 profile 时正确回退通用报告。

#### Phase 3：问卷题目校准（P2，改动中等，需谨慎）

**目标**：校准 20 题问卷，使其更好地映射论文中的客观生理指标。

**前提条件**：Phase 2 完成后再考虑，且需要积累足够多的真实患者数据来验证。

**风险**：改题目意味着已有评分数据需要重新校准，可能影响判型一致性。

**验收标准**：每个维度的题目与论文中的客观指标有明确映射关系文档。

### 优先级排序

| 顺序 | Phase | 改动量 | 见效速度 | 依赖 |
|:----:|:------:|:------:|:--------:|:----:|
| 1 | Phase 0（文案科学化） | 小 | 立竿见影 | 无 |
| 2 | Phase 1（引用更新） | 小 | 快 | 无 |
| 3 | Phase 2（个性化管道） | 大 | 中 | 论文库已有 |
| 4 | Phase 3（问卷校准） | 中 | 慢 | Phase 2 + 真实数据 |

### 不做什么（防走偏）

- ❌ 不用论文 PCA 权重给问卷维度加权（人群方差 ≠ 个体重要性）
- ❌ 不声称能预测药物反应（论文用客观测量，不是问卷）
- ❌ 不让问卷测量只有客观检测才能测的东西（胃排空、激素水平）
- ❌ 不在报告中推荐具体处方药（合规红线）
- `references/literature-landscape-and-download.md` — 文献全景（2015≠分型框架本身）+ PubMed/PMC 论文下载方法 + 论文库组织模式
- `references/content-personalization.md` — 医学报告内容个性化：避免"AI味"
- `references/profile-from-unstructured-records.md` — **患者档案→Profile JSON**：AI 作为非结构化→结构化解析层，6 个数据块字段说明，为什么不写解析器脚本
- `references/claude-design-integration.md` — claude-design skill 集成：用 Claude Design 原则从零设计报告
- `templates/patient-profile.json` — **Phase 2 患者档案 JSON 模板**：weight_history + nutrition + strategies 结构，配合 `--profile` 参数使用
- `references/science-based-interpretation.md` — **Phase 0/1 科学化解读文案**：如何把论文机制融入报告解读（含文案模板、sci-note 实现、3篇核心论文的关键数据）
- `references/acosta-2015-fulltext-summary.md` — Acosta 2015 论文全文摘要与关键发现（含下载方法）
- `references/test-data-generation.md` — **批量测试数据生成**：多样化患者画像矩阵设计 + 并行 subagent 生成模式 + 特殊案例差异化要点
- `templates/personalized-report-example.html` — 个性化报告样板（方向 A 验证版，基于真实患者档案）

## 视觉质量教训（来自用户反馈）

### 教训 1：手写 CSS 不够精致
> 用户说"怎么感觉不好看" → 根源：手写 HTML 模板不够精致
> 解决方案：采用 claude-design 设计原则重写 HTML 模板

**经验法则**：当涉及 HTML 报告生成时，优先复用已有的成熟渲染引擎而不是手写 CSS 模板。手写模板即使功能齐全，在留白、间距、渐变、阴影等细节上很容易被用户感知为"不够精致"。

### 教训 2：内容文案的"AI 味"
> 用户说"怎么一股 ai 味" → 根源：判型解读文案是固定模板，太生硬
> 解决方案：
>   1. 重写解读文案，去掉模板化套话
>   2. 融入患者档案中的个性化数据（甲减史、下午茶暴碳、做吃播破防等）
>   3. 参考真实医疗报告的口吻：具体、有温度、不泛泛而谈

**经验法则**：医学报告的"专业感"不仅来自视觉设计，更来自内容文本。通用模板文案（"您有一定程度的食物渴望倾向..."）会被用户一眼识别为 AI 生成。必须将患者档案中的具体信息融入报告文本，让每份报告读起来像是针对这个人的。

### 教训 3：学术引用必须核实
> 用户要求核实文献真实性 → 教训：医学报告中引用的学术文献必须能确认真实存在
> 解决方案：
>   1. 不确定时删除具体引用，改为"参考公开发表的研究框架"
>   2. 或让用户自己确认后提供准确信息
>   3. 绝不在医学/健康报告中编造文献引用
>   4. **发现用户提供的引用有误时（如年份错误），必须纠正**

**本案例核实结果：**
- 用户提供的引用：Acosta A, et al. Gastroenterology. **2019**
- 核实后的准确信息：**2015**（PMID 25486131，doi:10.1053/j.gastro.2014.11.020）
- 作者：Andres Acosta, Michael Camilleri（梅奥诊所胃肠病科）
- 团队持续产出至 2025 年，涵盖精准医学、基因型-表型结合、药物反应预测

**经验法则**：涉及健康/医学的报告，引用准确性是合规底线。宁可弱化引用，也不能编造。用户提供的引用信息可能有误，必须通过独立渠道核实。详见 `references/academic-citation-verification.md`。

### 教训 4：内容需要反映最新研究进展
> 用户询问"这块研究是否最近的进展" → 教训：医学报告应体现领域前沿性
> 解决方案：
>   1. 在报告中加入最新文献引用（2023-2025）
>   2. 提及"精准医学（Precision Medicine）"框架
>   3. 说明算法基于"表型定制（Phenotype-Tailored）"理念

**Acosta/Camilleri 团队最新研究（2023-2025）：**
- 2025: *Pharmacotherapy for Obesity: Recent Updates*
- 2025: *Genetic and physiological insights into satiation variability predict responses to obesity treatment*
- 2024: *Precision medicine for obesity: current evidence and insights for personalization of obesity pharmacotherapy*
- 2023: *Phenotype tailored lifestyle intervention on weight loss... proof-of-concept study*
- 2023: *Selection of Antiobesity Medications Based on Phenotypes Enhances Weight Loss*

**经验法则**：在报告中引用"奠基性文献（2015）+ 最新进展（2023-2025）"的组合，既体现历史根基又展示前沿性。详见 `references/academic-citation-verification.md`。

### 教训 5：新增维度必须贯穿全数据流（历史教训，已修复）
> 曾尝试新增"pharma 药物反应型"维度，但只改了 classify() 和 TYPE_INFO，忘了改 QUESTIONS/run_interactive/generate_md_report → 交互模式无法输入，报告评分表看不到 → 最终决定**砍掉该维度**，回到自洽的 4 维度。

**经验法则**：在已有评估体系中新增一个维度时，必须检查**完整数据流链路**的每个环节：
```
TYPE_INFO → QUESTIONS 题库 → run_interactive() → classify() → generate_md_report() 评分表 → 详细解读 → 策略建议
```
任何一环遗漏都会导致"文档声称支持但实际用不了"。与其维护一个半成品维度，不如砍掉保持自洽。

### 教训 6：医学报告不得直接推荐处方药（历史教训，已修复）
> 曾在 `_get_pharma_recommendation()` 中点名推荐司美格鲁肽/纳曲酮等处方药 → 合规风险 → 已随 pharma 维度一并删除。

**经验法则**：面向患者的健康/医学报告，药物相关内容只能写"建议咨询医生评估药物方案"，**绝不点名具体处方药**。分型→药物的映射未经监管批准，属于算法臆测。

### 教训 7：药物反应不能用自评问卷评估（方法论教训，pharma 维度被砍的深层原因）
> pharma 维度被砍掉不仅因为"半成品"，更根本的原因是**方法论上站不住脚**。

**问题分析**：
1. 问卷设计的那 5 道 pharma 题（"是否用过 GLP-1""用药后副作用"等），大多数人**根本没用过减重药物**，无法作答
2. 即使用过药的人，"药物反应"也是**主观回忆**，不是客观指标
3. Acosta/Camilleri 原文献中，药物反应预测基于**客观生理指标**（胃排空速率、饱腹感激素水平、基因型），不是自评问卷
4. 强行用问卷凑一个"药物反应型"，属于**方法论错配**——把需要客观检测的维度降级为主观打分

**经验法则**：在问卷型评估体系中新增维度时，先问：**这个维度的数据能否通过自评问卷获得？** 如果需要客观检测（血液指标、基因检测、胃肠功能测试），就不能用问卷凑。宁可不做，也不要做错。问卷能支撑的范围就是：主观感受 + 行为模式（大脑/肠道/情绪/代谢），不是药物反应。

### 教训 8：claude-design skill 可用于报告视觉升级
> 用户说"怎么感觉不好看" → 根源：手写 CSS 模板不够精致
> 解决方案：加载 `claude-design` skill（`skills/creative/claude-design/`），用它从零设计 HTML 报告

**发现**：claude-design skill 提供了一套成熟的设计原则（Anti-Slop Rules、克制用色、排版层级、数据诚实），可用来从零设计高质量 HTML 报告。用它的原则重新设计的报告与之前的手写模板风格明显不同：更克制、更专业。

**视觉升级工作流**（本次会话验证有效）：
1. 用真实数据手动写一份独立 HTML（`李薇_报告_claude_design.html`），让用户确认视觉满意
2. 将确认的 HTML 模板提取为 `generate_html()` 函数中的字符串模板（`HTML_TEMPLATE`）
3. 删除旧的渲染代码（本次完全移除了 sn-md-to-html-report 集成，从 1048 行降到 500 行）

**经验法则**：当用户对现有报告视觉不满意时，考虑加载 `claude-design` skill 并用它从零设计，而不是反复修补内置模板。先出独立 HTML 让用户确认，再模板化——避免在用户还没认可的视觉上浪费工程时间。详见 `references/claude-design-integration.md`。

### 教训 9：Edge Headless PDF 的三个坑

> 用户反馈"有被截断""每页有系统文件路径""最后一页有灰色背景" → 根源：Edge `--print-to-pdf` 默认行为 + CSS 打印优化缺失

**三个坑及修复**：

| 问题 | 根因 | 修复 |
|------|------|------|
| 每页页眉显示文件路径/日期 | Edge 默认输出页眉页脚 | 命令加 `--no-pdf-header-footer` |
| 卡片/表格跨页截断 | 无分页控制 CSS | `@media print` 加 `break-inside: avoid` |
| 最后一页大块灰色背景 | body 的 `--bg: #f4f5f7` + footer 的 `#fafbfc` 被打印 | `@media print` 里 body 和 footer 强制 `background: white !important` |

**完整打印优化 CSS**（`@media print` 块）：
```css
@media print {
  body { background: white !important; }
  .wrap { padding: 0 !important; max-width: none !important; }
  .paper { border-radius: 0 !important; }
  .footer { background: white !important; }
  .card, .verdict, .score-row, section { break-inside: avoid; page-break-inside: avoid; }
  /* 仅数据可视化元素强制保留颜色，其余元素不强制 */
  .verdict, .score-bar, .tag-high, .tag-mid, .tag-low, .bmi-note {
    -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;
  }
  @page { margin: 12mm; }
}
```

**经验法则**：
1. Edge `--print-to-pdf` **默认带页眉页脚**，必须加 `--no-pdf-header-footer`（或旧版 Edge 用 `--headless --disable-gpu` 之外额外传 `--print-to-pdf-no-header`）
2. `print-color-adjust: exact` **不要全局加**——会导致 body/footer 的灰色背景也被强制保留。只对需要颜色的数据可视化元素（横幅、分数条、标签）加
3. `@media print` 里必须把 body 和 footer 的背景色改为白色，否则屏幕上的灰底会出现在 PDF 里

### 教训 10：报告内容最大的问题是"通用模板"，不是视觉或算法

> 用户要求从专业角度分析报告内容 → 发现报告换了任何人看到的文案一模一样，患者档案中的具体信息一条都没用上

**问题诊断**：
| 档案里有 | 报告里 | 问题 |
|---------|--------|------|
| 已减 7.4kg（34.9%）、11 周趋势 | 没提 | 减重进展是核心信息 |
| 蛋白质 52g 偏低、纤维 12g 严重不足 | 没提 | 营养缺口完全丢失 |
| 甲减史服药中 | 没提 | 代谢型的重要背景 |
| 下午 3:30 情绪性进食高发 | 没提 | 具体触发时段 |
| 饮食日记已坚持 80% | 没提 | 已有好习惯被忽略 |
| "建议建立情绪日记" | 让她做已在做的事 | 建议与实际状态脱节 |

**根因**：当前 `generate_html()` 只接受 `result`（判型分数）和基础信息（姓名/BMI），不接收患者档案数据。报告内容是 `interpretations` 和 `strategies` 两个硬编码 dict，按 level 选择文案——换任何人都是同一句话。

**改进方向（已验证样板）**：
- 方向 A（轻量）：解读文案锚定到具体行为，策略建议标出已完成项（✓），新增减重进展和营养分析板块
- 方向 B（深度）：架构级升级，generate_html 接收 patient_profile（体重趋势、营养数据、运动情况、依从性），生成真正个性化的报告
- **顺序**：先做 A 验证内容策略（什么是个性化内容），再做 B 建数据管道
- 样板文件：`templates/personalized-report-example.html`

**经验法则**：一份报告的价值不在"判了什么型"，而在"**基于这个人的具体情况，下一步该做什么**"。如果换一个人来看报告，文案一模一样，说明内容失败——不管视觉多精致。医学报告的专业感 = 视觉 × 算法 × **内容个性化**，三者缺一不可。

### 教训 12：2015 论文是机制研究，不是分型框架本身

> 用户问"肥胖的梅奥分型依据就是这篇论文吗" → 答案：**不是**。2015 论文用 PCA 证明了肥胖存在不同维度，但命名表型（Hungry Brain 等）和临床分型工具是后续论文发展的。

**文献脉络**：
- 2015 Gastroenterology：机制研究（PCA 4 维度，解释 81% 变异）
- 2021 Obesity：按表型选药减重效果更好（PMID 33759389）
- 2023 EClinicalMedicine：按表型定制生活方式干预更有效（PMID 37007741）
- 2024-2025：精准医学综述

**经验法则**：报告中的文献引用应分层——奠基（2015）+ 分型框架验证（2021/2023）+ 最新进展（2024-2025）。不要只引一篇就声称"基于梅奥分型法"。详见 `references/literature-landscape-and-download.md`。

### 教训 14：非结构化数据→结构化，用 AI 不要写解析器

> 用户问"万一档案格式不固定怎么办" → 核心洞察：**写死规则的解析器一定会挂，但 AI 不挑格式**

**问题**：患者档案是自由格式的 Markdown（不同医生/模板/写法），需要提取结构化数据填入 profile JSON。写正则/关键词解析器？换个格式就挂。

**答案**：不写解析器。**AI 就是解析器**——每次生成报告时，读取非结构化档案，直接提取关键信息填入 JSON。这比写脚本更灵活、更健壮：
- 表格式 → 从表格提取
- 纯文字描述 → 从叙述提取
- 格式完全不规范 → 根据上下文推断

**关键设计**：profile 所有字段都可选——不同患者信息量不同，能提取到什么就填什么，缺的跳过。代码层面 `generate_html(profile=None)` 100% 向后兼容。

**经验法则**：当输入数据是非结构化的且格式不固定时，不要试图写解析器脚本——用 AI 做中间层（读取→理解→提取→结构化）。详见 `references/profile-from-unstructured-records.md`。

### 教训 15：论文下载——PMC PDF 直链不可用，但 E-utilities XML API 稳定

> 需要系统性下载 17 篇论文建立文献库

**验证过的下载链路**（按可靠性排序）：
1. `efetch.fcgi?db=pmc&id=PMC_ID&rettype=xml` — **最稳定**，拿全文 XML
2. 先用 `elink.fcgi` 查 PMID→PMC ID 映射
3. PMC PDF 直链（`/pmc/articles/PMCxxx/pdf/`）— **被反爬，不可用**
4. Europe PMC PDF（`?pdf=render`）— **不稳定，经常 500**
5. Unpaywall API — 可查 OA 状态，但 PDF 链接常指向 PMC 页面

**并行下载模式**：17 篇论文分 3 批（P1/P2/P3），每批一个 subagent 并行下载，4-5 分钟全部完成。

**经验法则**：用 NCBI E-utilities 的 `efetch db=pmc rettype=xml` 拿全文 XML 最可靠。同名作者（如 Acosta）需按标题关键词过滤掉不相关的论文（病理学/植物学等同名作者）。详见 `references/literature-landscape-and-download.md`。

> 用户切换到 glm-5.2 重新 review skill → 发现了多个当前会话遗漏的 bug

**发现的 bug**（当前会话自己改的代码，自己没发现）：
1. pharma 维度是半成品（classify 接受了但 QUESTIONS/run_interactive/report 没接入）
2. SKILL.md 文档自相矛盾（说 5 维度但只有 4 维度 20 题）
3. 两套 MD 函数看似重叠（实际是复用关系，判断有误——但值得验证）

**经验法则**：长会话中原始模型会产生"盲区"——自己写的代码自己 review 容易跳过。**切换到不同模型重新 review 是低成本高收益的事后检查**。review 时重点查：
- 文档声称的维度数/题数 vs 代码实际值
- 函数签名（接受什么参数）vs 调用处（传了什么参数）
- 是否有死代码（声明了但从未被调用的函数）

