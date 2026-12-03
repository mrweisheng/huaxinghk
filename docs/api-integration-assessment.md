# 线上接口接入评估（小程序登录 + 对外合同查询）

> **历史文档警告（2026-11-28）**：本文是接入前的评估记录，**正文仅作历史背景，不代表当前实现**。其中“没有我的合同接口”“服务端不校验手机号”“不记录签署人”“用户无 role”等结论均已过时，请勿引用正文作为现状依据。
>
> 当前业务关系与签署流程见 [业务与签署流程说明.md](业务与签署流程说明.md)；当前登录、资料和接口实现见 [login-and-profile.md](login-and-profile.md)。
>
> **处理状态（2026-11-24）**：下面的结论保留作背景。目前的实际实现见 [login-and-profile.md](login-and-profile.md)。各待定项的现状：
>
> | 项 | 现状 |
> |---|---|
> | Q1 合同可见范围 | 已解决：后端「签署即绑定」+ `/api/users/me/contracts`；小程序按「合同读取口径」取数，被他人签走的合同对其他登录用户不展示 |
> | Q2 API Key 持有方式 | 仍按阶段决策内置前端（未签合同全文、印信图、管理台列表在用） |
> | Q3 管理台去留 | 保留；置顶 / 催签 / 转发统计为本地模拟数据 |
> | Q4 签署人留痕 | 后端已记录签署用户（`signed_user_id`）；手机号由服务端强制 |
> | Q5 手机号是否签署前置 | 服务端已强制（未授权返回 403） |
> | Q6 公司主体名 | 已统一到 `utils/config.js` 的 `COMPANY_NAME`（华星资源开发有限公司，与合同模板一致），待业务确认 |
> | Q7 繁简转换边界 | 已定：去掉切换功能，界面固定香港繁体（文案直接写在代码里）；合同内容后端返回什么就显示什么。繁简对照表只用于管理台搜索比对 |
> | Q8 列表是否显示金额 | 列表不显示，详情显示 |
> | Q9 分页 | 接口无分页；超过 200 条给出提示，管理台改用服务端 `client` / `type` 筛选 |
> | Q10 旧合同 | 2026-11-22 之前的一律 404，提示「合同不存在或已撤回」 |
> | Q11 `review_status` | 未使用 |
> | Q12 登出语义 | 登出后界面保持未登录（启动仍静默换 token） |
>
> 风险清单里 R5、R6、R7、R8、R9、R11、R12、R15、R16、R17 已处理；R1（key 在包内）、R10（域名 / 备案）仍需上线前确认。

评估对象：

- `E:\华星客服\简体\contract-agent\docs\小程序用户登录接口说明.md`
- `E:\华星客服\简体\contract-agent\docs\对外合同查询接口说明.md`

评估范围：本仓库（微信小程序）现有登录、资料、合同列表/详情、签署、管理员、游客示例的模拟实现。

结论：**接口本身可对接**，登录侧基本是"换实现"，合同侧需要新增 blocks 渲染层；但存在 **3 个必须先定方案的阻塞项**（见第 6 节 Q1–Q3），否则做出来会出现"任何用户都能看到全部客户合同"和"API Key 随包泄漏"。

---

## 0. 结论摘要

| 维度 | 判断 |
|---|---|
| 登录 / 资料 / 手机号 / 头像 | 可纯替换，改动集中在 `utils/api.js` + 2 个弹层组件 |
| 合同列表 / 详情 | 查询可替换，但**渲染模型完全不同**（clauses → blocks），需新增渲染组件；列表卡片字段不足，需改版 |
| 签署 | 可替换，但签名产物形态（本地文件 → base64 dataurl）和幂等语义（重复签 → 409）都要改 |
| 管理员（置顶/催签/转发/全量） | 线上**无任何对应接口**，且线上用户无 role 概念 |
| 游客示例 | 线上无样例接口，建议保留本地 mock，但要把数据整形为 blocks |
| 入口路由 | `pages/index/index.js` 依赖同步 `peek()` 读本地 DB，接线上后必须改异步 |

