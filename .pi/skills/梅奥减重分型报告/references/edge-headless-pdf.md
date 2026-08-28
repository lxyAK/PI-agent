# HTML → PDF 转换：Windows Edge Headless 方案

在 Windows 上，Microsoft Edge 的 headless 模式提供了最可靠、零额外依赖的 HTML → PDF 转换方式。

## 一句话用法

```bash
msedge.exe --headless --disable-gpu --print-to-pdf=输出.pdf 输入.html
```

## Edge 路径自动检测（Python）

```python
import os, subprocess

def find_edge() -> str | None:
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    for p in candidates:
        if os.path.isfile(p):
            return p
    try:
        r = subprocess.run(["where", "msedge"], capture_output=True, text=True, timeout=5)
        if r.returncode == 0 and r.stdout.strip():
            return r.stdout.strip().split("\n")[0]
    except: pass
    return None
```

## 完整函数

```python
def html_to_pdf(html_path: str, pdf_path: str, edge_path: str | None = None) -> bool:
    if not edge_path:
        edge_path = find_edge()
    if not edge_path:
        print("❌ 未找到 Edge，跳过 PDF 生成。可改用手动打印。")
        return False
    cmd = [
        edge_path,
        "--headless",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        f"--print-to-pdf={os.path.abspath(pdf_path)}",
        os.path.abspath(html_path),
    ]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        if r.returncode == 0 and os.path.isfile(pdf_path):
            print(f"✅ PDF 生成成功 ({os.path.getsize(pdf_path)/1024:.0f} KB)")
            return True
        else:
            print(f"⚠️ Edge 返回异常 ({r.returncode})")
            return False
    except subprocess.TimeoutExpired:
        print("⏱️ PDF 超时")
        return False
```

## 优点

- **零额外安装**：Edge 是 Windows 预装组件
- **渲染一致**：Chromium 内核，CSS/JS/字体/SVG 完全支持
- **输出质量高**：默认 A4 纸张，可打印
- **速度快**：3-8 秒完成

## ⚠️ 三个必踩的坑（实战认证）

### 坑 1：页眉页脚显示文件路径

Edge `--print-to-pdf` **默认输出页眉页脚**（URL、日期、页码），在 PDF 每页顶部/底部出现丑陋的文件路径。

**修复**：命令加 `--no-pdf-header-footer`：
```python
cmd = [
    edge_path, "--headless", "--disable-gpu",
    "--no-first-run", "--no-default-browser-check",
    "--no-pdf-header-footer",          # ← 关键！
    f"--print-to-pdf={pdf_abs}", html_abs,
]
```

> 旧版 Edge 可能不支持 `--no-pdf-header-footer`，替代参数：`--print-to-pdf-no-header`

### 坑 2：卡片/表格跨页截断

默认无分页控制，长卡片会从中间被截断到下一页。

**修复**：HTML 的 `@media print` 中加：
```css
@media print {
  .card, .verdict, .score-row, section {
    break-inside: avoid;
    page-break-inside: avoid;
  }
}
```

### 坑 3：灰色背景泄漏到 PDF

屏幕上的 `body { background: #f4f5f7 }` 和 `footer { background: #fafbfc }` 会被打印到 PDF 里，产生大面积灰色块。

**修复**：`@media print` 里强制白底，且 `print-color-adjust: exact` 只对数据元素加（不要全局加）：
```css
@media print {
  body { background: white !important; }
  .footer { background: white !important; }
  /* 只对需要颜色的数据可视化元素强制保留颜色 */
  .verdict, .score-bar, .tag-high, .tag-mid, .tag-low {
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  @page { margin: 12mm; }
}
```

> **关键教训**：`print-color-adjust: exact` 不要全局加！会导致 body/footer 的灰色背景也被强制保留。只对需要颜色的元素（横幅、分数条、标签）加。

## 完整打印优化 CSS 模板

把以下代码放在 HTML 的 `<style>` 中，任何 Edge Headless 生成的 HTML→PDF 都适用：

```css
@media print {
  body { background: white !important; }
  .wrap, .container { padding: 0 !important; max-width: none !important; }
  .paper, .card-surface { border-radius: 0 !important; }
  .footer, .page-footer { background: white !important; }
  .no-print { display: none !important; }
  .card, section, .avoid-break { break-inside: avoid; page-break-inside: avoid; }
  .verdict, .score-bar, .chart-element {
    -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;
  }
  @page { margin: 12mm; }
}
```

## 已知限制

- 仅 Windows 平台（Linux/macOS 需用 Chromium 或 wkhtmltopdf）
- 输出页面大小默认 A4，无法通过命令行调整纸张/边距（需用 `@page` CSS）
- 需要 HTML 文件在本地路径（不支持 stdin 或 URL）
- PDF 元数据（标题/作者）不会从 HTML `<title>` 自动继承

## 替代方案对比

| 方案 | Windows | macOS | Linux | 安装复杂度 |
|------|---------|-------|-------|-----------|
| **Edge Headless** | ✅ 预装 | ❌ | ❌ | 零安装 |
| Chrome Headless | ✅ 需安装 | ✅ 需安装 | ✅ 需安装 | 低 |
| wkhtmltopdf | ✅ 需安装 | ✅ 需安装 | ✅ 需安装 | 中 |
| WeasyPrint | ✅ 需GTK | ✅ 原生 | ✅ 原生 | 高(Windows) |
| Playwright | ✅ 需安装 | ✅ 需安装 | ✅ 需安装 | 中(需下载chromium) |
| pdfkit (wkhtmltopdf封装) | ✅ 同wkhtmltopdf | ✅ | ✅ | 同wkhtmltopdf |

## 打印到 PDF 的手动替代

如果 Edge 不可用，可以在 HTML 浏览器中打开后：
1. `Ctrl + P`（打印）
2. 目标打印机选择「另存为 PDF」
3. 调整边距、纸张等设置
