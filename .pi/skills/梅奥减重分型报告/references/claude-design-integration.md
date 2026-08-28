# claude-design 集成：用 Claude Design 原则从零设计报告

## 背景

用户在官方文档看到 "Claude Design" skill，在本地找不到。实际已在 `skills/creative/claude-design/` 下，
名字是 `claude-design`（非 "Claude Designz"）。分类在 `creative/` 子目录下，不在根目录，所以容易漏掉。

## 渲染引擎选择（历史 → 现状）

**现状**：sn-md-to-html-report 集成已完全移除，claude-design 风格是唯一的渲染引擎。

**历史决策过程**：
1. 初版：手写 CSS 模板 → 用户说"不好看"
2. 中期：集成 sn-md-to-html-report（毛玻璃目录+进度条） → 效果不错但管线复杂（1048行）
3. 最终：用 claude-design 原则从零重写 `generate_html()` → 删除 sn 集成 → 500行

**选择 claude-design 而非 sn 的理由**：
- claude-design 是**设计原则**（Anti-Slop Rules、克制用色），不是具体的 CSS 组件库
- 医学报告是单栏打印场景，不需要 sn 的双栏目录导航
- 单管线更易维护，无需跨 skill 调用 `render_report.py`

## claude-design 的核心设计原则（在本项目中的实际应用）

### 1. 克制用色
- 全文只有一个主色（teal `#0d9488`）+ 分型状态色（红/橙/绿）
- 不用渐变彩虹、不大面积渐变背景

### 2. 排版做层级
- 不靠卡片堆叠做层级
- 用字号 / 字重 / 间距和标题左侧 3px 竖条来做层级区分

### 3. 反 AI 审美（Anti-Slop Rules）
claude-design 内置了明确的"反 AI 审美"清单，本报告遵循了：
- 无玻璃拟态（glassmorphism）
- 无大渐变背景
- 无装饰性 emoji 满天飞
- 无假数据仪表盘
- 无通用 SaaS 卡片网格

### 4. 数据诚实
- 雷达图和分数条是真实数据驱动的 SVG，不是装饰性图表

### 5. 打印优先
- 840px 单栏纸面
- `@media print` 干净处理（隐藏 `.no-print` 元素、去阴影）
- PDF 体积小（661KB / 2 页）

## 本项目的 claude-design 实践产物

路径：`桌面/李薇_报告_claude_design.html`（14KB）+ `.pdf`（661KB）

### 关键设计决策

| 决策 | 理由 |
|------|------|
| 单栏 840px | 医学报告优先打印，不需要双栏目录导航 |
| 分数条而非表格 | 水平进度条比数字表格更直观 |
| 原生 SVG 雷达图 | 数据驱动，无外部依赖 |
| 标题左侧 3px 竖条 | claude-design 风格的层级标识，替代 emoji 前缀 |
| 暖色渐变横幅（主分型） | 唯一允许的渐变，用于突出核心结论 |

### ✅ claude-design 已集成到 generate_html()

`generate_html()` 函数（`mayo_report.py`）已完全采用 claude-design 风格模板。
接受 `classify()` 的 `result` dict 作为输入，自动生成 claude-design 风格的 HTML。
原来的 sn 引擎集成（`generate_md_with_radar`、`run_sn_workflow`、`--use-sn-engine`）已全部删除。