原文 `utils/api.js` 顶部注释称"接入真实后台时仅替换本文件实现，页面代码零改动"——**这个前提不成立**。页面依赖了 `pinned / reminds / forwards / role / customerName / profileCompleted / sigPath / clauses / amount` 等 mock 专有字段，其中多数线上没有。

---

## 1. 两套线上接口的调用链路

### 1.1 服务与域名

- 生产环境：`https://contract.eazycar.top`（HTTPS 443，Let's Encrypt 自动续期）
- 两套接口**同一域名、不同前缀**：`/api/auth`、`/api/users`（用户体系）与 `/api/open`（合同）
- 鉴权**互不相通**（文档明确）：用户接口只认 `Authorization: Bearer <token>`；合同接口只认 `X-API-Key`。拿登录 token 查不了合同，拿 API Key 查不了用户资料。

### 1.2 登录链路（用户体系）

| 步骤 | 方法 路径 | 鉴权 | 入参 | 出参 | 错误 |
|---|---|---|---|---|---|
| 静默登录/自动建户 | POST `/api/auth/wx-login` | 无 | `{code}`（`wx.login()` 一次性、5 分钟） | `{token, expires_in_days:30, user:{id,nickname,phone,avatar_url,created_at}}` | 401 code 无效；503 服务端未配 `WX_APPID/WX_APP_SECRET`（整体关闭） |
| 绑定手机号 A | POST `/api/auth/phone` | Bearer | `{code}`（`open-type="getPhoneNumber"`） | `{ok:true, user}` | 422 |
| 绑定手机号 B | POST `/api/auth/phone` | Bearer | `{phone}` 8–15 位纯数字 | 同上 | 422 |
| 我的资料 | GET `/api/users/me` | Bearer | — | `user` | 401 |
| 改昵称 | PATCH `/api/users/me` | Bearer | `{nickname}` 1–30 字 | `user` | 422 |
| 上传头像 | POST `/api/users/me/avatar` | Bearer | multipart 字段 `file`/`image`；或裸字节 `image/png|jpeg`；或 `{image: dataurl}` | `{ok:true, user}`（`avatar_url` 带 `?v=n`） | 413/422 |
| 读头像 | GET `/api/users/{user_id}/avatar` | **无** | — | 512×512 JPEG | 404 |
| 登出 | POST `/api/auth/logout` | Bearer | — | `{ok:true}` | 幂等 |

要点：

1. **token 不透明、30 天、可吊销**，没有 refresh 接口。续期方式是"每次启动重新 `wx-login` 换新 token"。
2. **没有 `expires_at` 绝对时间**，只有 `expires_in_days`，前端需本地换算并自己判断过期。
3. `wx-login` **首次登录自动建户**——接入后每个打开小程序的微信用户都会在服务端产生一条用户记录（昵称为空），这与当前"登录只换 openid、不产生资料"的话术需要同步调整。
4. `avatar_url` 是完整 https 地址，可直接给 `<image src>`；读头像不需要鉴权。
5. 手机号接口返回的 `user.phone` 是**完整号码**，脱敏要在前端做（现有 mock 是服务端存脱敏号）。

### 1.3 合同链路（对外查询）

| 用途 | 方法 路径 | 备注 |
|---|---|---|
| 列表 | GET `/api/open/contracts?client=&type=&limit=` | 返回 `{total, items[]}`；item 字段：`no,type,client,mode,currency,filename,created_at,review_status,signed,signed_at` |
| 详情 | GET `/api/open/contracts/{no}` | `{no,type,type_label,client,signed,signed_at,blocks[],content_available,content{form,payment}}` |
| 下载 docx | GET `/api/open/contracts/{no}/file` | 已签返回已签版 |
| 公司印信 | GET `/api/open/company-seal.png`、`/api/open/company-sign.png` | 透明 PNG |
| 提交签名 | POST `/api/open/contracts/{no}/signature` | body `{image:"data:image/png;base64,..."}`；成功 `{ok,no,signed_filename}`；409 已签 |
| 取签名图 | GET `/api/open/contracts/{no}/signature` | 未签 404 |

要点：

