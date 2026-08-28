# Pi Web Agent 部署方案（阶段一：单机生产）

> 目标形态：一台 Linux 服务器 + Docker Compose，域名 + HTTPS，支撑几十个同时在线用户。
> 原则：这个阶段**不引入数据库**（结论依据见 §8 演进规划）；先消除内存态/硬编码这些部署阻塞点。

## 1. 现状盘点

| 数据 | 现状 | 生产风险 |
|---|---|---|
| 会话记录 | `.pi-sessions/<邮箱>/*.jsonl` | ✅ 文件即持久化，挂卷即可 |
| 本地账号 | `.pi-users.json` | ✅ 挂卷即可 |
| 技能开关 / 系统提示词 | `.pi-skill-state.json` / `.pi-custom-prompt.md` | ✅ 挂卷即可 |
| 报表产物 | `outputs/` | ✅ 挂卷即可 |
| **报表任务队列** | **纯内存**（06 服务 `Map`+数组） | ❌ 重启丢任务 |
| 登录 cookie 签名密钥 | 进程启动随机生成 | ❌ 重启全员掉登录、无法多实例 |
| **Google 回调地址** | **硬编码 `http://localhost:<port>`**（04 服务两处） | ❌ 域名部署必然 redirect_uri_mismatch |
| Cookie 属性 | 无 `Secure` | ⚠️ HTTPS 下应加 |
| 前端页面 | 仅 Vite dev server（5173）可访问 | ❌ `web/dist` 无生产托管路径 |
| `/report-api` 前缀重写 | Vite dev server 代理 | ❌ 生产需入口层承担 |

## 2. 目标架构

```
                    ┌────────────── Caddy（唯一对外入口，自动 HTTPS）──────────────┐
用户 ── HTTPS ──▶   │  /              → 静态文件 web/dist（index.html + admin.html）│
                    │  /api/*         → app:3000（聊天后端 04）                    │
                    │  /report-api/*  → 去前缀 → report:3100（报表后端 06）        │
                    └─────────────────────────────────────────────────────────────┘
                            │卷: /data                     │卷: /data
                     [node 容器 app]                 [node 容器 report]
                     04-web-server + Chromium        06-report-server
```

选型说明：
- **Caddy** 而非 nginx：自动申请/续期 HTTPS 证书，Caddyfile 十几行替代 nginx 配置 + certbot；
- **app 与 report 共用同一镜像**（同一代码库，入口不同），减少构建产物；
- 前端 `vite build` 已是多页入口（`index.html` 用户端 / `admin.html` 配置端），静态托管天然支持，无需改前端代码。

## 3. 代码改动清单（P0，预计半天）

| # | 改动 | 位置 | 改法 |
|---|---|---|---|
| 1 | AUTH_SECRET 可配置 | 04 服务 | `process.env.AUTH_SECRET ? Buffer.from(...) : randomBytes(32)`；未配置时打印警告（本地开发保持现状） |
| 2 | 回调地址可配置 | 04 服务 L364/L390 | 新增 `PUBLIC_URL` env，redirect_uri = `${PUBLIC_URL}/api/auth/callback`，默认退回 localhost 现状 |
| 3 | Cookie Secure | 04 服务 `makeUserCookie` | `PUBLIC_URL` 以 https 开头时追加 `; Secure` |
| 4 | 数据目录统一 | 04/06 服务 | 新增 `DATA_DIR` env（默认 `.`）：SESSION_DIR/USERS_FILE/SKILL_STATE_FILE/CUSTOM_PROMPT_FILE/OUTPUT_DIR 全部挂到 `$DATA_DIR` 下；本地开发不设该变量则行为不变 |
| 5 | 报表任务落盘 | 06 服务 | 任务增删时同步写 `$DATA_DIR/report-tasks.json`，启动时加载（防重启丢任务） |

## 4. 容器化

**镜像**：基于 `mcr.microsoft.com/playwright:<ver>-jammy`（自带 Chromium 及系统依赖，版本号必须与 package.json 里 playwright 版本一致）。多阶段构建：

```
builder:  node 层 npm ci → vite build（产出 web/dist）
runtime:  复制 node_modules(生产依赖) + src/ + web/dist + public/
          以 node 非 root 用户运行；入口 tsx src/04-web-server.ts
```

