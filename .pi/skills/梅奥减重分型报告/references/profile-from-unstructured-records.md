# 患者档案 → Profile JSON：AI 作为解析层

## 核心模式

```
任意格式的患者档案.md
      ↓
  AI 理解（读取非结构化 Markdown，提取关键信息）
      ↓
profile JSON（结构化）
      ↓
  generate_html(profile=...)（代码，格式固定）
      ↓
    报告
```

## 为什么不写解析器脚本

患者档案格式不固定——不同医生、不同模板、不同写法。硬编码解析器（正则/关键词匹配）一定会挂。

AI 是最合适的"非结构化→结构化"转换器：
- 表格式档案 → 从表格提取
- 纯文字描述 → 从叙述提取
- 零散记录 → 综合归纳
- 格式不规范 → 根据上下文推断

## 实际操作流程

```
用户：帮XX出一份报告，档案在 ~/hermes-patient-demo/患者档案_XX.md
AI：[读档案] → [提取profile] → [生成报告] → 给HTML+PDF
```

不需要用户提前准备 JSON，不需要固定档案格式。**AI 就是解析器**。

## Profile JSON 6 个数据块（全部可选）

| 数据块 | 字段 | 来源 | 对应报告板块 |
|--------|------|------|-------------|
| `weight_history` | initial/current/goal/week/trend_note | 档案减重目标+体重趋势 | 减重进展（进度条） |
| `nutrition` | calories/protein_g/fiber_g/water_ml + target + note | 档案营养摄入分析 | 营养摄入分析（数据行+预警色） |
| `behaviors` | food_diary/binge_time/binge_note/food_cue_trigger | 档案饮食实录+行为描述 | 解读卡片个性化注释 |
| `medical` | hypothyroidism/medication/notes | 档案病史 | 代谢型解读+风险提示 |
| `compliance` | score/weak_area/sleep_hours/sleep_note | 档案依从性评估 | 代谢型解读+风险提示 |
| `strategies` | [{phase, title, items, done}] | 档案策略建议 | 分阶段策略（已完成标✓） |

## 设计原则

- **所有字段可选**：缺哪个跳哪个，不影响通用报告
- **无 profile 时 100% 向后兼容**：`generate_html(profile=None)` 生成通用报告
- **behaviors/medical 按分型匹配**：情绪型卡片显示 binge_time/food_diary，代谢型显示 hypothyroidism/sleep_hours，大脑型显示 food_cue_trigger

## 个性化解读卡片的三层结构

```
┌─────────────────────────────┐
│ 😢 情绪进食型    [高度倾向]  │  ← 卡片头部
├─────────────────────────────┤
│ 科学机制（通用，来自论文）   │  ← interpretations[key][level]
│ "心理因素通过奖赏回路..."    │
├─────────────────────────────┤
│ 🟡 个性化注释（个体，来自profile） │  ← personal-note
│ "下午3:30是您的高危时段..."  │
├─────────────────────────────┤
│ 机制：PCA解释13%变异         │  ← sci-note
│ 来源：Acosta 2015            │
└─────────────────────────────┘
```

## 关键教训

**不要试图写脚本解析非结构化医疗档案**。格式不固定 = 解析器必挂。用 AI 做中间层，每次生成报告时读取档案直接提取 profile JSON。这是最灵活、最健壮的方案。
