# 量子锁雷达 · Quantum Lock Radar

实时 **TLS 1.3 后量子密钥交换（PQC / ML-KEM）** 域名探测仪。基于 **Node.js 24+（生产环境 26 LTS）+ OpenSSL 3.5+**，在 300ms 内完成真实 TLS 握手，一键检测任意网站是否已部署 `X25519MLKEM768` 抗量子混合加密，支持大厂实测榜、域名 PK 对决与高清战报海报 PNG 导出。

## 核心特性

- **真实实时 TLS 1.3 后量子探测**：默认发送双 `key_share`（`*X25519MLKEM768` + `*X25519`），遇到 PQC ClientHello 不兼容站点时自动回退经典组完成探测并标记；直接解析协商的密钥交换组（`X25519MLKEM768`、`SecP256r1MLKEM768`、`X25519` 等）、密码套件、ALPN、完整 X.509 证书链（含精确 RSA 位数 / ECDSA 曲线 / Ed25519 / Ed448 / ML-DSA 公钥类型与剩余天数）及真实握手延迟。
- **纵深 SSRF 防护**：握手前先执行 DNS 全记录解析并校验所有 IPv4/IPv6 地址（拦截私有网段、回环、链路本地、CGNAT、ULA、多播及云元数据 `169.254.169.254`），直接向已校验的安全 IP 发起带 SNI 的 TLS 连接，防止 DNS Rebinding。
- **零门槛本地开发与 Vercel 同构**：共享探针模块 `src/server/probe.ts` 同时被 Vercel Serverless Function（`api/check.ts`）与 Vite 开发中间件复用，`pnpm dev` 开箱即跑真实 TLS 探针。
- **检测报告与分享**：展示密钥交换组、证书校验、有效期、连接协议、密码套件和握手耗时。支持双域对比，导出摘要或详细 PNG（竖版 1080×1350、横版 1200×675），或复制可复查的域名链接。
- **站点实测榜**：自动获取 [Tranco](https://tranco-list.eu/) 最新可用榜单的前 100 个域名。Tranco 基于多种公开排名统计域名热度。热门域名与分数榜中的站点名都会打开原网站，每行可展开已有的当日检测结果。

## 技术栈

- **Frontend**: Vite 6 + React 19 + TypeScript + Tailwind CSS v4 + Lucide Icons
- **Serverless Probe**: Node.js 26 LTS（兼容 Node.js 24+，`node:tls`, `node:crypto`, `node:dns/promises`）+ 5 分钟内存 TTL 缓存
- **Testing**: Vitest

## 本地开发

> 需要 **Node.js >= 24**（内置 OpenSSL 3.5+，原生支持 `X25519MLKEM768`）与 **pnpm**。

```bash
pnpm install
pnpm dev
```

打开浏览器访问 `http://localhost:5178` 即可实时探测公网域名（支持 `?domain=cloudflare.com` 或 `?pk=cloudflare.com,github.com` 直达链接）。

可选环境变量（站点链接、Umami 监控与防刷配置，详见 `.env.example`）：

```bash
VITE_PERSONAL_SITE_URL=https://yanqing.li
VITE_ITOOLS_URL=https://tools.yanqing.li
VITE_SITE_URL=https://pqc.yanqing.li
VITE_UMAMI_ORIGIN=https://analytics.xflux.cc
VITE_UMAMI_WEBSITE_ID=4f0f35e4-9916-460d-9544-8a70419b62d1
```

## Umami 埋点监控

内置轻量隐私优先的 Umami 客户端（`src/lib/analytics.ts`），已默认绑定 `pqc.yanqing.li`（Website ID `4f0f35e4-9916-460d-9544-8a70419b62d1`），部署到正式域名后开箱即用：

- **默认实例**：指向 `https://analytics.xflux.cc/api/send`（可通过 `VITE_UMAMI_ORIGIN` 或 `VITE_UMAMI_ENDPOINT` 覆盖）。
- **隐私与去噪**：默认仅放行 `pqc.yanqing.li`（自动屏蔽 `localhost`、内网主机与 Vercel 预览域名），遵循 DNT / GPC、忽略 `navigator.webdriver` 自动化流量、支持 `localStorage.setItem('pqc-radar:analytics', 'off')` 退出；上报 URL 自动剥离用户输入域名参数并保留 UTM 与模式标识。
- **核心事件**：页面访问（单域/对比）、`probe_scan`、`battle_run`、`poster_action`、`share_link`、`detail_tab`、`leaderboard_interact`、`theme_change`、`outbound_click`（个人站与工具站跳转），并内置前端单分钟 60 次事件上限与重复 PV 去重。

## 防刷与接口保护

- **多层限流（`src/server/rateLimit.ts`）**：生产环境配置 Upstash Redis 后自动使用原子 Lua 窗口限流（Redis 不可用或本地开发时自动降级为有界内存限流），IP 经 HMAC 哈希后存储；支持通过 `PQC_TRUST_PROXY`（`vercel` | `cloudflare` | `proxy` | `none`）控制反向代理 IP 信任模式，防止伪造转发头绕过限流。
  - `GET /api/check`：60 次/分钟；缓存未命中的实时 TLS 探测 30 次/分钟。
  - `POST /api/check`（写入公开排行）：15 次/分钟、60 次/10 分钟。
  - `?refresh=1`（强制重测）：单 IP 6 次/分钟 + 单域名全局 30 秒冷却。
  - `GET /api/leaderboard`：30 次/分钟 + Vercel CDN 边缘缓存（`s-maxage=15, stale-while-revalidate=45`）。
- **同源校验与防脚本刷榜（`src/server/guard.ts`）**：移除 `Access-Control-Allow-Origin: *`，仅放行同源与白名单域名，拦截跨站 `Sec-Fetch-Site: cross-site`；`POST /api/check` 强制校验同源信号与前端请求头 `X-PQC-Client: web`。
- **并发折叠与过载保护（`src/server/probe.ts`）**：同域名并发探测合并为单次握手（Singleflight）、单实例并发上限 12 路、前端重测按钮 15 秒冷却。

## 评分方法

量子锁的 100 分衡量**一次观测到的公开 HTTPS 握手**。65 分用于协议、密钥交换与套件，35 分用于探针证书校验和网站证书公钥。Chrome CA 迁移只影响评级上限。分值、等级和上限由量子锁定义，技术要求与建议可追溯到下列来源。

| 维度 | 满分 | 给分依据 |
| --- | ---: | --- |
| 传输协议 | 20 | TLS 1.3 得 20 分，TLS 1.2 得 12 分，旧版或未知版本得 0 分。参考 [TLS 1.3](https://www.rfc-editor.org/info/rfc9846/) 和 [IETF TLS 安全建议](https://www.rfc-editor.org/info/rfc9325/)。 |
| 密钥交换 | 30 | RFC 10024 混合组得 30 分，其他已识别的 TLS 1.3 ML-KEM 组得 24 分，经典 ECDHE 得 18 分，旧 Kyber 草案组或 TLS 1.3 临时有限域 DH 得 14 分。TLS 1.2 协商已废弃的静态 RSA 或有限域 DH，以及无法确认的组得 0 分。参考 [RFC 10024](https://datatracker.ietf.org/doc/html/rfc10024) 和 [RFC 10015](https://datatracker.ietf.org/doc/html/rfc10015)。 |
| 密码套件 | 15 | AES-GCM、ChaCha20-Poly1305 或标准认证标签的 AES-CCM 得 15 分，CCM_8 得 9 分，CBC 得 6 分，弱套件或无法确认的套件得 0 分。ALPN 单独展示。 |
| 探针证书校验 | 20 | Node.js／OpenSSL 校验通过得 20 分，证书剩余不超过 7 天得 17 分（扣分且无法获评 S 级），校验失败得 0 分。 |
| 网站证书公钥 | 15 | ECDSA P-384/P-521、RSA-3072 及以上、Ed448 或 ML-DSA 叶证书得 15 分。P-256、Ed25519 或达到 2048 位但不足 3072 位的 RSA 叶证书纳入公开基线识别与评分（如 P-256 / RSA-2048 得 12 分）。超出本评分可判定范围得 8 分，缺失公钥或者 RSA 低于最低位数得 0 分。参考 [CA/Browser Forum 基线](https://cabforum.org/working-groups/server/baseline-requirements/requirements/) 与 [Let’s Encrypt 换证建议](https://letsencrypt.org/2026/12/03/crypto-algorithms.html)。 |

最终分取五项合计与安全上限中的较小值。最终分决定等级，S 为 90–100 分，A 为 75–89 分，B 为 55–74 分，C 为 35–54 分，F 为 0–34 分。废弃协议、弱套件或观测到的弱 RSA 公钥最高 F（34 分）。探针校验失败、到期后命中 Chrome CA 规则或协商了已废弃的 TLS 1.2 密钥交换最高 C（54 分）。证据不足或使用较旧配置最高 B（74 分）。具备已识别密钥组的其他 TLS 1.3 连接最高 A（89 分）。S 要求本次协商标准化混合组和现代 AEAD，探针证书校验通过且有效期剩余超过 7 天、CA 证据完整且未命中迁移规则，叶证书符合公钥基线。

观测到 P-256 CA 时，按量子锁规则，在 2027 年 3 月 15 日 UTC 前最高 A，到期后最高 C。Chrome 的实际结果随它采用的证书链而定。[Chrome 官方公告](https://blog.google/security/keeping-https-connections-safe-in-chrome/)

例如，网站证书公钥为 P-256，使用 TLS 1.3、现代 AEAD 和标准混合组且通过探针证书校验，五项合计为 `20 + 30 + 15 + 20 + 12 = 97`。若签发链含有 P-256 CA，生效前最终得 A（89 分）。若只有网站叶证书使用 P-256，且签发链可完整判读，则得 S（97 分）。探针每次记录协商成功的一组配置，站点支持的所有协议、证书签发审核和真实 Chrome 信任结果需要另行核对。

## 排行存储

本地开发默认用 SQLite 持久化在 `.pqc-data/leaderboard.sqlite`。可用 `PQC_RANKING_DB` 指定其他路径。服务器仅记录主动提交的成功检测，保留每个域名最新结果，并对同一主域下的子域入榜数量实施防刷榜上限，展示 UTC 当天且使用同一评分版本的最高分 100 个域名。UTC 零点清空榜面，Redis 记录按此时间自动到期，SQLite 在下一次榜单读写时清理过期条目。记录字段包含公开域名、检测时间、评级、分数及少量握手摘要。

Vercel 可通过集成 Upstash Redis 启用公开排行，使用集成自动注入的 `KV_REST_API_URL` 和 `KV_REST_API_TOKEN`，也可手动配置 `UPSTASH_REDIS_REST_URL` 和 `UPSTASH_REDIS_REST_TOKEN`。未配置或不可用时，可查看本次会话的检测排行。榜单的「查看」直接展开已存的协议、密钥交换、证书校验和检测时间，域名指向原网站。榜单浏览与展开结果均不发起新探测。

同分优先排序仅在后端控制，默认不启用且不向前端暴露。如需配置，可通过环境变量 `PQC_RANK_PRIORITY_DOMAINS` 传入域名列表（支持逗号/空格分隔或 JSON 数组，如 `example.com,*.example.com`），精确域名只匹配自身，`*.example.com` 只匹配子域，留空关闭。优先规则仅用于同分排序，分数较高的站点始终排在前面。热门榜自动拉取 Tranco 前 100 名（配置 Upstash Redis 后自动共享 Redis 缓存以降低冷启动与上游抓取开销），来源暂不可用时显示最近取得的榜单和发布日期，检测成绩仍仅展示 UTC 当天数据。

链接预览封面使用 Vercel 提供的公开域名。自定义部署域名可配置 `VITE_SITE_URL`，例如 `https://example.com`。

### 热门站点定时预热与手动回填

项目内置热门域名预热任务（`api/cron/warm-popular.ts` / `src/server/warmPopular.ts`），按 Tranco Top 100 排名顺序自动实测并写入当日榜单存储（已测域名自动跳过，非 HTTPS 基础设施域名快速超时失败），避免每日 UTC 零点切榜后榜单为空：

- **Vercel Cron 定时执行**：`vercel.json` 已配置每日 **UTC 00:01** 与 **UTC 00:06**（补齐第一轮预算内未测完的剩余域名）自动触发 `/api/cron/warm-popular`。请在 Vercel Project Settings → Environment Variables 配置 `CRON_SECRET`，Vercel Cron 会自动携带 `Authorization: Bearer <CRON_SECRET>` 调用；未配置时接口默认返回 `503` 拒绝执行。
- **本地或部署后手动回填**：

```bash
# 直接回填（若配置了 Upstash Redis 则写入 Redis，否则写入本地 .pqc-data/leaderboard.sqlite；可加 --local 强制本地）
pnpm warm:popular

# 远程分段调用生产环境 /api/cron/warm-popular 直至全部 Top 100 完成（自动读取 CRON_SECRET，也可用 --secret 指定）
pnpm warm:popular -- --remote https://pqc.yanqing.li
```

支持可选参数：`--limit <n>`、`--offset <n>`、`--concurrency <n>`、`--force`（强制重测今日已有结果）与 `--local`。

## 测试与实测验证

```bash
# 运行 SSRF IP 校验、域名归一化与分级算法单元测试
pnpm test

# TypeScript 类型检查 + 生产构建
pnpm build

# 直接运行 Node 24 真实 TLS 1.3 后量子探测验证脚本
pnpm probe:verify
# 或指定自定义域名：
pnpm probe:verify cloudflare.com github.com anthropic.com
```

## 一键部署到 Vercel

项目已内置 `vercel.json`（推荐在 Vercel 直接使用最新 LTS **Node.js 26.x**）：

1. 将本目录推送至 GitHub / GitLab 仓库，或在项目根目录执行 `npx vercel`。
2. 在 Vercel Project Settings → **Node.js Version** 确认选择 **26.x**（默认最新 LTS；如旧项目为 22.x 及以下请升级至 24.x 或 26.x 以获得 OpenSSL 3.5+）。
3. （可选）配置环境变量 `VITE_PERSONAL_SITE_URL`、`VITE_ITOOLS_URL`、`VITE_UMAMI_ORIGIN`、`VITE_UMAMI_WEBSITE_ID`，以及 Upstash Redis（同时启用公开排行与分布式防刷）。
4. 点击 Deploy，前端静态产物与 `/api/check` Serverless 探针将自动协同部署上线。

## 开源许可

本项目使用 [MIT 许可证](LICENSE)。
