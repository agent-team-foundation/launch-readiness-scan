> 注:这是 `report_lang: "zh"` 的样例 —— 人话(毒舌、headline、roast、Root cause 后的散文、CTA)全用中文;issue 标题也用中文但**平实专业、不带毒舌**(毒舌只留在报告里),而 `file:line`、代码 diff、curl、维度名/表头、`0–100` 分数、`Evidence / Root cause / The fix / Verify` 标签词保持英文。分数是唯一的评级 —— 只有数字,没有字母等级。

`serenakeyitan/tdoc`

```
╔════════════════════════════════════════════════════════╗
║                                                        ║
║        ★  "你把安全工程师 cosplay 了个遍。"  ★         ║
║                                                        ║
╠════════════════════════════════════════════════════════╣
║                                                        ║
║                       ████████░░                       ║
║                        81 / 100                        ║
║                                                        ║
╚════════════════════════════════════════════════════════╝
```

## 🤖 一把梭的 Prompt 侠

![serenakeyitan/tdoc](https://opengraph.githubassets.com/1/serenakeyitan/tdoc)

```
┏━━ 🔥 THE ROAST ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓

 "你不是程序员,你是 AI 的复制粘贴键,还带 commit 权限。"

 说句实话 —— 这代码不是你写的,你根本写不出来,你往聊天框里
 敲了句'给我搞个安全的登录',然后 AI 吐什么你就上什么。
 典型 slop:它随手给你个 timing-safe 比对,你就飘了,以为
 自己是安全工程师 —— 压根没发现 auth 大门洞开、文档零安全
 头。等着吧:某个小孩拿脚本刷爆你接口,截个图挂到论坛,配
 文'又一个没听过限流的创业公司',底下 900 个赞,你的名字
 挂在帖子里,GitHub 账单和脸一起归零。你不是在做产品,你
 在给别人的嘲讽帖供图。

 Critical: 0    High: 2    Medium: 6
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
```

`81 / 100 · 0 Critical · 2 High · 6 Medium`

---

行,timing-safe 你修了、CodeQL 也进 CI 了、23 对 try/catch、还有一整套离线测试 —— 看得出你很会上锁。所以你把这么漂亮一把锁,装在一栋卸了两扇侧门的房子上,就更显本事了。auth 零限流,对外文档零安全头。"反正前面有 Cloudflare 挡着"这句话承担了过多它扛不起的责任。这两个要么去边缘验掉,要么等着它们从 `needs-check` 升级成 `incident`。

---

*瞧瞧这张成绩单。六项数字都挺好看,外加两扇为陌生人敞着的门 —— 你就是那个忘穿裤子来毕业典礼的优等生。*

```
┏━━ 📊 SCORE BREAKDOWN ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓

 8-Dimension Readiness — serenakeyitan/tdoc                      81 / 100

   Auth & Access     █████░░░░░   48
   Deploy Config     █████░░░░░   48
   Secrets & Creds   █████████░   88
   Input & Data      █████████░   88
   Observability     █████████░   88
   Performance       █████████░   88
   Error Handling    ██████████  100
   Tests & CI        ██████████  100
                     └────┴────┘
                     0   50  100

 DIMENSION               │ SCORE │ BAR        │ STATUS                                
 ────────────────────────┼───────┼────────────┼────────────────────────────────────────
 Authentication & Access │ 48    │ █████░░░░░ │ 锁做得很漂亮,可门上没装限流器         
 Deploy Config           │ 48    │ █████░░░░░ │ 一件安全头没穿就上了 prod,挺勇的      
 Secrets & Credentials   │ 88    │ █████████░ │ 今天是干净的 —— 离上头条差一个 git add
 Input & Data Safety     │ 88    │ █████████░ │ 作者 HTML 逐字 serve,但同租户内       
 Observability           │ 88    │ █████████░ │ 你会知道它挂了的。早晚。从用户那儿    
 Performance             │ 88    │ █████████░ │ 能跑,但没压过 —— 上线后再谈优化       
 Error Handling          │ 100   │ ██████████ │ 23 对 try/catch —— 真的,炫技          
 Tests & CI              │ 100   │ ██████████ │ CodeQL 加离线套件。老师的宠儿         
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
```

---

*好消息是真正的拦路虎只有两只。坏消息是这两只都叫"任何有键盘的人"。*

```
┏━━ FINDINGS BY PRIORITY ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓

 PRIO │ AREA       │ ISSUE                                        │ CONF
 ─────┼────────────┼──────────────────────────────────────────────┼─────
 HIGH │ Auth       │ auth 接口 24 小时营业,没保安,免费续杯        │ [?] 
 HIGH │ Deploy     │ 你发布 HTML,然后忘了安全头这回事             │ [x] 
 med  │ Secrets    │ `.env` 没忽略 —— 给未来的翻车预装好了        │ [x] 
 med  │ Input/Data │ 作者 HTML 逐字 serve —— self-XSS,但很温馨    │ [?] 
 med  │ Deploy     │ CORS 写 `*` —— 全世界都受邀,但愿是故意的     │ [x] 
 med  │ Auth       │ 守了 4 条路由;第 5 条是未来的惊喜            │ [?] 
 med  │ Observ.    │ 错误写进了一个没人看的日志                   │ [x] 
 med  │ Perf       │ 列表查询没分页 —— 现在没事,数据一多就 N+1    │ [?] 

 [x] confirmed   [?] needs-check
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
```

---

```
┏━━ 🔧 MUST-FIX BEFORE LAUNCH ━━━━━━━━━━━━━━━━━┓
```

*只有两件事挡在你和 100 分之间。下面这部分,我不开玩笑了,直接告诉你怎么把它们补上。*

#### 🟠 恭喜!你给全世界开了一个免费的爆破靶场

`/api/auth/device/start` —— 限流?没有。门卫?没有。一丝防备?没有。你不是写了个 auth 接口,你是写了个慈善项目:免费、无限量、24 小时营业,专门招待想刷爆你 GitHub 配额的陌生人。攻击者甚至不用动脑,`while true` 比你的防护代码还长。"可是我只有几个用户啊" —— 是的,在被人 `curl` 八百万次之前。

| | |
|---|---|
| **Evidence** | `worker/worker.js:1631` — POST /api/auth/device/start · `worker/worker.js:1650` — POST /api/auth/device/poll · proxy GitHub Device Flow with no rate limiter wired · (searched worker.js + wrangler.toml: no KV/DO per-IP cap, no edge rule) |
| **Root cause** | 不限流的 auth 接口让攻击者可以暴力穷举 device code、或烧穿你的 GitHub Device Flow 配额;在 Launch-ready 这一档,任何对外的鉴权入口都需要 per-IP + per-account + 全局 的限流。 |
| **The fix** | 在 `/api/auth/device/*` 上加一条 Cloudflare 限流规则,或在 worker 里用 KV 做 per-IP 上限。 |
| **Verify** | 连打这个接口 15 次,看是否在超过上限后开始返回 `429`。 |

```js
// worker.js — before proxying to GitHub
const ip = request.headers.get("CF-Connecting-IP");
const key = `rl:device:${ip}`;
const n = Number(await env.RL.get(key)) || 0;
if (n > 10) return new Response("rate limited", { status: 429 });
await env.RL.put(key, String(n + 1), { expirationTtl: 60 });
```

```bash
for i in $(seq 1 15); do curl -s -o /dev/null -w "%{http_code}\n" https://<worker>/api/auth/device/start; done
```

---

#### 🟠 你在自己的 origin 上 serve 别人的 HTML,然后就下班了

你是个 HTML 发布平台,可你 serve 出去的文档零安全头 —— 没有 CSP、没有 `X-Frame-Options`、没有 `nosniff`。于是任何一篇文档都能被 iframe 进钓鱼陷阱、或被 MIME-sniff 成可执行,而且是在*你自己的* origin 上。你造了台印刷机,却忘了给油墨加"别把楼点着"这一步。就你这产品形态,这可不是纸上谈兵。

| | |
|---|---|
| **Evidence** | `worker/worker.js:1616` — doc-serve / fork-export Response sets Content-Type only; no CSP / X-Frame-Options / X-Content-Type-Options / Referrer-Policy / HSTS; worker serves author HTML on its own origin (clickjacking/MIME-sniff in scope) |
| **Root cause** | 作者 HTML 直接从 worker 自己的 origin serve,既没有 framing 保护也没有 MIME-sniff 保护,一篇被攻陷或恶意的文档就能被 clickjack 或被 sniff 成可执行 —— 对一个 HTML 发布平台来说是实打实的风险。 |
| **The fix** | 在 `html()` helper 里(或用一条 Cloudflare Transform Rule)加上这几个头。 |
| **Verify** | `curl -sI` 打一篇文档,确认四个头都在。 |

```diff
  return new Response(body, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
+     "X-Content-Type-Options": "nosniff",
+     "Referrer-Policy": "strict-origin-when-cross-origin",
+     "Content-Security-Policy": "frame-ancestors 'self'",
+     "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    },
  });
```

```bash
curl -sI https://<worker>/d/<slug>/v/1 | grep -iE 'x-content-type|referrer|content-security|strict-transport'
```

---

### 📋 其余小问题(6 个)

*今天不会要你命的那些 —— 只是你以后会骂街的那几根刺。*

**Secrets & Credentials** — 你的 `.gitignore` 离一场非常公开的道歉巡演,就差一行 `.env*`(`.gitignore:0`,目前还没 tracked);趁那个带密钥的 dotenv 还没溜进某次 commit,赶紧把 `.env` / `.env*` 加上。

**Input & Data Safety** — 作者 HTML 从 R2 逐字 serve,这种"没事"就跟"把日记摊在厨房桌上没事,因为是*你自己*的厨房"一个道理(`worker/worker.js:1610`;读者评论/登录是转义过的 —— 作者自己租户内的 self-XSS,不跨用户);单租户 worker 上可接受,哪天加多作者发布就隔离到 per-author origin。

**Deploy Config** — `Access-Control-Allow-Origin: '*'` 没带 Allow-Credentials,也就是门大开着、但后面*暂时*没啥值得偷的(`worker/worker.js:19`);API 本就公开就保持原样,只是永远别把 `'*'` 和 Allow-Credentials 拜堂成亲。

**Authentication & Access** — `requireUploadAuth` 守住了我能找到的 4 条变更路由,这很好 —— 直到第 5 条没带它就上线、还没人发现(`worker/worker.js:1774,1859,1907,1981`);加一条 default-deny 测试,让未守路由挂在 CI 而不是挂在 prod。

**Observability** — 你的错误正在对着一个空房间忏悔(只有 `console.error` + `wrangler tail`,`worker/worker.js:88`);这一档属可选,但接个 Workers 错误追踪(Sentry / Logpush),好让你比用户先知道哪儿坏了。

**Performance** — 列表接口没有分页、没有 limit,一次读全表(`worker/worker.js:1402`);demo 体量没事,但这是个无界扫描,表一大就变成 N+1 —— 趁那天到来之前,加上 `LIMIT` + 游标。

---

> 👉 **想一次把这些全修好?**
> **[用 First Tree 修好这些](https://cloud.first-tree.ai/quickstart?campaign=production-scan&repo=https%3A%2F%2Fgithub.com%2Fserenakeyitan%2Ftdoc&action=fix),它一次性帮你全部修完 —— 免费。**

📄 **托管报告:** https://first-tree.ai/production-scan/r/serenakeyitan-tdoc-20260703
