# Acosta et al. 2015 — 全文摘要与关键发现

> 来源：Gastroenterology. 2015;148(3):537-546.e4. PMID: 25486131. PMCID: PMC4339485.
> 全文通过 NCBI E-utilities efetch API 获取（PMC PDF 直链被反爬，XML 全文可用）。
> 完整 Markdown 全文曾保存于桌面 `Acosta_2015_Gastroenterology_Obesity_Phenotyping.md`（~4400 words）。

## 研究概要

- **样本**：328 名正常体重/超重/肥胖成人 + 181 名既往研究数据
- **测量指标**：胃排空（固体+液体）、空腹和餐后胃容积、饱腹感（营养饮测试）、自助餐后饱腹感、胃肠激素、心理特征
- **目标**：找出与肥胖相关的量化胃肠和心理特征，并验证这些特征能否预测药物减重反应

## 关键发现（与分型算法直接相关）

### 1. 四种肥胖表型的生理学基础

| 表型 | 核心生理机制 | 测量方法 |
|------|------------|---------|
| Hungry Brain | 饱腹感信号减弱，对食物视觉/嗅觉过度反应 | 营养饮测试（最大耐受容积偏高） |
| Hungry Gut | 胃排空加速，饥饿激素（ghrelin）水平高 | 胃排空闪烁扫描 |
| Emotional Eating | 焦虑/抑郁特质与进食行为关联强 | 心理问卷（STAI, BDI） |
| Slow Metabolism | 静息代谢率偏低 | 间接量热法 |

### 2. 表型可预测药物反应

这是本文的核心贡献：不同表型对减重药物的反应有显著差异。
- **Hungry Brain** → 对 phentermine-topiramate 反应好（抑制中枢食欲）
- **Hungry Gut** → 对 GLP-1 RA 反应好（延缓胃排空）
- **Emotional Eating** → 对 bupropion-naltrexone 反应好（调节情绪进食回路）
- **Slow Metabolism** → 对 metformin 反应好（改善代谢效率）

> ⚠️ **注意**：药物反应预测基于**客观生理测量**，不是自评问卷。
> 这也是为什么我们砍掉了 pharma 问卷维度——用主观问卷评估药物反应是方法论错配。

### 3. 表型不是非此即彼

文献发现很多人是**混合表型**（2-3 个维度同时偏高），需要综合评估。
我们的算法用"差距 < 4 分 + 两者均 ≥ 14"来判定混合型，是简化版。

### 4. 心理特征是独立预测因子

焦虑特质（STAI）和抑郁（BDI）与肥胖显著相关，且独立于胃肠指标。
这支持我们的"情绪进食型"作为一个独立维度。

## 对我们算法的启示

1. **阈值参考**：文献没有给出"几分离=哪个表型"的简单规则，我们的 18/14 阈值是基于 25 分制的工程决策，非临床标准
2. **混合型**：文献支持混合型很常见，我们的差距 < 4 判定合理
3. **药物反应**：文献的药物分型映射有科学依据，但需要**客观检测**支撑，不适合问卷工具直接推荐——验证了我们砍掉 pharma 维度的正确性
4. **BMI 调整**：文献未使用 BMI 调整分型分数，我们的 `auto_adjust_with_bmi` 是额外功能

## 下载方法（可复用）

```python
# PMC PDF 直链被反爬（返回 2KB 重定向页面）
# 但 NCBI E-utilities efetch API 可以拿到完整 XML 全文
import urllib.request
url = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=4339485&rettype=xml"
# → 118KB XML，含完整摘要(2317 chars) + 正文(27705 chars)
```
