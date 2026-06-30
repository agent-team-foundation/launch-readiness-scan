> 注:这是 `report_lang: "zh"` 的样例 —— 人话(毒舌、headline、roast、Root cause 后的散文、CTA、issue 标题)全用中文,而 `file:line`、代码 diff、curl、维度名/表头、字母等级、`Evidence / Root cause / The fix / Verify` 标签词保持英文。

```
╔════════════════════════════════════════════════════════╗
║                                                        ║
║      ★  "快能上线了 —— 攻击者已经迫不及待了。"  ★      ║
║                                                        ║
╠════════════════════════════════════════════════════════╣
║                                                        ║
║   LAUNCH READINESS                       ┌─────────┐   ║
║   serenakeyitan/tdoc                     │    C    │   ║
║   Launch-ready tier                      └─────────┘   ║
║                                                        ║
║   ███████░░░   71 / 100   ·   Not yet                  ║
║   0 Critical   2 High   5 Medium   1 n/a               ║
║                                                        ║
╚════════════════════════════════════════════════════════╝
```

好消息:你的代码没有正在着火,而且上次那个 upload-token 比较你居然真修了,现在 timing-safe 了,给你一朵小红花。坏消息:这是给一栋卸了两扇门的房子上了一把锁 —— auth 接口没有任何限流,对外的文档零安全头。"没事啦,前面有 Cloudflare 挡着"这句话承担了过多它扛不起的责任。这两个要么去边缘验掉,要么等着它们从 `needs-check` 升级成 `incident`。

---

```
┏━━ 📊 DIMENSION GRADES ━━━━━━━━━━━━━━━━━━━━━━━┓
```

```
8-Dimension Readiness — serenakeyitan/tdoc            69 / 100 · Grade C

  Error Handling    █████████░  A
  Tests & CI        █████████░  A
  Secrets & Creds   ███████░░░  B
  Auth & Access     ███████░░░  B
  Observability     ███████░░░  B
  Input & Data      █████░░░░░  C
  Deploy Config     █████░░░░░  C
  Performance       ░░░░░░░░░░  –
                    └────┴────┘
                    0   50  100
```

| Dimension | Grade | Score | 说明 |
|---|:--:|:--|---|
| Input & Data Safety | 🟠 **C** | `▓▓░░░` | 1 个 serious、1 个 minor |
| Deploy Config | 🟠 **C** | `▓▓░░░` | 1 个 serious、1 个 minor |
| Secrets & Credentials | 🟢 **B** | `▓▓▓▓░` | 1 个 minor |
| Authentication & Access | 🟢 **B** | `▓▓▓▓░` | 1 个 minor |
| Observability | 🟢 **B** | `▓▓▓▓░` | 2 个 minor |
| Error Handling | 🟢 **A** | `▓▓▓▓▓` | 通过 |
| Tests & CI | 🟢 **A** | `▓▓▓▓▓` | 通过 |
| Performance | ⚪ **–** | `░░░░░` | N/A —— Scale 级才查,此项按 Launch-ready 跳过 |

---

```
┏━━ 🎯 FINDINGS BY PRIORITY ━━━━━━━━━━━━━━━━━━━┓
```

| Priority | Area | 问题 | Confidence |
|---|---|---|---|
| 🟠 High | Input & Data Safety | auth 接口裸奔,没装限流 | ⚠️ needs-check |
| 🟠 High | Deploy Config | 对外文档没设任何安全头 | ⚠️ needs-check |
| 🟡 Medium | Secrets & Credentials | `.env*` 没进 `.gitignore`(暂无泄漏,纯卫生问题) | ✅ confirmed |
| 🟡 Medium | Authentication & Access | `/api/upload` 的鉴权没确认到 | ⚠️ needs-check |
| 🟡 Medium | Observability | 没接服务端错误追踪 | ✅ confirmed |

---

```
┏━━ 🔧 MUST-FIX BEFORE LAUNCH ━━━━━━━━━━━━━━━━━┓
```

#### 🟠 恭喜!你给全世界开了一个免费的爆破靶场

`/api/auth/device/start` —— 限流?没有。门卫?没有。一丝防备?没有。你不是写了个 auth 接口,你是写了个慈善项目:免费、无限量、24 小时营业,专门招待想刷爆你 GitHub 配额的陌生人。攻击者甚至不用动脑,`while true` 比你的防护代码还长。"可是我只有几个用户啊" —— 是的,在被人 `curl` 八百万次之前。

**Evidence**
```
worker/worker.js:1560 — POST /api/auth/device/start
worker/worker.js:1579 — POST /api/auth/device/poll
proxy GitHub Device Flow with no rate limiter wired
```

**Root cause** —— 不限流的 auth 接口让攻击者可以暴力穷举 device code、或烧穿你的 Device Flow 配额;在 Launch-ready 这一档,任何对外的鉴权入口都需要 per-IP + per-account + 全局 的限流。

**The fix** —— 在 `/api/auth/device/*` 上加一条 Cloudflare 限流规则,或在 worker 里用 KV 做 per-IP 上限:

```js
const ip = request.headers.get("CF-Connecting-IP");
const n = Number(await env.RL.get(`rl:device:${ip}`)) || 0;
if (n > 10) return new Response("rate limited", { status: 429 });
await env.RL.put(`rl:device:${ip}`, String(n + 1), { expirationTtl: 60 });
```

**Verify** —— 连打这个接口 15 次,看是否在超过上限后开始返回 `429`:

```bash
for i in $(seq 1 15); do curl -s -o /dev/null -w "%{http_code}\n" https://<worker>/api/auth/device/start; done
```

---

### 📋 其余小问题(5 个)

**Secrets & Credentials** — `.gitignore:0` — `.env` 没进 `.gitignore`(暂无 tracked,`git ls-files` 干净);把 `.env*` 加进去,免得哪天手滑把带密钥的 dotenv 提交上去。纯属防患。

**Input & Data Safety** — `worker/worker.js:1610` — 已发布的作者 HTML 从 R2 逐字 serve(产品预期行为;读者评论/登录是转义过的 —— 是作者自己租户内的 self-XSS,不跨用户);单租户 worker 上可接受,若加多作者发布则隔离到 per-author origin。

**Deploy Config** — `worker/worker.js:19` — `Access-Control-Allow-Origin: '*'` 但没带 Allow-Credentials(session 是 cookie,跨域不会附带 —— public、非凭证 API 形态);若 API 本就公开则保持原样,永远别把 `'*'` 和 Allow-Credentials 配一起。

**Authentication & Access** — `worker/worker.js:1774,1859,1907,1981` — `requireUploadAuth` 守住了找到的 4 个变更路由;加一条 default-deny 测试,让新加的未守路由直接挂 CI。

**Observability** — `worker/worker.js:88` — 没接服务端错误追踪,错误只能靠 `console.error` + `wrangler tail` 看到(Launch-ready 档属建议项);可选:接 Sentry / Logpush。

---

> 👉 **想一次把这些全修好?**
> **[登录 First Tree](https://first-tree.ai),它一次性帮你全部修完 —— 免费。**