1. **可见范围**：只有 `2026-11-22`（含）之后生成的合同；更早的一律 404（与不存在同义）。
2. `blocks` 是合同全文，`kind` 取值 `meta / title / subtitle / h / p / table / sign`，`sign` 恒为最后一块，带 `stamped`；表格 `rows` 是二维字符串数组。
3. 公司侧 = `rows` 文本含「华星」的一格；客户签名图要叠在另一格的空段（空行即图片位）。版式 A（双方两列）与版式 B（高才移民四列两行）叠图位置不同。
4. `content.form` 按 `type` 字段不同；`content_available=false` 表示老单无 form.json 存档，但 `blocks` 仍可用。
5. 列表**不返回合同标题和金额**，只有 `type` / `client` / `filename` / `currency`。详情才有 `type_label` 与金额。
6. 列表只有 `limit`，**没有 offset/page**；超限靠 `total` 判断是否被截断。

### 1.4 鉴权方式

```
小程序启动
  └─ wx.login → code
       └─ POST /api/auth/wx-login {code}      ← 无鉴权
            └─ {token, user}                   ← 存本地，之后 Authorization: Bearer <token>

合同查询
  └─ GET /api/open/contracts/...               ← Header: X-API-Key: <key>
       图片类（<image> 带不了头）              ← 用 ?key=<key>
```

两套凭证都要在小程序侧持有：**Bearer token 可理解，X-API-Key 放在包体里则完全暴露**（见风险 R1）。

### 1.5 小程序侧必要配置

1. 微信后台「开发管理 → 服务器域名」把 `contract.eazycar.top` 同时加入 **request / uploadFile / downloadFile** 三个列表（缺 downloadFile 会导致 docx 下载与 canvas 叠图失败；缺 uploadFile 导致头像上传失败）。
2. 域名必须 HTTPS + 有效证书 + TLS 1.2 以上；微信要求域名已完成 **ICP 备案**（需确认 `eazycar.top` 备案状态与主体）。
3. 开发者工具里的「不校验合法域名」**只对本机有效**，真机必须后台配置；联调期建议用真机 + 体验版验证一次。
4. `<image src="https://...">` 不走域名白名单，叠印信/签名图用 `<image>` 可直接显示；若用 canvas `drawImage` 叠图，则必须先 `wx.downloadFile`（需 downloadFile 白名单）。
5. 《用户隐私保护指引》需补充/核对：微信登录标识（openid）、手机号、头像、手写签名图像；现有 `pages/doc/doc.js` 文案需同步。
6. 手机号能力前置条件不变：企业主体 + 认证 + 手机号资源包。

---

## 2. 现状差距逐项对照

### 2.1 登录与身份

| 现状 | 线上能力 | 处理方式 | 说明 |
|---|---|---|---|
| [app.js](../app.js) L14 `api.silentLogin()` | `wx-login` | 纯替换 | 启动即调用，本身就是"登录 + 拿 user"，不再需要两段式 |
| [utils/api.js](../utils/api.js) `doSilentLogin()` L109–131 | `wx-login` | 纯替换 | mock 的 `openid/token/expiresAt` 全部丢弃；改为存 `token` + `user`，本地算 30 天过期 |
| 同文件 `getIdentity/setIdentity` L67–73 | 无 openid 下发 | 删除或只留 token | 线上不返回 openid，只有 `user.id` |
| 同文件 `login()` L138–159 | 无对应 | 语义失效 | 线上没有"把 openid 绑到客户档案"这一步，也没有 `role` / `customerName`；`login-sheet` 的"登录"按钮退化为"刷新资料"，可保留交互但不再产生新身份 |
| 同文件 `logout()` L161–165 | `POST /api/auth/logout` | 纯替换 + 一处决策 | 必须调接口吊销 token；但**登出后是否立刻静默重登**需决策，否则登出无意义 |
| `withAuth()` L384–393 | 401 → 重登 → 重放 | 逻辑可复用 | 把 `silentLogin(true)` 换成真实 wx-login 即可；需防死循环，并区分"open 接口 401（key 错）" |
| `session` 结构 | `user` 结构 | 字段映射 | `nickname`→`nickname`、`avatarUrl`→`avatar_url`、`phoneMasked`→前端脱敏 `phone`、`profileCompleted`→`!!(nickname && avatar_url)`；`role/customerName/openid` 无来源 |

### 2.2 资料 / 手机号 / 头像