**docker-compose.yml 雏形**：

```yaml
services:
  app:
    image: pi-web-agent
    command: npx tsx src/04-web-server.ts
    env_file: .env                 # PORT=3000, DATA_DIR=/data, PUBLIC_URL=https://域名 ...
    volumes: [ "./data:/data" ]
    expose: ["3000"]               # 不对外暴露端口
  report:
    image: pi-web-agent
    command: npx tsx src/06-report-server.ts
    env_file: .env
    volumes: [ "./data:/data" ]
    expose: ["3100"]
  caddy:
    image: caddy:2
    ports: [ "80:80", "443:443" ]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile
      - caddy_data:/data
    depends_on: [ app, report ]
volumes: { caddy_data: {} }
```

**Caddyfile 雏形**：

``:// 域名占位
example.com {
	handle /api/*         { reverse_proxy app:3000 }
	handle /report-api/*  { uri strip_prefix /report-api
	                        reverse_proxy report:3100 }
	handle                { root * /srv/dist
	                        try_files {path} /index.html
	                        file_server }   # /admin.html 作为真实文件直接命中
}
```

## 5. 数据卷布局与备份

```
/opt/pi-agent/
├── .env                # 密钥类，600 权限，不进 git 不进镜像
├── docker-compose.yml / Caddyfile
└── data/               # 唯一有状态目录，备份=打包此目录
    ├── sessions/…      # 各用户会话 jsonl
    ├── outputs/        # 报表产物 + report-tasks.json
    ├── users.json / skill-state.json / custom-prompt.md
```

备份：cron 每日 `tar data/ → 对象存储/异地机`；恢复 = 解包 + `docker compose up`。

## 6. 生产 .env 模板（新增项）

```bash
PUBLIC_URL=https://你的域名      # 回调地址与 cookie Secure 依据
AUTH_SECRET=<openssl rand -hex 32>
DATA_DIR=/data
FRONTEND_URL=https://你的域名    # OAuth 成功落地页
ADMIN_USERS=you@gmail.com
OAUTH_PROXY=                    # 见 §9 风险 1
GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / 模型 API Key（沿用现有）
```

## 7. 上线验证清单

- [ ] 本地账号注册/登录、Google 登录（回调走域名）均闭环
- [ ] 聊天 + SSE 流式正常；刷新后历史会话完整（数据卷生效）
- [ ] 报表任务提交后 `docker compose restart`，任务不丢（P0-5 生效）
- [ ] 重启后已登录用户不掉线（AUTH_SECRET 固定生效）
- [ ] `https://域名/admin.html` 非管理员看到无权限页，管理员可进
- [ ] 浏览器工具在容器内可用（Chromium 能拉起，首次调用无缺库报错）
- [ ] 3000/3100 从外网不可直连（仅 Caddy 443 对外）

## 8. 容量预估与演进触发条件

单机 4C8G 预估：100+ 在线用户、20~30 并发聊天（上限取决于模型 API 配额）、10+ 并发浏览器 Context。

触发下一步演进的条件，而不是提前做：
- **SQLite**：出现「按用户统计任务/审计工具调用/账号管理」等结构化查询需求时；
- **MySQL/PG + 对象存储 + Redis**：需要第二个应用实例做高可用时（届时 SSE 亲和、会话索引一并迁移）。

## 9. 风险与注意事项

1. **Google 可达性**：token 交换需服务器能访问 Google。国内服务器无代理出口时 `OAUTH_PROXY` 无解，生产应先只开本地账号登录，或部署在有国际出口的网络；
2. **镜像体积**：Playwright 基础镜像 + Chromium ≈ 2GB，属正常；首次拉取需带宽；
3. **版本对齐**：playwright npm 包版本与基础镜像 tag 必须一致，否则 Chromium 启动报版本不匹配；
4. **浏览器 SSRF 面**：browser_console 可让 Chromium 访问内网地址。当前靠系统提示词软约束；上公网后建议加域名白名单/DNS 过滤（列入阶段二）；
5. **内网穿透/家庭宽带部署**不适用本方案（HTTPS 证书与回调都需要公网域名）。
