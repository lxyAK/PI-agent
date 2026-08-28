---
name: pptx
description: 用 render_pptx_code 工具写 pptxgenjs 代码生成高质量 PPT 的完整方法：设计纪律、调色板系统、代码骨架范式、视觉手法词汇表、图片工作流、图表/表格硬规则与自检清单。凡用 render_pptx_code 生成 PPT 前必读本技能。
---

# pptx：高质量 PPT 生成指南

## 契约（必须遵守）

render_pptx_code 的 code 参数里：全局已提供 `PptxGenJS` 和 `loadImage(素材名)`，**没有** require/process/fs/网络。写法：

```js
const pptx = new PptxGenJS();
pptx.layout = "LAYOUT_16x9";          // 画布 10 × 5.625 英寸，坐标单位英寸
// …逐页布局…
save(pptx);                            // 最后必须调用，否则报错
```

- 执行报错会原文返回：读报错、改代码、重试，不要放弃或改口说做不了。
- 图片：沙箱不能联网，但 `loadImage("xxx.jpg")`（xxx 为 fetch_image 保存的文件名）返回嵌入数据，
  供 `addImage({ data: loadImage("xxx.jpg"), ... })` 使用——图片必须先经 search_images → fetch_image 落库。

## 设计纪律（写代码之前）

1. **先陈述设计思路再动笔**：主题是什么气质（庄重/活泼/科技/人文）？据此选 3-5 色调色板，不要无脑默认蓝紫。
2. **调色板贴主题**：商务汇报可用藏青金；文化历史用大地色系（如墨褐/土红/石绿/沙金/米白）；科技用深底+亮青。选定后全篇只用这套色。
3. **代码骨架必须组件化**（全篇一致性的来源，参考范式）：

```js
const C = { ink: "2B1D14", terra: "A2492F", gold: "C9A24B", cream: "F7F1E5", gray: "6B5B4C" }; // 调色板集中管理
const F = "Microsoft YaHei";
function addHeader(s, eyebrow, title) { /* 金色短线 + 眉题小字 + 大标题，全篇复用 */ }
function addBullets(s, items, o) { /* 小色块 + 加粗引导词 + 正文混排 */ }
function contentSlide(o) { /* 标准内容页：左文右图/图区 */ }
```

先写 helper，再逐页组合——**绝不逐页手写重复样式**。

## 视觉手法词汇表（刻意使用，别只会白底黑字标题+要点）

- **几何**：斜切分区代替水平线；不对称双栏（30/70、40/60）；角落三角/圆形色块；形状叠压出层次
- **边框**：单侧粗色条（10-20pt 只在左边或顶边）；标题下 3-5pt 下划线色条；角括号代替四边框
- **字体**：极端字号对比（48-72 主标题 vs 11-13 正文）；眉题（eyebrow）小字加大字距 `charSpacing: 2`；关键数字超大号（40+）；数据用等宽感排版
- **图表**：单色系+一个强调色高亮关键数据；用横向条形图；去网格线；数据标签直接标在元素上；图例能省则省
- **版式**：图文页**双栏优先**（40/60），图表/表格**绝不**与文字垂直堆叠在一列；侧边窄栏（20-30% 宽）放导航/引言；模块化网格（2×3、3×3）
- **背景**：整块色域占 40-60%；深浅双色分割背景（对角或垂直）；大面积留白也是设计

## 版式配方

1. **封面**：全幅色块或主题图区（可后期加图，先留位）+ 左侧/中央大标题 44-52 + 眉题英文/编号小字 + 副标题 16-18
2. **目录**：双列网格，每项 = 大号编号（主色）+ 标题 + 一行小注
3. **章节过渡页**：超大编号（60+）+ 章节名，大量留白，背景换深色制造节奏
4. **要点页**：addHeader + bullets（`lineSpacingMultiple: 1.2`，每条 ≤18 字，≤6 条）
5. **数据页**：双栏——左要点右 `addChart(pptx.ChartType.bar, data, opts)`；或 KPI 卡片排：浅色圆角矩形（`pptx.shapes.ROUNDED_RECTANGLE`）+ 大数字 + 小标签，3-4 个一排
6. **表格页**：`addTable(rows, { border: { pt: 0.5, color: "DDDDDD" }, fontSize: 12, colW: [...] })`，表头行加粗填充浅灰
7. **结尾页**：深色背景 + 一句话结论居中 + 眉题呼应封面

细节增味：页码（右下小字）、图注（图下 9 号灰字）、页脚机构名。中文字体统一 `fontFace: F`。

## 图片工作流（配真实图片，观感的最大来源）