| 现状 | 线上能力 | 处理方式 | 说明 |
|---|---|---|---|
| `updateProfile()` L196–221（一次调用改昵称+头像+手机） | PATCH `/users/me`、POST `/users/me/avatar`、POST `/auth/phone` 三个接口 | 需拆 | [profile-sheet.js](../components/profile-sheet/profile-sheet.js) `onSave()` L86–110 需串行两次请求（先传头像拿 URL，再 PATCH 昵称） |
| `uploadAvatar()` L225–237（copyFile 到 USER_DATA_PATH） | multipart 上传 | 纯替换 | `wx.uploadFile`，`name:'file'`，Header 带 Bearer；返回 `avatar_url`。全局 `Constants` 里连 baseUrl 都没有，需新建 |
| `bindPhone()` L241–253 + [utils/phone.js](../utils/phone.js) | `/auth/phone` 方式 A/B | 替换 + 保留 | 方式 B（手动输入）是官方支持的正式路径，现有"开发环境模拟手机号"弹窗可直接转正；校验规则从 `/^1\d{10}$/` 改为 **8–15 位纯数字**（含香港 8 位） |
| [phone-sheet.js](../components/phone-sheet/phone-sheet.js) L39–51 | 同上 | 小改 | 成功后需把 `user.phone` 脱敏后再回传页面 |

### 2.3 合同列表

| 现状 | 线上能力 | 处理方式 | 说明 |
|---|---|---|---|
| `myContracts()` L286–301，靠 `db.received[customerName]` 过滤 | 只有 `client` / `type` / `limit` | **阻塞** | 线上没有"按 openid/手机号查询我的合同"的接口，文档也写明「我的合同」尚未实现。直接列全部 = 所有客户合同互相可见 |
| [list.js](../pages/list/list.js) `toItems()` L37–50 取 `title/amount/date` | 列表无 `title`、无金额 | 页面改动 | 卡片改为：类型标签（本地 `type→label` 映射）、客户名、`created_at`、签署状态；金额只能进详情看，或后端补字段 |
| 已签卡片显示 `sigPath` 签名图 L71–73 | 列表无签名图 | 页面改动 | 列表只显示状态；签名图进详情再取 |
| `api.peek().db.pinned` 排序 L72 | 无 | 删除 | 依赖同步读本地 DB |
| `stats`（全部/已签/待签） | 可由 `items` 计算 | 小改 | 注意 `limit` 截断时统计不准 |
| 时间字段 `util.fmt(ts)` | 字符串 `"2026-11-18 15:30:12"` | 需新增解析 | 直接用 `new Date('YYYY-MM-DD HH:mm:ss')` 在 iOS 会 `Invalid Date`，需把 `-` 换 `/` |

### 2.4 合同详情与渲染（差距最大的一处）

| 现状 | 线上能力 | 处理方式 |
|---|---|---|
| [getContract()](../utils/api.js) L255–269 返回 `{contract, signed, pinned, forwards, reminds, partyA}` | `GET /open/contracts/{no}` 返回 `blocks` / `content` | 替换返回体；`pinned/reminds/forwards` 无来源，相关 UI 删除或恒为空 |
| `contract` 字段：`id/no/title/sub/partyB/idNo/amount/amountCn/date/customer/clauses[]` | `no/type/type_label/client/signed/signed_at/blocks/content` | **模型不兼容**，需适配层 |
| [contract-paper](../components/contract-paper/contract-paper.js) 只渲染 `clauses[{h,p}]` | 7 种 block（含二维表格、签署版式） | **新增渲染组件**，不是替换 |
| 甲方名来自本地常量 `PARTY_A`（`华星商务服务有限公司`） | 例子里是 `华星资源开发有限公司` | 应以 blocks 文本为准；主体名差异需确认（见 Q6） |
| [contract.js](../pages/contract/contract.js) `makeSeal()` L216–237 + `utils/seal.js`（已删除） canvas 画章 | `company-seal.png` / `company-sign.png` | 删掉自绘章，改为叠图；`stamped=false` 时不叠 |
| 签署区显示 `signed.nickname / sigText / no / time` | 只有 `signed_at` + 签名图 | UI 改写 |
| 阅读进度门禁 L90–118 | 纯前端行为 | 保留，但注意它不是安全边界 |

