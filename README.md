# Pi SDK 试用项目

用 [Pi coding agent SDK](https://pi.dev/docs/latest/sdk)（`@earendil-works/pi-coding-agent` v0.84.3）
以编程方式嵌入 AI agent：创建会话、订阅流式事件、发 prompt、自定义工具。

## 目录结构

```
src/                          后端（Node + Pi SDK）
  01-ask.ts          最小示例：创建会话 + 流式输出 + prompt
  02-custom-tool.ts  自定义工具：defineTool + 工具白名单 + 工具调用事件
  03-models.ts       列出提供商认证状态和可用模型（无需 key，可先跑）
  04-web-server.ts   聊天后端：路由分发壳（会话/SSE/OAuth/产物下载）
  05-erp-work-mode.ts ERP "work 模式"：任务指令 → agent 自主调用 ERP 工具 → 报告
  06-report-server.ts 报表任务后端：内存队列 + 双 worker + xlsx 生成
  report-tools.ts    共享工具：erp_query_sales + generate_report（xlsx/pptx）
  server/            04 的业务逻辑模块：sessions（会话/队列/SSE）、skills（技能/提示词）、auth（认证/账号）、helpers
web/                          前端（React 19 + Vite + TypeScript）
  src/api.ts         API 封装（/api → 聊天后端，/report-api → 报表后端）
  src/Shell.tsx      主框架：侧栏导航 + 会话列表
  src/ChatView.tsx   聊天：流式/思考/工具徽章/文件链接
  src/ReportCenter.tsx 报表任务中心：提交/进度/下载
public/                       report.html：报表任务中心页面（06-report-server 直出）
```

## 前端（React + Vite）

三个终端分别启动：

```powershell
# 终端 1：聊天后端（3000）
npm run web
# 终端 2：报表后端（3100）
npm run report
# 终端 3：前端开发服务器（5173，代理 /api 和 /report-api）
cd web; npm run dev
```

浏览器打开 **http://localhost:5173**。开发模式下后端用 `$env:DEV_LOGIN="1"; npm run web` 跳过登录。
前端构建：`cd web; npm run build`（产物在 web/dist）。

## 认证（已配置 Kimi）

本项目已通过 `.env` 配置 Kimi（Kimi For Coding，`https://api.kimi.com/coding`），
所有 npm scripts 自动加载 `.env`（`--env-file-if-exists=.env`），直接运行即可。

`.env` 已加入 `.gitignore`，不会误提交。换 key 时直接编辑 `.env`：

```
KIMI_API_KEY=sk-kimi-...
```

SDK 认证优先级：运行时注入 `setRuntimeApiKey()` → `~/.pi/agent/auth.json` → 环境变量。
当前可用模型（`npm run models` 查看）：`kimi-coding/k3`、`k3-256k`、`kimi-for-coding`、`kimi-for-coding-highspeed`。
未指定 model 时自动选第一个可用模型。

其他常用提供商环境变量：

| 提供商 | 环境变量 |
|---|---|
| Z.AI / 智谱（GLM） | `ZAI_API_KEY`（国际）/ `ZAI_CODING_CN_API_KEY`（国内） |
| DeepSeek | `DEEPSEEK_API_KEY` |
| Anthropic | `ANTHROPIC_API_KEY` |
| OpenAI | `OPENAI_API_KEY` |
| Kimi | `KIMI_API_KEY` |
| MiniMax（国内） | `MINIMAX_CN_API_KEY` |

## 运行

```bash
npm install        # 已装过可跳过
npm run models     # ① 无需 key：看认证状态和可用模型
npm run ask        # ② 最小问答（默认问当前目录文件）
npm run ask -- "用一句话介绍你自己"   # 自定义问题
npm run tool       # ③ 演示自定义工具 + 只读工具白名单
npm run web        # ④ Web 聊天后端（API :3000；界面在 web/ 前端，浏览器开 http://localhost:5173）
npm run erp        # ⑤ ERP work 模式：任务指令 → 自主工具调用 → 报告
npm run report     # ⑥ 报表任务中心：http://localhost:3100（队列/并发/生成/下载）

# 聊天页的登录与历史会话
npm run web                                   # 正式模式：需 Google 登录（见下方配置）
$env:DEV_LOGIN="1"; npm run web               # 开发模式：跳过登录（PowerShell）
DEV_LOGIN=1 npm run web                       # 开发模式（Git Bash）
```

### Google 登录配置

到 [Google Cloud Console](https://console.cloud.google.com/apis/credentials) 创建 OAuth 客户端（"Web 应用"），
授权重定向 URI 填 `http://localhost:3000/api/auth/callback`，然后把 Client ID/Secret 填入 `.env` 的
`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`。未配置时聊天页会提示，或用 `DEV_LOGIN=1` 跳过登录。

聊天页的会话持久化在 `.pi-sessions/`（jsonl），左侧栏可切换/新建会话，恢复后 agent 保留完整上下文。

## 指定模型（可选）

示例未传 `model`，SDK 会取 settings 默认或第一个可用模型。想锁定模型时：

```typescript
import { getModel } from "@earendil-works/pi-ai";
const model = getModel("zai-coding-cn", "glm-4.7");  // provider id 见 providers.md
const { session } = await createAgentSession({ model, modelRuntime });
```

## 常用 API 速查

```typescript
const { session } = await createAgentSession({
  model,                    // 不传则自动选
  thinkingLevel: "medium",  // off/minimal/low/medium/high/xhigh/max
  tools: ["read", "bash"],  // 工具白名单；默认 read/bash/edit/write
  customTools: [myTool],    // defineTool() 定义的自定义工具
  sessionManager: SessionManager.inMemory(),  // 或 .create(cwd) 持久化
  modelRuntime,             // 认证与模型运行时
});

session.subscribe((event) => { /* message_update / tool_execution_* / agent_end */ });
await session.prompt("问题");           // 流式中需传 { streamingBehavior: "steer" | "followUp" }
session.messages;                        // 完整消息历史
await session.compact();                 // 压缩上下文
session.dispose();                       // 清理
```