1. **搜**：`search_images(query)` 搜 Wikimedia Commons（英文关键词命中率高，如 "Mogao Caves mural"）；
2. **挑**：按返回的尺寸/许可/文件名初筛 3-6 张（封面 1 大图 + 各章节 1-2 张），分辨率优先挑大的；
3. **下**：`fetch_image(直链)` 下载——返回的预览图务必看一眼：确认是想要的画面、没有水印错乱再采用；
4. **嵌**：代码里 `addImage({ data: loadImage("xxx.jpg"), x, y, w, h, sizing: { type: "cover", w, h } })`。

图片手法：

- **白边相框**：图片下方/外圈垫一个白色矩形（比图大 0.06-0.12）+ 阴影，立刻显精致：
  `slide.addShape(pptx.shapes.RECTANGLE, { x: x-0.06, y: y-0.06, w: w+0.12, h: h+0.12, fill: { color: "FFFFFF" }, shadow: { type: "outer", blur: 8, offset: 2, angle: 45, color: "000000", opacity: 0.25 } })`
- **图注**：图下 8-9 号灰字写内容说明 + 来源（Wikimedia Commons / 作者），专业感来源之一
- **全幅封面**：图铺满整页（`sizing: { type: "cover", w: 10, h: 5.625 }`）+ 深色半透明遮罩
  （`addShape(..., { fill: { color: "000000" }, transparency: 20-35 })`）+ 白字标题
- **左文右图**：文 40% 图 60%，图用 cover 裁剪对齐

## 图表与表格硬规则（违反会出丑）

**图表**：

- 柱状/条形/折线图必须给两个轴标题：`showCatAxisTitle: true, catAxisTitle: "…"` + `showValAxisTitle: true, valAxisTitle: "…"`；饼图不需要轴标题
- 单系列用单一 `chartColors`（如 `["C9A24B"]`）并 `showLegend: false`；多系列才一系一色并配图例
- 时间序列粒度：<30 天按日、1 年内按月、跨年按年；只做出 1 个数据点 = 聚合方式错了
- 散点图数据格式特殊：第一系列的 values 放全部 X 值，后续系列各放自己的 Y 值
- 饼图：labels 放全部分类 + values 对应值，`showPercent: true`，`legendPos: "r"`
- 轴标签拥挤：`valAxisMajorUnit` 拉大刻度间隔、`catAxisLabelRotate: 45` 旋转类目；计数/金额从 `valAxisMinVal: 0` 起，集中区间可贴近最小值放大变化幅度

**表格**：

- 表头行用行级 options 上底色白字：`[{ text: "列名", options: { fill: { color: C.ink }, color: "FFFFFF", bold: true } }, …]`
- `colW` 数组逐列控宽、`rowH` 控行高；行多时偶数行浅底做斑马纹
- 超过约 10 行宁可拆两页或改图表，不要缩字号硬塞

## 提交前自检清单（过一遍代码再提交）

1. 每页一个观点？同层级字号一致？全篇只用调色板 C 里的色？
2. 图表轴标题/图例/粒度规则都遵守了？所有颜色无 `#`？
3. 图表/表格页是双栏或整页，没有压在文字下面堆叠？
4. `save(pptx)` 已调用？

## 渲染预览自检（交付前的必经关卡，比代码自检更重要）

render_pptx_code 成功后会返回每页的渲染预览图——**必须逐页看**，重点：

1. **文字遮挡**：图片/形状压住文字（最常见；图片区与文字区坐标必须互斥，先划网格再放元素）；
2. **文字溢出**：文本超出形状/页面边界；中文太长宁可缩字号（最低 11）或精简文案；
3. **对比度**：深底用浅字、浅底用深字，灰字只用于辅助信息；
4. **对齐间距**：元素贴网格、页边距一致、图片不变形。

发现问题 → 改代码 → 重新生成 → 再看预览，最多迭代 2 轮；确认全部页面干净后才向用户交付（贴下载地址）。
不要跳过预览直接交付，也不要因小瑕疵无限重做。

## 常见坑

- 坐标越界：x+w ≤ 10、y+h ≤ 5.625，页脚元素 y ≥ 5.2
- loadImage 只接受 fetch_image 返回的文件名；素材不存在/格式不对会报错，按报错换名或重新下载
- addText 多段样式用数组：`addText([{ text: "引导词", options: { bold: true, color: C.terra } }, { text: " 正文", options: { color: C.ink } }], {...})`
- addChart 数据格式：`[{ name: "系列名", labels: ["类1","类2"], values: [1,2] }]`
- addShape 圆角矩形是 `pptx.shapes.ROUNDED_RECTANGLE`；阴影 `shadow: { type: "outer", blur: 8, offset: 2, angle: 45, color: "000000", opacity: 0.25 }`
- 颜色格式 `"RRGGBB"`，**绝不带 `#` 前缀**——带 # 会生成损坏文件；透明度用 `transparency: 0-100`