### 2.5 签署

| 现状 | 线上能力 | 处理方式 | 说明 |
|---|---|---|---|
| `sign()` L323–350，入参 `{sigPath}` 本地文件路径 | `{image: dataurl}` | 替换 | [sign.js](../pages/sign/sign.js) `onConfirm()` L223–257 需改为：canvas 导出 → `readFile({encoding:'base64'})` → 拼 `data:image/png;base64,` |
| 幂等：已签则原样返回记录 L334 | 重复提交 **409** | 语义要改 | 409 应提示"已签署"并回详情刷新，不能当普通失败 |
| 签署前强制手机号 L327–328 | 服务端**不校验** | 决策 | 变成纯前端约束，可被绕过（见 R4） |
| 记录 `userId/phoneMasked/nickname/time` | 请求体无签署人信息 | **能力缺失** | 线上只合成图片，不记录"谁签的"（见 R3） |
| 签名图规格 | 透明 PNG、宽 ≥600px、横条比例、≤2MB | 需改 | 当前画布宽度取屏幕宽，导出需按 dpr/倍率确保 ≥600px；需校验体积 |

### 2.6 管理员

| 现状 | 线上能力 | 处理方式 |
|---|---|---|
| [admin.js](../pages/admin/admin.js) 全量列表、`togglePin`、`remind`、转发记录 | 无接口；无 role | **阻塞**：要么砍掉管理台，要么后端新增接口与角色体系 |
| 列表 `role === 'admin'` 跳转 | `user` 无 role | 需本地白名单（不安全）或后端下发 |

### 2.7 游客示例与入口路由

| 现状 | 处理方式 |
|---|---|
| `guestSamples()` L272–284 + `GUEST_SAMPLES` | 线上无样例接口，**保留本地 mock**；建议把样例数据整形为 blocks，让同一个渲染组件吃两种数据，避免维护两套 |
| [index.js](../pages/index/index.js) L12–54 用 `peek()` 同步判断 `session/db.signed/db.received` | **必须改异步**：等 `loginReady` → 视情况请求详情/列表再决定 redirect。当前"550ms 后跳转"在弱网下会跳错 |
| [dev-reset.js](../components/dev-reset/dev-reset.js) `resetDemo()` 清 3 个本地键 | 新增 token/user 键也要清；正式版不应清服务端 token |

---

## 3. 建议的目标结构

只列结构，不含实现：

```
utils/
  request.js        新增：baseUrl、wx.request Promise 封装、超时、Bearer 注入、
                    401→重登→重放一次、HTTP status → {code,msg} 归一、错误文案映射
  auth.js           新增：wxLogin / me / updateNickname / uploadAvatar / bindPhone / logout
  contracts.js      新增：list / detail / sign / download / sealUrl / signatureUrl
  adapt.js          新增：blocks/content → 页面视图模型；type→label；日期解析；繁简策略
  api.js            保留为门面（同名导出），内部改调上面两个模块，减少页面改动
  mock.js           只保留 GUEST_SAMPLES（整形为 blocks），删除 CONTRACTS / CUSTOMERS / MOCK_ADMINS / seed
components/
  contract-blocks/  新增：blocks 渲染（h/p/table/meta/title/subtitle/sign + 印信/签名叠加）
  contract-paper    保留给游客示例，或与 contract-blocks 合并
```

保留 `api.js` 同名导出的价值：`list.js / contract.js / sign.js / profile-sheet.js` 的调用点不用全改；但返回结构变化导致的数据读取必须改，不能承诺"零改动"。

---

## 4. 接入顺序与依赖

