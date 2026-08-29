# Docker 迁移清单（Linux 容器化时必读）

现状：本服务在 Windows 上开发运行，有两处 Windows 硬依赖和一处字体依赖。
迁移到 Linux/Docker 容器前逐项核对，全部有明确的替代路径。

## 1. Edge headless 打印（render_html_pdf）——硬依赖，需替换

- 位置：`src/html-pdf-tool.ts:25-32`（`EDGE_CANDIDATES` 硬编码两个 Windows Program Files 路径）。
- Linux 表现：`findEdge` 返回 null → 工具直接返回 isError（无降级产物），功能不可用。
- 替代方案：项目已装 playwright（browser-tools 用其 chromium）。容器内装 chromium 依赖后，
  把打印链路改为 `page.pdf()`（`page.goto(fileUrl)` + `page.pdf({ printBackground: true })`），
  打印参数语义与 Edge `--print-to-pdf` 等价。
- 实施建议：在 `html-pdf-tool.ts` 内做后端探测——有 Edge 用 Edge（本地 Windows 开发不变），
  否则走 playwright 分支（容器）。避免动浏览器三件套的常驻 Context（打印用一次性页面即可）。

## 2. PowerPoint COM 预览导出（render_pptx_code 视觉自检）——软依赖，需替换

- 位置：`src/render-pptx-code-tool.ts:89-151`（`spawn("powershell")` + `New-Object -ComObject PowerPoint.Application`）。
- Linux 表现：spawn powershell 报错 → catch 后**优雅降级**为无预览纯文本结果，PPT 生成主链路不受影响，
  但失去视觉自检闭环（敦煌式 v1→v4 迭代质量机制）。
- 替代方案：容器内装 LibreOffice，用 `soffice --headless --convert-to pdf <file>.pptx` 转 PDF
  （串行互斥同现有 COM 语义；COM 不耐并发，soffice 同样建议串行），再用 pdftoppm（poppler-utils）出 PNG。
- 版式注：LibreOffice 渲染与 PowerPoint 有像素级差异，自检预览够用（看遮挡/溢出，不看像素完美）。

## 3. 中文字体（generate_report 的 pdfkit）——需装包

- 位置：`src/report-tools.ts:144-149`（`pickChineseFont` 注册系统 simhei.ttf / msyh.ttc，找不到则中文乱码）。
- 替代方案：容器装 `fonts-noto-cjk`，把候选列表加上
  `/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc`（优先级排在 Windows 路径前或做平台探测）。
- docx 不嵌字体（打开时用查看器字体渲染）不受影响；但第 2 条的 LibreOffice 预览渲染需要字体，Noto 一并解决。

## 4. Python 执行能力——独立议题，届时不顺手做

- 现状：文档处理全链路纯 JS（docx/exceljs/mammoth/pdf-parse/pdfkit/pptxgenjs），无 Python 依赖。
- 若未来需要（如 xlsx 公式重算这类 JS 库短板），推荐形态：容器内 python3 + **预置脚本白名单工具**
  （模型只能调工具+参数，不能执行任意代码），或对齐 ChatGPT-work 模式做每任务一次性容器。
- 红线：不做模型可直接写任意 Python 的通用执行工具——会打破本产品"无 bash 攻击面"的安全模型。

## 5. 其他迁移注意

- `node:22+`（node:vm / zstd 等）；`npm ci` 后无需构建步骤（tsx 直接跑 TS）。
- uploads/ outputs/ .pi-sessions/ .pi-users.json 都是运行时状态目录，挂卷持久化，
  否则容器重建丢用户与会话。
- 技能全局发现范围含 `~/.agents/skills`（agentDir），容器内确保该目录可控（只放产品技能），
  或依赖 BLOCKED_SKILLS/disabled 名单过滤。
