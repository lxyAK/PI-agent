# Code Review 报告（2026-09-01，针对 62911bc 及 origin/main 既有提交）

> 存档说明：以下为评审原文，未做任何改动；`::code-comment` 行内批注按原样保留在文末。

结论：`Request changes`。最新未推送的 `62911bc` 不建议推送；已在 `origin/main` 的 DOCX、PDF、医疗报告提交也包含阻断级问题。

### 主要发现

1. Critical：DOCX 沙箱可逃逸并取得宿主进程权限。
   [docx-runner.cjs:36](/D:/.opensource/pi-sdk-demo/src/docx-runner.cjs:36) 将宿主函数放入 `vm`。实测 `loadImage.constructor("return process")()` 成功返回服务端 `process`，后续可读写文件、启动进程或联网。

2. Critical：HTML→PDF 形成服务端浏览器 SSRF/外传通道。
   [html-pdf-tool.ts:47](/D:/.opensource/pi-sdk-demo/src/html-pdf-tool.ts:47) 使用有网络和 JavaScript 能力的 Edge 打开不可信 HTML；结合最新提交开放手写 HTML，用户可以令服务器访问内网或外部地址。此项基于代码路径确认，未实际向外部发请求。

3. P1：`outputs/` 没有用户隔离。
   [file-tools.ts:36](/D:/.opensource/pi-sdk-demo/src/file-tools.ts:36) 把同一个 `OUTPUT_DIR` 授予所有用户，而现有 `ls/read` 可以枚举该目录，[文件下载接口](/D:/.opensource/pi-sdk-demo/src/04-web-server.ts:1087) 也不要求登录。新开放的 `write/edit` 因而能覆盖其他用户的产物。