```
P0 决策（阻塞项 Q1–Q3 必须先定）
 │
 ├─ P1 基础设施：request 封装 + token 管理 + 错误码归一 + 域名/备案/证书
 │      └─ 依赖：无。先打通 POST /api/auth/wx-login 的联调
 │
 ├─ P2 登录与资料（依赖 P1 的 token）
 │      2.1 wx-login 启动即登，存 token+user
 │      2.2 GET /users/me 校验 token 有效
 │      2.3 PATCH 昵称、uploadFile 头像（依赖 uploadFile 域名）
 │      2.4 手机号绑定（依赖认证主体 + 隐私指引）
 │      └─ 产物：可信的 user 身份 + 401 自愈链路
 │
 ├─ P3 合同读取（依赖 P1 的 key，不依赖 P2 的 token —— 这点要注意）
 │      3.1 列表接口联调，确定可见范围口径（Q1 的结论）
 │      3.2 详情接口联调，落 blocks 数据结构
 │      3.3 contract-blocks 渲染 + 样式规范（字号/颜色/表格/签署版式）
 │      3.4 列表卡片改版（类型标签、客户、日期、状态）
 │      └─ 依赖：3.2 完成后才能做 3.3；3.3 完成后 2.4 的"签署前手机号"才有落脚点
 │
 ├─ P4 签署（依赖 P3 的详情能渲染出 sign 块）
 │      4.1 canvas 高清导出 + base64 + ≤2MB 校验
 │      4.2 POST signature（409 单独处理）
 │      4.3 已签态复核（重取详情）+ GET signature 叠图
 │      4.4 印信图叠加（stamped 判定 / 版式 A、B）
 │
 └─ P5 收尾
       5.1 管理台取舍（Q3 结论）
       5.2 游客示例整形 + 入口路由改异步
       5.3 隐私指引 / 用户协议 / docs 文案更新（含"自动建户"表述）
       5.4 真机验证：域名白名单、证书、iOS 日期解析、弱网降级
```

关键依赖关系（容易踩错）：

- **合同查询不依赖登录 token**，只依赖 API Key。所以"先登录再查合同"不是技术必需，而是业务/可见范围要求；若 Q1 的答案是"按手机号关联"，那 P3 才真正依赖 P2.4。
- 签署接口也只认 API Key，不认 token。因此"未登录不能签署"是纯前端门禁。
- 入口路由（P5.2）必须在 P2/P3 之后改，否则无法判断某 `no` 是否可直达详情。

---

## 5. 风险清单

| 编号 | 风险 | 等级 | 说明 |
|---|---|---|---|
| R1 | **API Key 随小程序包分发** | 高 | 文档示例直接把 `<OPEN_API_KEY>` 写在客户端；小程序包可被解包，key 一旦泄漏即可拉取全部合同（客户名、证件、金额）。`?key=` 还会留在 URL/日志里。缓解：加一层自己的中转服务，或只在服务端持有 key |
| R2 | **无按用户过滤 → 越权查看** | 高 | 接口只有 `client/type/limit`。若列表直接展示全部，等于把所有客户合同公开给任意登录用户 |
| R3 | **签署无签署人身份与审计** | 高 | 提交体只有图片，服务端不记录 openid/手机号/时间（除 `signed_at`）。与当前"留存 userId+手机号"的设计目标相反，出纠纷时无法证明谁签的 |
| R4 | 手机号强制验证仅存于前端 | 中高 | 服务端不校验，绕过小程序直接调接口即可签署 |
| R5 | 登出与"每次启动自动重登"冲突 | 中 | `wx-login` 每次启动换新 token，登出后下一次启动又自动建/登，登出形同虚设。需要"登出后暂停自动登录直到用户主动操作"的策略 |
| R6 | 合同正文自动繁简转换 | 中 | 现有展示层对所有文案做 `zh.t()`。法律文本自动转繁有歧义风险（一简对多繁、专有名词），建议只转 UI 标签，正文原样 |
| R7 | 日期解析 | 中 | `"2026-11-18 15:30:12"` 在 iOS 需 `replace(/-/g,'/')` 才不报 Invalid Date |
| R8 | 列表无分页 | 中 | 只有 `limit`，无 offset。合同量大时无法取全，`total` 与 `items.length` 不一致要处理 |
| R9 | 错误码含义不统一 | 中 | 两套接口都用 401/404：open 的 401 = key 错（不能触发重登），auth 的 401 = token 失效。必须按前缀分流，否则会死循环重登 |
| R10 | 域名/证书/备案 | 中 | 三处白名单 + ICP 备案 + 证书链；开发者工具通过不代表真机通过 |
| R11 | 公司主体名不一致 | 中 | 文档示例为「华星资源开发有限公司」，本仓库为「华星商务服务有限公司」。`docx` 生成侧与小程序展示侧需统一 |
| R12 | 服务未配置时整体关闭 | 中 | auth 前缀 503、open 前缀 403。小程序需降级到游客示例，而不是白屏或反复 toast |
| R13 | 老合同不可见 | 低 | 2026-11-22 前的单一律 404；用户可能追问"我的老合同去哪了"，需业务话术 |
| R14 | `content_available=false` / `stamped=false` | 低 | 前者摘要卡为空（blocks 正常）；后者不叠印信图 |
| R15 | 重复签署返回 409 | 低 | 现有逻辑是幂等返回，需改为"提示已签 + 回详情刷新" |
| R16 | 本地缓存键污染 | 低 | 现有 `hx_*_v2` 是 mock 结构，接入真实 token 建议新键 `hx_token_v3/hx_user_v3` 并在启动清旧键 |
| R17 | 头像上传规格 | 低 | `chooseAvatar` 可能给 JPG，原图 ≤5MB、需 PNG/JPG；超限要提示 |
| R18 | `review_status` 语义未定义 | 低 | 列表有该字段但文档未说明取值与是否影响展示/签署 |
| R19 | 无 refresh token | 低 | 只能重登，重登会刷新 30 天，但会重建/更新服务端用户记录 |

