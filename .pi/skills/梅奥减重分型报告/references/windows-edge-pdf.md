# Windows Edge Headless PDF 转换

在 Windows 上，Microsoft Edge 的 headless 模式提供了**零额外依赖**的 HTML→PDF 方案。无需安装 wkhtmltopdf、WeasyPrint、Playwright 等第三方工具。

## 命令格式

```bash
"<Edge路径>" --headless --disable-gpu --print-to-pdf="<输出PDF路径>" "<输入HTML路径>"
```

## 常用参数

| 参数 | 说明 |
|------|------|
| `--headless` | 无头模式运行 |
| `--disable-gpu` | 禁用 GPU 加速（headless 常用） |
| `--no-first-run` | 跳过首次运行向导 |
| `--no-default-browser-check` | 不检查默认浏览器设置 |
| `--print-to-pdf=PATH` | 输出 PDF 路径 |
| `--window-size=WxH` | 可选，设置视口大小影响分页 |

## 自动查找 Edge

```python
import os
import subprocess

def find_edge() -> str | None:
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    for p in candidates:
        if os.path.isfile(p):
            return p
    try:
        result = subprocess.run(["where", "msedge"], capture_output=True, text=True, timeout=5)
        if result.returncode == 0:
            return result.stdout.strip().split("\n")[0].strip()
    except Exception:
        pass
    return None
```

## Python 封装示例

```python
def html_to_pdf(html_path: str, pdf_path: str, edge_path: str | None = None) -> bool:
    if not edge_path:
        edge_path = find_edge()
    if not edge_path:
        return False
    cmd = [
        edge_path, "--headless", "--disable-gpu",
        "--no-first-run", "--no-default-browser-check",
        f"--print-to-pdf={os.path.abspath(pdf_path)}",
        os.path.abspath(html_path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    return result.returncode == 0 and os.path.isfile(pdf_path)
```

## PDF 验证

生成后检查文件头：

```python
with open(path, "rb") as f:
    assert f.read(5) == b"%PDF-"
```

## Edge vs 其他方案对比

| 方案 | Windows 兼容 | 安装复杂度 | PDF 质量 |
|------|-------------|-----------|---------|
| Edge Headless | ✅ 原生 | 零 | ⭐⭐⭐⭐⭐ |
| WeasyPrint | ❌ 缺 GTK | 复杂（需 GTK3） | ⭐⭐⭐⭐ |
| wkhtmltopdf | ✅ | 需下载二进制 | ⭐⭐⭐ |
| Playwright | ✅ | 需下载 Chromium | ⭐⭐⭐⭐⭐ |

## 已知问题

- **页面尺寸**：默认 A4。自定义尺寸在 HTML `<style>` 中用 `@page { size: ...; }` 控制。
- **超时**：大文件（>100页）需延长 timeout（推荐 60s）。
- **分页控制**：使用 CSS `page-break-before` / `page-break-after`。