4. P1：`taskId` 可穿越输出目录。
   [render-docx-code-tool.ts:95](/D:/.opensource/pi-sdk-demo/src/render-docx-code-tool.ts:95) 未限制 `/`、`\` 和 `..`；例如 `../name` 会让 `join()` 把 DOCX 写到 `outputs/` 外。

5. P1：医疗报告存在 HTML/脚本注入。
   [mayo_report.py:535](/D:/.opensource/pi-sdk-demo/.pi/skills/梅奥减重分型报告/scripts/mayo_report.py:535) 将患者姓名及档案字段直接插入 HTML。实测 `</title><script>1</script>` 原样进入结果；打开或打印报告时会执行。

6. P1：医疗结果缺少输入校验且 BMI 标签错误。
   [mayo_classifier.py:158](/D:/.opensource/pi-sdk-demo/.pi/skills/梅奥减重分型报告/scripts/mayo_classifier.py:158) 不验证四个维度是否齐全、是否为整数及是否在 5–25；缺一个维度实测触发 `IndexError`，越界值则会生成误导报告。
   [mayo_report.py:503](/D:/.opensource/pi-sdk-demo/.pi/skills/梅奥减重分型报告/scripts/mayo_report.py:503) 对所有非空 BMI 固定显示"超重"；BMI 32 实测仍显示"32.0（超重）"。

7. P2：Windows 默认 GBK 下 Python 工作流失败。
   [mayo_report.py:932](/D:/.opensource/pi-sdk-demo/.pi/skills/梅奥减重分型报告/scripts/mayo_report.py:932) 等位置直接输出 emoji。当前 Windows 环境中 `mayo_report.py` 和 `review_skill.py` 均以 `UnicodeEncodeError` 退出；设置 `PYTHONUTF8=1` 后才通过。

8. P2：可能把旧 PDF 误报成新结果。
   [html-pdf-tool.ts:70](/D:/.opensource/pi-sdk-demo/src/html-pdf-tool.ts:70) 不检查 Edge 退出码，也不在执行前删除同名 PDF。重渲染失败时，只要旧文件仍有 `%PDF-` 魔数，就会返回成功。

9. P2：提交了个人会话路径和运行时缓存。
   [probe-user-history-k3.mjs:8](/D:/.opensource/pi-sdk-demo/scripts/probe-user-history-k3.mjs:8) 包含个人邮箱及本机绝对会话路径，其他环境必然无法运行；同时提交了两个 `.pyc`，导入模块即会把工作区改脏。

### 行内批注（原样）

::code-comment{title="[P0] vm 沙箱可直接逃逸" body="注入到上下文的 loadImage、save、console 等都是宿主 Realm 函数，可通过 constructor 取得宿主 Function 和 process。已实测成功；该工具目前等价于向不可信输入开放服务账号权限。" file="D:/.opensource/pi-sdk-demo/src/docx-runner.cjs" start=36 end=52 priority=0}
::code-comment{title="[P1] Edge 渲染器开放网络能力" body="这里只限制了 HTML 文件名，没有隔离 HTML 内的脚本和子资源请求；服务器端 Edge 可以访问内网及外部地址，形成 SSRF 和数据外传面。" file="D:/.opensource/pi-sdk-demo/src/html-pdf-tool.ts" start=47 end=59 priority=1}
::code-comment{title="[P1] outputs 不是租户隔离区" body="所有用户实例都获得同一个 OUTPUT_DIR 的写权限，能够覆盖其他用户产物；现有只读工具还能枚举文件名。" file="D:/.opensource/pi-sdk-demo/src/file-tools.ts" start=36 end=46 priority=1}
::code-comment{title="[P1] taskId 可穿越目录" body="taskId 未经过安全文件名校验便参与 join；包含 ../ 时产物会落到 OUTPUT_DIR 之外。" file="D:/.opensource/pi-sdk-demo/src/render-docx-code-tool.ts" start=95 end=102 priority=1}
::code-comment{title="[P1] 报告字段未做 HTML 转义" body="患者姓名及 profile 中多项自由文本直接插入模板，能够闭合标签并注入脚本；打印流程会实际加载这些 HTML。" file="D:/.opensource/pi-sdk-demo/.pi/skills/梅奥减重分型报告/scripts/mayo_report.py" start=535 end=536 priority=1}
::code-comment{title="[P1] BMI 分类恒为超重" body="任何 truthy BMI 都被拼成"超重"，与下方 bmi_note 的正常、肥胖等分类互相矛盾；BMI 32 已复现错误。" file="D:/.opensource/pi-sdk-demo/.pi/skills/梅奥减重分型报告/scripts/mayo_report.py" start=503 priority=1}
::code-comment{title="[P1] 评分边界未验证" body="需要严格要求四个已知维度、整数类型及每项 5–25；当前缺维度会崩溃，额外维度和越界值还可能主导判型。" file="D:/.opensource/pi-sdk-demo/.pi/skills/梅奥减重分型报告/scripts/mayo_classifier.py" start=158 end=174 priority=1}
::code-comment{title="[P2] 旧 PDF 可被当成新产物" body="close 回调忽略子进程退出码并直接读取既有 pdfAbs；若本次打印失败而旧文件仍在，会错误返回成功。" file="D:/.opensource/pi-sdk-demo/src/html-pdf-tool.ts" start=70 end=76 priority=2}
::code-comment{title="[P2] 提交了个人会话绝对路径" body="脚本泄露个人邮箱和本机目录，并在其他机器上必然 ENOENT；测试夹具应匿名化并通过参数或仓库内 fixture 注入。" file="D:/.opensource/pi-sdk-demo/scripts/probe-user-history-k3.mjs" start=8 priority=2}

### 验证结果（评审方）

- 前端构建通过；lint 退出码为 0，但有 11 个 warning。
- 文件围栏 17 项冒烟通过，DOCX 原有 7 项冒烟通过；这些用例未覆盖上述攻击边界。
- HTML→PDF 冒烟失败：Edge 未生成 PDF，测试随后因读取不存在文件而 `ENOENT`。
- npm 安全审计未完成：当前镜像不支持 audit，切换官方服务的外发请求未获授权。
- 未做真实浏览器 UI 验收。
- 当前工作区已恢复干净；仍为 `main` 比 `origin/main` ahead 1，未修改业务代码。