---

## 6. 待确认问题清单

### 阻塞（不定就无法开工）

1. **Q1 合同可见范围**：接口只支持 `client` / `type` / `limit`。用户在小程序里应该看到"自己"的合同，但拿不到"按 openid/手机号 → 合同"的映射。是（a）后端新增用户维度接口；（b）前端按 `client=用户姓名` 过滤（需用户先填姓名，且有猜测风险）；（c）暂时全量可见（不可接受）？
2. **Q2 API Key 的持有方式**：接受 key 打进小程序包吗？若不接受，是否新增一层中转（自有后端/云函数），或由服务端下发短期票据？这决定了 P3 的整体架构。
3. **Q3 管理台去留**：置顶、催签、转发记录、全量合同在线上无接口、用户也无 role。是砍掉管理台、保留为本地演示，还是后端补接口？

### 重要（影响交互与合规）

4. **Q4 签署人留痕**：签署时是否要把 openid/手机号/时间一并上报并在服务端留存？现接口不支持。
5. **Q5 手机号是否仍是签署前置**：线上不校验，是否仍要求（业务/合规），若要求则需服务端配合，否则只是前端提示。
6. **Q6 公司主体名**：模板里的「华星资源开发有限公司」与小程序文案「华星商务服务有限公司」以哪个为准？
7. **Q7 繁简转换边界**：合同正文允许前端自动转繁吗？建议只转 UI，正文原样。
8. **Q8 列表是否要显示金额**：线上列表不返回金额，只能进详情。是否接受卡片不显示金额？
9. **Q9 分页**：`limit` 上限多少？是否需要 `offset`/`page`？超过上限如何取全？
10. **Q10 旧合同**：2026-11-22 之前的合同在小程序如何呈现/解释？
11. **Q11 `review_status`**：取值含义？未通过审核的单是否应在小程序展示或允许签署？
12. **Q12 登出语义**：登出后是否禁止自动静默重登？否则用户点"退出"会被立刻登回去。

### 一般（实现细节，可边做边定）

13. `content_available=false` 时列表/详情卡片如何降级展示？
14. 未签合同取签名图 404 是否要静默忽略（建议是）？
15. docx 下载/预览是否要作为功能交付（需要 downloadFile 域名 + `wx.openDocument`）？
16. 香港 8 位手机号与现有 11 位校验的落库/展示规则？
17. 头像超 5MB 或非方图时，前端预检还是交给服务端裁剪报错？
18. token 能否补充绝对过期时间 `expires_at`，避免前端按天换算？
19. 错误响应是否带可直接展示的中文 `msg`？还是需要前端按码映射文案？
20. 是否有测试环境 / 独立测试 key？生产域名是否已完成备案？
21. 签名画布导出的最小宽度（≥600px）如何保证——按 dpr 放大导出，还是固定 1200×480 画布？
