# 霓虹收割者 (NEON REAPER)

一款 **高打击感、强构筑深度、刷宝洗练拉满** 的全栈竖屏赛博朋克割草肉鸽 H5 手游。

- **前端**：Vite + TypeScript + HTML5 Canvas 2D + Web Audio API（GitHub Pages 静态托管）
- **后端**：Cloudflare Workers + Hono + TypeScript（全球边缘 Serverless API）
- **数据库**：Cloudflare D1（免费 Serverless SQLite，持久化账号、装备/词条云存档与全服排行榜）
- **离线容错**：未配置 `VITE_API_BASE_URL` 或无网络时，自动优雅降级为本地游客存档与本地历史榜，零门槛即开即玩。

---

## 核心特色

1. **极致打击感七件套**：智能顿帧（Hitstop）、创伤震屏（Trauma Shake）、受击泛白挤压与击退、离屏发光精灵、弹簧暴击大跳字、五声音阶吸珠程序化 Web Audio 音效、连杀狂热与角色专属暴走大招（OVERDRIVE）。
2. **深度技能构筑**：**10 种差异化武器 + 10 把 Lv.6 超武进化 + 8 种被动（含全武器弹道 +N）+ 3 名角色专属大招**，配合斩击 / 电磁 / 爆破 / 虚空四大流派与品质随机升级卡。
3. **刷宝装备与词条洗练**：4 大机甲装备槽位 × 5 档稀有度（白/绿/蓝/紫/橙金）× 24+ 动态随机词条 × 6 种传奇机制词条 × 4 大 2/4 件套装共鸣，支持局内爆装、军械库锻造、一键分解与晶核词条洗练（Reforge）。
4. **随机生态关卡 + 无尽模式**：4 大赛博生态与差异地形机关、可分享随机种子、6 项变异词条、3 类动态地图事件；无尽模式支持 90 秒生态跃迁、周期强化 Boss 与满级突破强化（Limit Break），冲击双模式全服榜。

---

## 项目结构

```text
.
├── src/                        # 前端 H5 游戏（Canvas 引擎、装备/技能系统、UI 与 API 客户端）
├── worker/                     # Cloudflare Workers + D1 SQLite 后端
│   ├── migrations/0001_init.sql
│   ├── src/
│   │   ├── crypto.ts           # 纯 Web Crypto API（PBKDF2-SHA256 + HMAC-SHA256 JWT）
│   │   ├── validation.ts       # 注册/存档/对局防作弊校验
│   │   ├── index.ts            # Hono REST API 路由
│   │   └── __tests__/api.test.ts
│   ├── package.json
│   └── wrangler.toml
└── .github/workflows/
    ├── deploy-pages.yml        # GitHub Pages 自动构建发布
    └── deploy-worker.yml       # Cloudflare D1 迁移 + Worker 自动发布
```

---

## 一、本地开发与联调

> 环境要求：**Node.js >= 22**（推荐 Node 24）。

### 1. 安装依赖

```bash
# 安装前端依赖
npm install

# 安装后端 Worker 依赖
cd worker && npm install && cd ..
```

### 2. 初始化本地 D1 数据库并启动后端

```bash
cd worker
# 在本地模拟器中执行 SQLite 建表迁移
npm run db:migrate:local
# 启动本地 Worker API（默认监听 http://127.0.0.1:8787）
npm run dev
```

### 3. 启动前端开发服务器

另开一个终端在项目根目录运行：

```bash
npm run dev
```

Vite 已配置 `/api` 代理转发至 `http://127.0.0.1:8787`。访问终端输出的本地地址（手机可同局域网访问）即可体验完整的账号注册、云存档与全服排行榜。

> 若只启动前端（不启动 Worker），游戏会自动切换为**离线模式**，所有局外装备、天赋与成绩均保存在本地 `localStorage`。

### 4. 运行自动化测试与类型检查

```bash
# 前端构建与测试
npm run build
npm test

# 后端类型检查与接口测试（含加密、鉴权、云存档、防刷分与去重排行榜测试）
cd worker && npm run typecheck && npm test
```

