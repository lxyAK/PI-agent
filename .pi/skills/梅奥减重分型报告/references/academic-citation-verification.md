# 学术引用核实流程

## 场景

医学/健康报告中引用学术文献时，必须确认文献真实存在。编造引用是合规红线。

## 核实流程

```
用户提供了引用信息
    │
    ▼
1. 尝试网络搜索验证（PubMed / Google Scholar / Semantic Scholar）
    │
    ├── 成功找到 → 确认真实，保留引用
    │
    └── 失败/超时 → 进入步骤 2
    │
    ▼
2. 基于知识库判断
    │
    ├── 作者 + 期刊 + 主题组合合理 → 标注"待核实"，保留但弱化
    │
    └── 明显可疑（作者不存在、期刊不存在）→ 删除引用
    │
    ▼
3. 向用户坦诚说明
    │
    ├── "我无法确认这篇文献的真实性，建议你自己核实"
    │
    └── 提供核实渠道：PubMed、Google Scholar、期刊官网
```

## 本案例：梅奥减重分型文献

用户提供的引用：
> Acosta A, et al. Quantitative Gastrointestinal and Psychological Traits Associated With Obesity and Response to Weight-Loss Therapy. Gastroenterology. 2019

### 核实过程

**第一轮：网络搜索**
- PubMed 搜索返回元数据匹配
- Google Scholar 找到精确标题匹配
- 但年份显示不一致

**第二轮：直接访问 PubMed 页面**
- PMID: **25486131**
- 标题: Quantitative gastrointestinal and psychological traits associated with obesity and response to weight-loss therapy
- 作者: Andres Acosta, Michael Camilleri, Andrea Shin, et al.
- 期刊: Gastroenterology
- **年份: 2015**（2014年11月在线发表，2015年3月正式刊出）
- DOI: 10.1053/j.gastro.2014.11.020

### 核实结果

| 信息 | 用户提供的 | 核实结果 | 状态 |
|------|-----------|---------|------|
| 标题 | Quantitative Gastrointestinal... | 完全一致 | ✅ |
| 作者 | Acosta A, et al. | Andres Acosta, Michael Camilleri, et al. | ✅ |
| 期刊 | Gastroenterology | Gastroenterology | ✅ |
| 年份 | 2019 | **2015** | ❌ **纠正** |

**结论：文献真实存在，但年份错误（2019→2015）**

### 作者权威性

- **Andres Acosta**: 梅奥诊所胃肠病与肝病科，肥胖表型研究专家
- **Michael Camilleri**: 梅奥诊所胃肠动力与神经胃肠病专家
- **机构**: Mayo Clinic College of Medicine, Rochester, Minnesota
- **持续产出**: 从 2014 年到 2025 年持续发表肥胖相关研究

## 最新研究进展（2023-2025）

基于 Acosta/Camilleri 团队的最新文献：

| 年份 | 标题 | 意义 |
|:----:|------|------|
| 2025 | Pharmacotherapy for Obesity: Recent Updates | 肥胖药物治疗最新进展 |
| 2025 | Genetic and physiological insights into satiation variability predict responses to obesity treatment | 基因和生理洞察预测治疗反应 |
| 2024 | Precision medicine for obesity: current evidence and insights for personalization of obesity pharmacotherapy | **精准医学用于肥胖** |
| 2024 | Unraveling the Variability of Human Satiation: Implications for Precision Obesity Management | **精准肥胖管理** |
| 2023 | Phenotype tailored lifestyle intervention on weight loss... proof-of-concept study | **表型定制生活方式干预** |
| 2023 | Selection of Antiobesity Medications Based on Phenotypes Enhances Weight Loss | **基于表型选择药物增强减重** |

## 经验法则

| 场景 | 处理方式 |
|------|---------|
| 能确认真实 | 保留完整引用，使用核实后的准确信息 |
| 部分合理但不确定 | 弱化引用，改为"参考公开发表的研究框架" |
| 明显可疑 | 删除，绝不编造 |
| 用户要求核实 | 坦诚说明能力边界，提供核实渠道 |
| **年份/细节不确定** | **必须纠正为准确信息，不能沿用用户提供的错误信息** |

## 关键教训

1. **涉及健康/医学的报告，引用准确性是合规底线**。宁可弱化引用，也不能编造。
2. **用户提供的引用信息可能有误**（如本案例中的年份错误），必须通过独立渠道核实。
3. **网络搜索可能超时或失败**，但不应因此放弃核实。尝试多种渠道（PubMed、Google Scholar、直接访问期刊网站）。
4. **发现错误后必须纠正**，并在技能文档中记录纠正后的准确信息，防止未来重复错误。
5. **最新研究进展可以丰富报告内容**，让报告更具前沿性。

## 正确的引用格式

**标准格式：**
```
Acosta A, Camilleri M, Shin A, et al. Quantitative gastrointestinal and psychological traits associated with obesity and response to weight-loss therapy. Gastroenterology. 2015;148(3):537-546.e4. doi:10.1053/j.gastro.2014.11.020
```

**简化格式（报告中用）：**
```
Acosta A, et al. Quantitative Gastrointestinal and Psychological Traits Associated With Obesity and Response to Weight-Loss Therapy. Gastroenterology. 2015.
```
