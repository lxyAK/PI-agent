---
name: docx
description: 用 render_docx_code 工具写 docx-js 代码生成高质量 Word 文档的完整方法：中文排版纪律、常量集中与 helper 范式、表格/图片硬规则、结构自检清单。凡用 render_docx_code 生成 Word 前必读本技能。
---

# docx 技能：代码生成高质量 Word 文档

## 定位与分工

- `generate_report(format:"docx")`：结构化参数（content 按行成段），简单报告够用。
- `render_docx_code`：本技能的对象——模型写 docx-js 代码，自由控制封面、页眉页脚、
  编号、表格样式、配图，产出正式公文/报告级文档。

## 沙箱环境（先知道边界）

- 全局已展开 docx 库全部 API：`Document / Paragraph / TextRun / Table / TableRow / TableCell /
  Header / Footer / PageNumber / ImageRun / HeadingLevel / AlignmentType / WidthType /
  BorderStyle / ShadingType / convertMillimetersToTwip` 等，直接用，不需要 require。
- `loadImage("文件名")` 读取 fetch_image 下载的素材，返回 `{ type, data }`，展开进 ImageRun。
- 没有 require/process/fs/网络；构建完 `const doc = new Document({...})` 后必须 `save(doc)`。
- 报错会原样返回：读错误信息、修代码、重试，不要放弃或降级成纯文本。

## 排版纪律（中文正式文档）

先陈述设计思路（一两句话：文档类型、结构、字体方案），再写代码。

1. **页面**：A4 纵向，页边距上下 25mm、左右 28mm（`convertMillimetersToTwip` 换算）。
2. **字体族**：正文宋体（SimSun）+ 西文 Times New Roman；标题黑体（SimHei）。
   一个文档最多两个字体族，禁止再引入第三种。
3. **字号层级**（size 单位是**半磅**，24 = 12pt，这是本库最大坑）：
   - 文档大标题：黑体 32（16pt，二号）居中，段后 240
   - 一级标题：黑体 28（14pt，四号）加粗，段前 240 段后 120
   - 二级标题：黑体 24（12pt，小四）加粗
   - 正文：宋体 24（12pt，小四），行距 1.5 倍（`spacing: { line: 360 }`，240 为单倍）
   - 图注/表注：宋体 18（9pt）灰色居中
4. **标题用语义层级**：`HeadingLevel.HEADING_1/2` 配合 styles 统一定义样式，
   层级连续不跳级（H1 下才允许 H2）。
5. **页眉页脚**：页眉放文档名（小字、下边框线），页脚居中放页码
   `new TextRun({ children: [PageNumber.CURRENT] })`。
6. **颜色克制**：正文黑，强调色最多一个（深蓝 1F4E79 这类），表头底纹用浅灰 E7E6E6 或强调色的浅阶。

## 代码骨架范式（helper 组件化）

```js
// 排版常量集中管理——全文字号/字体/颜色只在这里出现一次
const C = { line: 360, h1Size: 28, noteSize: 18, accent: "1F4E79", gray: "666666", headerFill: "E7E6E6" };

const h1 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_1,
  spacing: { before: 240, after: 120 },
  children: [new TextRun({ text: t, bold: true, size: C.h1Size, font: "SimHei" })] });
const h2 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2,
  children: [new TextRun({ text: t, bold: true, size: 24, font: "SimHei" })] });
const para = (t) => new Paragraph({ spacing: { line: C.line }, children: [new TextRun({ text: t })] });
const bullet = (t) => new Paragraph({ bullet: { level: 0 }, spacing: { line: C.line },
  children: [new TextRun({ text: t })] });
const caption = (t) => new Paragraph({ alignment: AlignmentType.CENTER,
  children: [new TextRun({ text: t, size: C.noteSize, color: C.gray })] });

/** 数据表：表头底纹 + 百分比列宽（widths 数组之和必须为 100） */
function dataTable(headers, rows, widths) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: widths, // 可省略，交给 Word 自适应；给定时数量必须等于列数
    rows: [
      new TableRow({
        tableHeader: true,
        children: headers.map((h, i) => new TableCell({
          shading: { fill: C.headerFill },
          width: { size: widths?.[i] ?? Math.floor(100 / headers.length), type: WidthType.PERCENTAGE },
          children: [new Paragraph({ children: [new TextRun({ text: String(h), bold: true })] })],
        })),
      }),
      ...rows.map((r) => new TableRow({
        children: r.map((cell) => new TableCell({
          children: [new Paragraph({ children: [new TextRun({ text: String(cell) })] })],
        })),
      })),
    ],
  });
}

/** 配图：素材必须先 fetch_image 下载；宽高单位是像素，按版心宽度（约 450-600px）内取整 */
function figure(name, width, height, cap) {
  return [
    new Paragraph({ alignment: AlignmentType.CENTER,
      children: [new ImageRun({ ...loadImage(name), transformation: { width, height } })] }),
    ...(cap ? [caption(cap)] : []),
  ];
}
```

组装：`const doc = new Document({ styles: { default: { document: { run: { font: "SimSun", size: 24 } } } }, sections: [...] })`——默认样式宋体小四全文生效，helper 只覆盖差异。
sections 结构：`[{ properties: { page: { margin: {...} } }, headers: { default: new Header({...}) }, footers: { default: new Footer({...}) }, children: [...] }]`。
段落、表格、图片数组用 `.flat()` 展开进 children。表格后跟一个空段（`new Paragraph("")`)隔开，避免两表粘连。

## 硬规则（易错点）

- **size 单位半磅**：写 24 想成 12pt；写 240 想成 120pt 就是事故。
- **spacing.line 单位 1/240 行**：单倍 240、1.5 倍 360、双倍 480。
- **columnWidths 与列数一致**，百分比 width 之和 100。
- **ImageRun 必带 transformation**（像素），缺了文档打不开；`...loadImage(name)` 展开拿 type 和 data。
- 中文字体名用英文注册名（SimSun/SimHei/Microsoft YaHei），别用中文名。
- 封面大标题不要用 heading 语义（会进目录），直接普通段落加大字号居中。

## 提交前自检清单（过一遍代码再提交）

1. 字号/字体/颜色是否全部来自 C 常量，无裸数字散落。
2. 标题层级连续（H1→H2），无跳级；正文行距统一 360。
3. 每个表格：columnWidths 数量=列数、表头有底纹加粗、数字列右对齐可选但保持一致。
4. 每张图：有 transformation 尺寸、有图注（来源）、宽度未超版心。
5. 页眉文档名、页脚页码就位；A4 页边距已设置。
6. `save(doc)` 已调用；代码无 require/process/fs 字样。

（Word 是流式文档，无需视觉预览自检；以上结构清单即交付关卡。）