---

## 二、部署 Cloudflare D1 与 Worker 后端（免费）

### 1. 登录 Cloudflare 并创建 D1 数据库

```bash
cd worker
npx wrangler login
npx wrangler d1 create neon-reaper-db
```

命令执行后会输出类似如下配置：

```toml
[[d1_databases]]
binding = "DB"
database_name = "neon-reaper-db"
database_id = "<你的真实-UUID>"
```

将输出的 `database_id` 填入 `worker/wrangler.toml`。

### 2. 执行远程数据库迁移

```bash
cd worker
npx wrangler d1 migrations apply neon-reaper-db --remote
```

### 3. 配置生产环境密钥与 CORS

**务必**使用 Wrangler Secret 设置高强度随机 `JWT_SECRET`（不要在生产环境使用默认 dev 密钥）：

```bash
cd worker
npx wrangler secret put JWT_SECRET
# 按提示粘贴一段 32+ 字节随机字符串，例如可用 `openssl rand -hex 32` 生成
```

同时建议将 `worker/wrangler.toml` 中的 `CORS_ORIGIN` 修改为你的 GitHub Pages 域名（例如 `https://<你的用户名>.github.io`，支持逗号分隔多个域名）。

### 4. 发布 Worker

```bash
cd worker
npm run deploy
```

部署成功后记录 Worker 的 HTTPS 地址，例如：
`https://neon-reaper-api.<你的子域名>.workers.dev`

可访问 `https://neon-reaper-api.<你的子域名>.workers.dev/api/health` 验证返回 `{"ok":true,"db":"ok","time":...}`。

---

## 三、配置 GitHub Pages & Actions 自动部署

### 1. 开启 GitHub Pages

在 GitHub 仓库进入 **Settings → Pages → Build and deployment**：
- **Source** 选择 **GitHub Actions**。

### 2. 配置后端 API 地址变量（用于前端自动连接 Worker）

进入 **Settings → Secrets and variables → Actions → Variables**，新增 Repository Variable：
- Name: `VITE_API_BASE_URL`
- Value: `https://neon-reaper-api.<你的子域名>.workers.dev`（末尾不要带斜杠）

> 若暂不部署后端，可留空 `VITE_API_BASE_URL`，前端将自动以纯单机离线模式运行。

### 3. 配置 Worker 自动部署 Secrets（可选）

如果希望每次推送 `worker/**` 代码到 `main` 时自动执行 D1 迁移并部署 Worker，请在 **Settings → Secrets and variables → Actions → Secrets** 添加：
- `CLOUDFLARE_API_TOKEN`：具备 **Workers Scripts: Edit** 与 **D1: Edit** 权限的 Cloudflare API Token
- `CLOUDFLARE_ACCOUNT_ID`：你的 Cloudflare Account ID

推送至 `main` 分支后，`.github/workflows/deploy-pages.yml` 与 `.github/workflows/deploy-worker.yml` 将自动完成构建与发布。

---

## 四、后端 REST API 速查

| 方法与路径 | 鉴权 | 说明 |
| :--- | :---: | :--- |
| `GET /api/health` | 无 | 健康检查与 D1 SQLite 连通性探测 |
| `POST /api/auth/register` | 无 | 注册账号（PBKDF2-SHA256 10 万次迭代 + 16 字节随机盐）并签发 30 天 JWT |
| `POST /api/auth/login` | 无 | 登录账号并返回最新云端存档 |
| `GET /api/auth/me` | Bearer JWT | 获取当前登录用户信息与云端存档 |
| `PUT /api/save` | Bearer JWT | 上传/更新云端存档（单份上限 256KB） |
| `POST /api/runs/start` | Bearer JWT | 开局签发校验令牌 `runId` 与服务端时间戳 |
| `POST /api/scores` | Bearer JWT | 提交对局成绩（防重放、耗时校验、击杀/积分上限防刷分校验） |
| `GET /api/leaderboard?mode=endless\|stage&limit=50` | 可选 JWT | 拉取按玩家去重后的全服 Top N 榜单与个人最佳排名 `myBest` |
