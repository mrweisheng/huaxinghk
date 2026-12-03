// utils/api.js — 数据接口层（真实线上接口）
// 后端：contract-agent（https://contract.eazycar.top），接口文档见
//   E:\华星客服\简体\contract-agent\docs\小程序用户登录接口说明.md
//   E:\华星客服\简体\contract-agent\docs\对外合同查询接口说明.md
// 约定不变：返回 { code, msg, data }，code=0 成功，401 未登录，403 无权限。
//
// 鉴权分两套：
//   1) 用户接口（登录/资料/我的合同/本人签署）：Authorization: Bearer <token>
//   2) 对外查询接口（未签合同全文/印信图/管理台全量列表）：X-API-Key（全局钥匙，内置前端）
// 合同归属：签署即绑定——客户走 /api/users/me/contracts/{no}/signature 提交签名，
// 成功那一刻合同自动绑定当前登录用户。
//
// 合同读取口径（与文档一致）：
//   - 已登录：优先走 /api/users/me/contracts/{no}（本人合同、本人的示例合同、管理员全量）；
//     未签的正式合同签字前「无主」，在 me 接口里是 404，这时退回对外接口取全文
//   - 已被他人签走的合同，对其他登录用户按「不存在」处理，不展示
//   - 未登录（游客）：只走对外接口，详情页做模糊门禁
//   - 示例合同：服务端给每个普通用户下发一份（编号 9 开头，可签可下载），只在 me 接口可见，
//     对外接口对示例合同一律 404
//
// 文字口径：界面面向香港用户，本文件里的提示文案直接以香港繁体书写。
//   - 合同内容（标题、正文、客户名等）后端返回什么就显示什么，这里不做任何转换；
//   - 后端自己返回的提示是简体，按 SERVER_MSGS 换成本地繁体，没收录的按状态码给通用提示。
//
// 【模拟数据·服务端无对应接口】置顶 / 催签次数 / 转发统计：全部存本地 storage
// （换设备即丢），仅作交互演示，见 local() 相关函数。
// 游客示例合同：服务端示例只对登录用户下发，未登录游客看的仍是本地写死样例
// （utils/mock.js），只读、不支持签署。
const config = require('./config')
const mock = require('./mock')
const util = require('./util')

const SESSION_KEY = 'hx_session_v3'
const IDENTITY_KEY = 'hx_identity_v3'
const LOCAL_KEY = 'hx_local_v3'
// hx_lang 是已去掉的「简 / 繁」切换留下的语言设置，一并清掉
const LEGACY_KEYS = ['hx_db_v1', 'hx_db_v2', 'hx_session', 'hx_session_v2', 'hx_identity', 'hx_identity_v2', 'hx_lang']

// 版本升级时清掉旧缓存（含 mock 时代的本地合同库），避免测试数据串到真实环境
try { LEGACY_KEYS.forEach(k => wx.removeStorageSync(k)) } catch (e) { /* ignore */ }

const ok = data => ({ code: 0, msg: 'ok', data })
const fail = (code, msg) => ({ code, msg, data: null })

// —— 提示文案 ——
// 服务端提示「原文 → 本地繁体」。键是后端的简体原文，必须保持简体才能对上。
const SERVER_MSGS = {
  '合同不存在': '合約不存在',
  '合同文件不存在': '合約檔案不存在',
  '未登录或会话已过期': '未登入或登入已失效',
  '请先授权手机号再签署': '請先驗證手機號碼再簽署',
  '该合同已签署': '該合約已簽署',
  '该合同已被签署': '該合約已被簽署',
  '该合同已签署过（如需重签请先联系作废已签版）': '該合約已簽署（如需重簽，請先聯絡本公司作廢已簽版本）',
  '手机号格式不正确': '手機號碼格式不正確',
  '缺少 code 或 phone': '未能取得手機號碼授權',
  '微信未返回手机号': 'WeChat 沒有返回手機號碼',
  '昵称须为 1-30 个字符': '暱稱須為 1-30 個字',
  '图片为空或超过 5MB 上限': '圖片是空的，或超過 5MB 上限',
  '头像必须是 PNG 或 JPG': '頭像必須是 PNG 或 JPG 圖片',
  '图片像素过大，请换一张小一点的图': '圖片像素過大，請換一張較小的圖片',
  '图片无法解析，请换一张 PNG/JPG': '無法讀取圖片，請換一張 PNG 或 JPG',
  '签名图不是合法的 base64': '簽名圖格式不正確，請重新簽署',
  '签名图必须是 PNG 格式（建议透明底）': '簽名圖必須是 PNG 格式（建議透明底）',
  '签名图过大（上限 2MB）': '簽名圖過大（上限 2MB），請清除後重寫',
  '该合同模板缺少客户签署格，无法合成签名': '此合約的模板沒有客戶簽署欄，無法加入簽名',
  '该合同模板缺少客户签名栏，无法合成签名': '此合約的模板沒有客戶簽名欄，無法加入簽名',
  '微信登录未启用（服务器未配置 WX_APPID/WX_APP_SECRET）': 'WeChat 登入暫未開放，請稍後再試',
  '对外查询接口未启用（服务器未配置 OPEN_API_KEY）': '查詢服務暫未開放',
  'API Key 不正确': '查詢服務設定有誤',
  '合同尚未签署，暂不能提交资料': '請先完成簽署，再提交辦理資料',
  '该合同类型没有资料配置': '此業務暫無需上傳的資料',
  '照片不能超过 10MB': '相片不能超過 10MB，請壓縮後重試',
  '不支持的图片格式': '暫不支援此圖片格式',
  '该资料正在审核中，如需修改请先联系公司': '此資料正在核驗中，如需修改請先聯絡本公司',
  '该资料已核验通过，不能修改': '此資料已核驗通過，無需再修改',
  '请先完成必填资料再提交': '請先完成必填資料再提交',
  '请先填写内容': '請先填寫內容',
  '资料已提交，无需重复提交': '資料已提交，無需重複提交'
}
const STATUS_MSGS = {
  400: '請求內容有誤',
  401: '未登入或登入已失效',
  403: '您沒有權限進行此操作',
  404: '合約不存在或已撤回',
  409: '該合約已簽署',
  413: '提交的內容過大',
  422: '提交的內容不符合要求',
  503: '服務暫未開放'
}
function localMsg(statusCode, detail) {
  if (SERVER_MSGS[detail]) return SERVER_MSGS[detail]
  // 没收录的服务端提示不直接给用户看（是简体），记一条日志方便排查
  if (detail && detail !== STATUS_MSGS[statusCode]) console.warn('[api] 未收錄的服務端提示', statusCode, detail)
  return STATUS_MSGS[statusCode] || `請求失敗（${statusCode}）`
}

// —— 本地存储 ——
function getSession() {
  try { return wx.getStorageSync(SESSION_KEY) || null } catch (e) { return null }
}
function setSession(s) {
  if (s) wx.setStorageSync(SESSION_KEY, s)
  else wx.removeStorageSync(SESSION_KEY)
  const app = getApp()
  if (app && app.globalData) app.globalData.session = s
}
function getIdentity() {
  try { return wx.getStorageSync(IDENTITY_KEY) || null } catch (e) { return null }
}
function setIdentity(id) {
  if (id) wx.setStorageSync(IDENTITY_KEY, id)
  else wx.removeStorageSync(IDENTITY_KEY)
}
// 【模拟数据·服务端无接口】置顶 / 催签 / 转发全部存本地；viewed 记录分享落地看过的待签合同
function local() {
  let d = null
  try { d = wx.getStorageSync(LOCAL_KEY) } catch (e) { /* ignore */ }
  if (!d) d = { pinned: {}, reminds: {}, forwards: [], viewed: [] }
  if (!d.viewed) d.viewed = []
  return d
}
function saveLocal(d) { wx.setStorageSync(LOCAL_KEY, d) }

// —— 网络封装 ——
function detailMsg(res) {
  const d = res.data
  let detail = ''
  if (d && typeof d.detail === 'string') detail = d.detail
  else if (d && typeof d.msg === 'string') detail = d.msg
  return localMsg(res.statusCode, detail)
}
// auth: 'bearer' 用户 token | 'key' 对外查询钥匙 | 省略则不带鉴权
function request(method, path, opts = {}) {
  return new Promise(resolve => {
    const header = Object.assign({ 'Content-Type': 'application/json' }, opts.header || {})
    if (opts.auth === 'bearer') {
      const id = getIdentity()
      if (!id || !id.token) return resolve(fail(401, '未登入'))
      header.Authorization = 'Bearer ' + id.token
    } else if (opts.auth === 'key') {
      header['X-API-Key'] = config.OPEN_API_KEY
    }
    wx.request({
      url: config.BASE_URL + path,
      method,
      data: opts.data,
      header,
      timeout: 15000,
      success: res => {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(ok(res.data))
        else resolve(fail(res.statusCode, detailMsg(res)))
      },
      fail: () => resolve(fail(-1, '網絡異常，請稍後重試'))
    })
  })
}

function wxLoginCode() {
  return new Promise((resolve, reject) => {
    wx.login({
      success: r => (r.code ? resolve(r.code) : reject(new Error('empty code'))),
      fail: reject
    })
  })
}

// —— 视图模型适配：服务端数据 → 页面沿用的 contract / signed 结构 ——
const COLORS = ['#07c160', '#3f8cff', '#e5484d', '#f5a623', '#8b5cf6']
function colorOf(name) {
  let h = 0
  for (let i = 0; i < (name || '').length; i++) h = (h + name.charCodeAt(i)) >>> 0
  return COLORS[h % COLORS.length]
}
function maskPhone(p) {
  const s = String(p || '')
  if (/^1\d{10}$/.test(s)) return s.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2')
  if (s.length >= 6) return s.slice(0, 2) + '****' + s.slice(-2)
  return s ? '****' : ''
}
// 公司名从 blocks 里提取（含「华星」的格），不同业务主体可能不同。
// 「华星」是用来匹配后端内容的词，必须保持简体
function companyOf(blocks) {
  for (const b of blocks || []) {
    if (!Array.isArray(b.rows)) continue
    for (const row of b.rows) {
      for (const cell of row) {
        const m = String(cell).match(/华星[^\n｜|，,：:]*/)
        if (m) return m[0].trim()
      }
    }
  }
  return config.COMPANY_NAME
}
// 已签信息（页面沿用的 signed 结构）。sigPath 由调用方按取数来源填：
// me 接口 → fetchSignature 的临时文件路径；对外接口列表 → 带 key 的图片地址
function signedVm(no, signedAt, sigPath) {
  return {
    time: util.parseTime(signedAt) || Date.now(),
    no,
    sigPath: sigPath || '',
    sigText: '',
    nickname: '',
    phoneMasked: ''
  }
}
// 对外接口的签名图地址：<image> 带不了鉴权头，用 ?key= 参数。示例合同在这里是 404，
// 所以只有管理台全量列表（不含示例）用它做缩略图。
function sigImageUrl(no) {
  return `${config.BASE_URL}/api/open/contracts/${no}/signature?key=${config.OPEN_API_KEY}`
}
// 签名图走 me 接口（Bearer）：<image> 带不了请求头，用 wx.downloadFile 取成临时文件路径。
// 未签 / 无权查看返回空串。结果按合同编号缓存在内存，列表反复刷新不重复下载。
const sigCache = {}
function fetchSignature(no) {
  if (sigCache[no]) return sigCache[no]
  const id = getIdentity()
  if (!id || !id.token) return Promise.resolve('')
  sigCache[no] = new Promise(resolve => {
    wx.downloadFile({
      url: `${config.BASE_URL}/api/users/me/contracts/${no}/signature`,
      header: { Authorization: 'Bearer ' + id.token },
      timeout: 15000,
      success: res => {
        const path = res.statusCode === 200 && res.tempFilePath ? res.tempFilePath : ''
        // 没取到（未签 / 网络 / 鉴权失败）不缓存，下次刷新列表会重试
        if (!path) delete sigCache[no]
        resolve(path)
      },
      fail: () => { delete sigCache[no]; resolve('') }
    })
  })
  return sigCache[no]
}
// 详情（blocks 全文）→ contract 视图模型。
// 合同内容（标题、正文、客户名、证件号、金额）后端返回什么就显示什么，这里不做转换。
// title 是界面上的标题（导航栏 / 分享标题），用本地的业务类型名。
function adaptDetail(d) {
  const form = (d.content && d.content.form) || {}
  const blocks = d.blocks || []
  const subB = blocks.find(b => b.kind === 'subtitle')
  const amountNum = form.total_price != null ? form.total_price : form.total_fee
  const currency = d.currency || form.currency || 'CNY'
  const client = d.client || form.client_name || ''
  return {
    id: d.no, no: d.no, type: d.type,
    title: TYPE_LABELS[d.type] || d.type_label || '合約',
    sub: subB ? subB.text : '',
    partyB: client,
    idNo: form.client_id || '',
    amount: amountNum != null ? util.fmtMoney(amountNum, currency) : '',
    amountCn: '',
    date: util.fmtDateCn(form.sign_date || d.created_at),
    customer: { nick: client.slice(-2) || '客戶', color: colorOf(client) },
    blocks,
    content: d.content || null,
    contentAvailable: !!d.content_available,
    currency, filename: d.filename || '', createdAt: d.created_at || '',
    docStatus: d.doc_status || '',
    sample: isServerSample(d.no)
  }
}
// 业务类型名（type 取值与 docs 字段表一致）。服务端的 type_label 是简体，
// 界面统一用这份本地的繁体名；TYPE_OPTIONS 供管理台类型筛选
const TYPE_LABELS = {
  car: '賣車（車輛買賣）', car_buy: '收車（車輛收購）',
  transfer_gx: '高新過戶', transfer_ns: '納稅過戶',
  new_port: '粵Z新辦', immigration: '高才移民'
}
const TYPE_OPTIONS = [
  { key: 'car', label: '賣車' }, { key: 'car_buy', label: '收車' },
  { key: 'transfer_gx', label: '高新過戶' }, { key: 'transfer_ns', label: '納稅過戶' },
  { key: 'new_port', label: '粵Z新辦' }, { key: 'immigration', label: '高才移民' }
]
// 列表项（无 blocks）→ 轻量 contract 视图模型
function adaptLite(it) {
  const client = it.client || ''
  const amt = (it.amount !== null && it.amount !== undefined && it.amount !== '')
    ? util.fmtMoney(Number(it.amount), it.currency || 'HKD') : ''
  return {
    id: it.no, no: it.no, type: it.type,
    title: (TYPE_LABELS[it.type] || it.type_label || it.type || '合約').split('（')[0],
    sub: '', partyB: client, idNo: '',
    amount: amt, amountCn: '',
    date: util.fmtDateCn(it.created_at),
    customer: { nick: client.slice(-2) || '客戶', color: colorOf(client) },
    blocks: null, content: null, contentAvailable: false,
    currency: it.currency || '', filename: it.filename || '', createdAt: it.created_at || '',
    docStatus: it.doc_status || '',
    docTotal: it.doc_total || 0, docDone: it.doc_done || 0,
    keyFacts: it.key_facts || [],
    sample: isServerSample(it.no)
  }
}
// 游客示例：clauses 转 blocks，与真实合同走同一套渲染
function sampleBlocks(c) {
  const blocks = [
    { kind: 'title', text: c.title },
    { kind: 'meta', text: `合約編號：${c.no}    簽訂日期：${c.date}` }
  ]
  ;(c.clauses || []).forEach(cl => {
    blocks.push({ kind: 'h', text: cl.h })
    blocks.push({ kind: 'p', text: cl.p.replace('{AMT}', c.amount).replace('{AMTCN}', c.amountCn) })
  })
  blocks.push({ kind: 'sign', rows: [[`甲方（蓋章）：${mock.PARTY_A}`, `乙方（簽字）：${c.partyB}`]], stamped: false })
  return blocks
}
function sampleContract(c) {
  return { ...c, blocks: sampleBlocks(c), customer: c.customer || { nick: '示例', color: '#07c160' } }
}
// 【模拟数据】本地写死的游客样例（utils/mock.js）：只读，不支持签署 / 下载
function sampleById(id) { return mock.GUEST_SAMPLES.find(c => c.id === id) || null }
function isGuestSample(id) { return !!sampleById(id) }
// 服务端示例合同：每个普通用户一份，编号以 9 开头共 11 位（与正式合同 YYYYMMDD 编号不会撞号）
function isServerSample(no) { return /^9\d{10}$/.test(String(no || '')) }

// —— 静默登录：wx.login → /api/auth/wx-login 换 token + user（首登自动建户）——
let identityPromise = null
function silentLogin(force) {
  if (identityPromise && !force) return identityPromise
  identityPromise = doSilentLogin(force).then(
    r => { identityPromise = null; return r },
    e => { identityPromise = null; throw e }
  )
  return identityPromise
}
async function doSilentLogin(force) {
  const cached = getIdentity()
  if (!force && cached && cached.expiresAt > Date.now()) return cached

  const code = await wxLoginCode()
  const res = await request('POST', '/api/auth/wx-login', { data: { code } })
  if (res.code !== 0) throw new Error(res.msg)
  const d = res.data
  const identity = {
    token: d.token,
    expiresAt: Date.now() + (d.expires_in_days || 30) * 24 * 3600 * 1000,
    user: d.user
  }
  setIdentity(identity)
  // 已有业务会话时用最新 user 刷新（角色 / 资料以服务端为准），避免用户被莫名踢出
  const s = getSession()
  if (s) setSession(buildSession(d.user, identity, s.loginAt))
  return identity
}

function buildSession(user, identity, loginAt) {
  const serverRole = user.role || 'user'
  return {
    openid: 'u' + user.id, // 前端标识；真实 openid 只在服务端
    userId: user.id,
    token: identity.token,
    expiresAt: identity.expiresAt,
    nickname: user.nickname || '',
    avatarUrl: user.avatar_url || '',
    phoneMasked: maskPhone(user.phone),
    role: (serverRole === 'admin' || serverRole === 'super') ? 'admin' : 'customer',
    serverRole,
    profileCompleted: !!(user.nickname && user.avatar_url),
    loginAt: loginAt || Date.now()
  }
}

// —— 业务登录：静默登录成功后，用服务端 user 建立会话（角色由服务端决定）——
async function login() {
  const identity = await silentLogin()
  const session = buildSession(identity.user, identity)
  setSession(session)
  return ok(session)
}

async function logout() {
  await request('POST', '/api/auth/logout', { auth: 'bearer' }) // 幂等，失败也清本地
  setSession(null)
  setIdentity(null)
  return ok(null)
}

// 清掉本地落盘的笔迹 / 头像文件（历史 mock 遗留）
function clearGeneratedFiles() {
  try {
    const fs = wx.getFileSystemManager()
    const dir = wx.env.USER_DATA_PATH
    fs.readdir({
      dirPath: dir,
      success: r => {
        (r.files || []).filter(f => /^(sig|avatar)_/.test(f)).forEach(f => {
          try { fs.unlinkSync(`${dir}/${f}`) } catch (e) { /* ignore */ }
        })
      }
    })
  } catch (e) { /* ignore */ }
}

// 重置演示数据（仅开发/演示）：清本地缓存与登录态，并吊销服务端 token。
// 注意：不会删除服务端已签合同与用户资料。
function resetDemo() {
  request('POST', '/api/auth/logout', { auth: 'bearer' })
  ;[SESSION_KEY, IDENTITY_KEY, LOCAL_KEY].concat(LEGACY_KEYS).forEach(k => {
    try { wx.removeStorageSync(k) } catch (e) { /* ignore */ }
  })
  setSession(null)
  setIdentity(null)
  clearGeneratedFiles()
  return ok(true)
}

// —— 资料 ——
// 我的资料：以服务端为准刷新本地会话（昵称 / 头像 / 手机号 / 角色可能在别处变更）
async function refreshProfile() {
  const s = getSession()
  if (!s) return fail(401, '未登入')
  const res = await request('GET', '/api/users/me', { auth: 'bearer' })
  if (res.code !== 0) return res
  setSession(buildSession(res.data, getIdentity(), s.loginAt))
  return ok(getSession())
}

// 昵称：用户主动填写，可跳过、可随时修改
async function updateProfile({ nickname } = {}) {
  const s = getSession()
  if (!s) return fail(401, '未登入')
  const name = typeof nickname === 'string' ? nickname.trim() : ''
  if (name && name !== s.nickname) {
    const res = await request('PATCH', '/api/users/me', { auth: 'bearer', data: { nickname: name } })
    if (res.code !== 0) return res
    setSession(buildSession(res.data.user, getIdentity(), s.loginAt))
  }
  return ok(getSession())
}

// 头像上传：wx.uploadFile → 服务端裁剪 512×512 → 返回完整 https 地址
async function uploadAvatar(tempPath) {
  const s = getSession()
  if (!s) return fail(401, '未登入')
  if (!tempPath) return ok(s.avatarUrl || '')
  const id = getIdentity()
  const res = await new Promise(resolve => {
    wx.uploadFile({
      url: config.BASE_URL + '/api/users/me/avatar',
      filePath: tempPath,
      name: 'file',
      header: { Authorization: 'Bearer ' + (id ? id.token : '') },
      timeout: 30000,
      success: r => {
        let body = null
        try { body = typeof r.data === 'string' ? JSON.parse(r.data) : r.data } catch (e) { /* ignore */ }
        if (r.statusCode >= 200 && r.statusCode < 300 && body) return resolve(ok(body))
        // 服务端给的拒绝原因（格式 / 体积上限）换成繁体后给用户看
        const detail = body && typeof body.detail === 'string' ? body.detail : ''
        resolve(fail(r.statusCode, localMsg(r.statusCode, detail)))
      },
      fail: () => resolve(fail(-1, '網絡異常，請稍後重試'))
    })
  })
  if (res.code !== 0) return res
  setSession(buildSession(res.data.user, id, s.loginAt))
  return ok(res.data.user.avatar_url || '')
}

// 手机号绑定：方式 A getPhoneNumber code；方式 B 手动输入（8-15 位纯数字）
async function bindPhone({ code, phone } = {}) {
  const s = getSession()
  if (!s) return fail(401, '未登入')
  if (!code && !phone) return fail(400, '未能取得手機號碼授權')
  if (!code && !/^\d{8,15}$/.test(String(phone))) return fail(422, '手機號碼格式不正確')
  const res = await request('POST', '/api/auth/phone', {
    auth: 'bearer',
    data: code ? { code } : { phone: String(phone) }
  })
  if (res.code !== 0) return res
  setSession(buildSession(res.data.user, getIdentity(), s.loginAt))
  return ok({ phoneMasked: maskPhone(res.data.user.phone) })
}

// —— 合同查询 ——
// me 接口的合同请求；token 失效时重新 wx-login 换新 token 后重试一次
const getMine = withAuth(no => request('GET', `/api/users/me/contracts/${no}`, { auth: 'bearer' }))
// 合同详情。opts.sig=false：只为摘要 / 分享卡片图取数时跳过签名图下载（已签合同少一次网络请求）
async function getContract(id, opts) {
  const guest = sampleById(id)
  if (guest) {
    return ok({
      contract: sampleContract(guest),
      signed: guest.sampleSigned || null,
      pinned: false, forwards: [], reminds: 0,
      partyA: mock.PARTY_A
    })
  }

  const s = getSession()
  let d = null
  let mine = false
  if (s) {
    const res = await getMine(id)
    if (res.code === 0) { d = res.data; mine = true }
    else if (res.code !== 404) return res // 网络异常等：原样返回，不降级到对外接口
  }
  if (!d) {
    const res = await request('GET', `/api/open/contracts/${id}`, { auth: 'key' })
    if (res.code !== 0) return res
    // 已登录却在 me 接口看不到、对外接口又显示已签：被别人签走了，按「不存在」处理
    if (s && res.data.signed) return fail(404, '合約不存在或已撤回')
    d = res.data
  }
  const contract = adaptDetail(d)
  const signed = d.signed ? signedVm(d.no, d.signed_at) : null
  if (signed && !(opts && opts.sig === false)) signed.sigPath = mine ? await fetchSignature(d.no) : ''
  const loc = local()
  // 未签的正式合同记入本地「待签」列表（服务端无待签列表接口）
  if (!mine && !d.signed) {
    loc.viewed = [{ no: d.no, at: Date.now() }].concat(loc.viewed.filter(v => v.no !== d.no)).slice(0, 50)
    saveLocal(loc)
  }
  return ok({
    contract,
    signed,
    pinned: !!loc.pinned[id],
    forwards: loc.forwards.filter(f => f.cid === id),
    reminds: loc.reminds[id] || 0,
    partyA: companyOf(d.blocks)
  })
}

// 下载合同 docx（已签返回已签版）。走 me 接口：本人合同 / 本人示例 / 管理员全量。
// 成功返回临时文件路径，页面直接交给 wx.openDocument。
function downloadContract(no) {
  if (isGuestSample(no)) return Promise.resolve(fail(400, '示例合約不支援下載'))
  const id = getIdentity()
  if (!id || !id.token) return Promise.resolve(fail(401, '未登入'))
  return new Promise(resolve => {
    wx.downloadFile({
      url: `${config.BASE_URL}/api/users/me/contracts/${no}/file`,
      header: { Authorization: 'Bearer ' + id.token },
      timeout: 30000,
      success: res => {
        if (res.statusCode === 200 && res.tempFilePath) return resolve(ok(res.tempFilePath))
        const map = { 401: '未登入或登入已失效', 404: '合約不存在，或您沒有權限下載' }
        resolve(fail(res.statusCode, map[res.statusCode] || `下載失敗（${res.statusCode}）`))
      },
      fail: () => resolve(fail(-1, '下載失敗，請檢查網絡'))
    })
  })
}

// 游客示例列表：本地写死样例，无需登录（审核合规：先体验后登录）
async function guestSamples() {
  const items = mock.GUEST_SAMPLES.map(c => ({ contract: sampleContract(c), signed: c.sampleSigned || null }))
  return ok({
    guest: true,
    items,
    stats: {
      all: items.length,
      signed: items.filter(i => i.signed).length,
      pending: items.filter(i => !i.signed).length
    }
  })
}

// 我的合同：服务端下发（本人已签合同 + 本人的一份示例合同；管理员为全部正式合同）
// + 待签（分享落地看过的未签合同，本地 viewed 记录，逐份取详情核实）
async function myContracts() {
  const s = getSession()
  if (!s) return fail(401, '未登入')
  const res = await request('GET', '/api/users/me/contracts?limit=200', { auth: 'bearer' })
  if (res.code !== 0) return res
  const served = (res.data.items || []).length
  const loc = local()
  const items = (res.data.items || []).map(it => {
    const contract = adaptLite(it)
    // 签没签以服务端 signed 为准：未签的示例合同也在这个列表里
    const signed = it.signed ? signedVm(it.no, it.signed_at) : null
    return { contract, signed, pinned: !!loc.pinned[it.no] }
  })
  // 已签的取签名图（me 接口，Bearer）
  await Promise.all(items.filter(i => i.signed).map(async i => {
    i.signed.sigPath = await fetchSignature(i.contract.no)
  }))
  const signedNos = {}
  items.forEach(i => { signedNos[i.contract.no] = true })
  // 待签：分享落地看过的合同，取详情确认仍未签才展示；已签 / 失效的从本地记录清掉
  const pendingNos = loc.viewed.filter(v => !signedNos[v.no]).slice(0, 20)
  const keep = []
  for (const v of pendingNos) {
    const r = await request('GET', `/api/open/contracts/${v.no}`, { auth: 'key' })
    if (r.code === 0 && !r.data.signed) {
      items.push({ contract: adaptDetail(r.data), signed: null, pinned: !!loc.pinned[v.no] })
      keep.push(v)
    } else if (r.code === 0 && r.data.signed) {
      // 已被签（可能本人刚签完服务端列表延迟，或他人代签）：不再作为待签展示
    } else if (r.code !== 404 && r.code !== -1) {
      keep.push(v)
    }
  }
  const pendingSet = {}
  pendingNos.forEach(v => { pendingSet[v.no] = true })
  // 已签的从待签记录清掉；本轮未处理的（超出条数上限）原样保留。
  // 取数期间（下载签名图、逐份核实）本地数据可能被别的操作改过，这里重新读一次再写，
  // 避免用开头的旧副本覆盖掉置顶 / 转发记录
  const cur = local()
  cur.viewed = keep.concat(cur.viewed.filter(v => !signedNos[v.no] && !pendingSet[v.no]))
  saveLocal(cur)
  return ok({
    items,
    // 服务端单次最多返回 200 条，total 是命中总数，超出时由页面提示
    total: res.data.total || served,
    served,
    stats: {
      all: items.length,
      signed: items.filter(i => i.signed).length,
      pending: items.filter(i => !i.signed).length
    }
  })
}

// 管理台全量列表：对外接口（key）+ 服务端角色判定
// opts.client / opts.type：服务端筛选（客户名模糊 / 业务类型精确，可叠加）。
// 单次最多 200 条，total 是命中总数；超出时页面提示并改用筛选参数缩小范围。
async function allContracts(opts) {
  const s = getSession()
  if (!s) return fail(401, '未登入')
  if (s.role !== 'admin') return fail(403, '無管理員權限')
  const qs = ['limit=200']
  if (opts && opts.client) qs.push('client=' + encodeURIComponent(opts.client))
  if (opts && opts.type) qs.push('type=' + encodeURIComponent(opts.type))
  const res = await request('GET', '/api/open/contracts?' + qs.join('&'), { auth: 'key' })
  if (res.code !== 0) return res
  const loc = local()
  const items = (res.data.items || []).map(it => ({
    contract: adaptLite(it),
    signed: it.signed ? signedVm(it.no, it.signed_at, sigImageUrl(it.no)) : null,
    pinned: !!loc.pinned[it.no],
    fwdCount: loc.forwards.filter(f => f.cid === it.no).length
  }))
  return ok({
    items,
    total: res.data.total || items.length,
    stats: {
      all: items.length,
      signed: items.filter(i => i.signed).length,
      pending: items.filter(i => !i.signed).length,
      pinned: items.filter(i => i.pinned).length
    }
  })
}

// 签署：本人走 me 接口（Bearer），成功即绑定到当前登录用户。
// dataUrl：签名画板导出的 data:image/png;base64,...（透明底，宽≥600px，≤2MB）
async function sign(id, { dataUrl }) {
  const s = getSession()
  if (!s) return fail(401, '未登入')
  if (!s.phoneMasked) return fail(403, '簽署前請先驗證手機號碼')
  if (!dataUrl) return fail(400, '缺少簽名筆跡')
  // 本地游客样例不能签；服务端下发的示例合同（编号 9 开头）可以签
  if (isGuestSample(id)) return fail(400, '示例合約不支援簽署')
  const res = await request('POST', `/api/users/me/contracts/${id}/signature`, {
    auth: 'bearer',
    data: { image: dataUrl }
  })
  if (res.code !== 0) return res
  // 签完从本地待签记录移除
  const loc = local()
  loc.viewed = loc.viewed.filter(v => v.no !== id)
  saveLocal(loc)
  return ok({
    time: Date.now(),
    no: id,
    canDocs: !isServerSample(id),
    sigPath: dataUrl, // 本地即时展示；复看时从服务端取签名图
    sigText: '',
    nickname: s.nickname || 'WeChat 用戶',
    phoneMasked: s.phoneMasked,
    signedFilename: res.data.signed_filename || '',
    bound: !!res.data.bound
  })
}

// —— 办理资料：签署后按清单提交照片 / 填写信息，公司逐项核验 ——
// 清单由服务端按业务类型下发（doc_templates 快照）；资料图片一律私有存储，
// <image> 带不了 Bearer 头，统一用 wx.downloadFile 取临时路径（按 URL 缓存）。
async function materials(no) {
  if (isGuestSample(no)) return fail(400, '示例合約不支援資料提交')
  return request('GET', `/api/users/me/contracts/${no}/materials`, { auth: 'bearer' })
}
// 单项上传一张照片（multipart，服务端限 10MB/张；一项可多张，如身份证正反面）
// replaceIdx>=0：圖級替換——原位頂掉被標記需重拍的那張（2026-12-03）
function uploadMaterial(no, itemId, tempPath, replaceIdx) {
  const id = getIdentity()
  if (!id || !id.token) return Promise.resolve(fail(401, '未登入'))
  const q = (replaceIdx !== undefined && replaceIdx !== null && replaceIdx >= 0)
    ? '?replace_idx=' + replaceIdx : ''
  return new Promise(resolve => {
    wx.uploadFile({
      url: `${config.BASE_URL}/api/users/me/contracts/${no}/materials/${itemId}/upload${q}`,
      filePath: tempPath,
      name: 'file',
      header: { Authorization: 'Bearer ' + id.token },
      timeout: 60000,
      success: r => {
        let body = null
        try { body = typeof r.data === 'string' ? JSON.parse(r.data) : r.data } catch (e) { /* ignore */ }
        if (r.statusCode >= 200 && r.statusCode < 300 && body) return resolve(ok(body))
        const detail = body && typeof body.detail === 'string' ? body.detail : ''
        resolve(fail(r.statusCode, localMsg(r.statusCode, detail)))
      },
      fail: () => resolve(fail(-1, '網絡異常，請稍後重試'))
    })
  })
}
// 信息类资料（电话号码 / 邮箱等）：直接保存文字
function saveMaterialInfo(no, itemId, value) {
  return request('PUT', `/api/users/me/contracts/${no}/materials/${itemId}`, {
    auth: 'bearer',
    data: { value: String(value || '').trim() }
  })
}
// 删除一项资料里的一张照片（草稿阶段；已退回的项可先删旧照再重传）
function deleteMaterialFile(no, itemId, fileIndex) {
  return request('DELETE', `/api/users/me/contracts/${no}/materials/${itemId}?file=${fileIndex}`, { auth: 'bearer' })
}
// 确认提交：草稿 → 公司逐项核验；必填资料不齐服务端会拒绝
function submitMaterials(no) {
  return request('POST', `/api/users/me/contracts/${no}/materials/submit`, { auth: 'bearer' })
}
// 资料图片临时路径。未取到（无权 / 网络）不缓存，页面下次刷新会重试
const docFileCache = {}
// 圖級替換後失效單張縮略圖緩存（2026-12-03）：同 no/item/idx 需重新下載新圖
function invalidateDocFile(no, itemId, idx) {
  delete docFileCache[`${no}/${itemId}/${idx}`]
}

function fetchMaterialFile(no, itemId, idx) {
  const key = `${no}/${itemId}/${idx}`
  if (docFileCache[key]) return docFileCache[key]
  const id = getIdentity()
  if (!id || !id.token) return Promise.resolve('')
  docFileCache[key] = new Promise(resolve => {
    wx.downloadFile({
      url: `${config.BASE_URL}/api/users/me/contracts/${no}/materials/${itemId}/file?i=${idx}`,
      header: { Authorization: 'Bearer ' + id.token },
      timeout: 20000,
      success: r => {
        const path = r.statusCode === 200 && r.tempFilePath ? r.tempFilePath : ''
        if (!path) delete docFileCache[key]
        resolve(path)
      },
      fail: () => { delete docFileCache[key]; resolve('') }
    })
  })
  return docFileCache[key]
}

// ——【模拟数据·服务端无接口】置顶 / 催签 / 转发统计 ——
// 服务端无对应接口，以下全部存本地 storage，仅作交互演示，换设备即丢。
async function togglePin(id) {
  const s = getSession()
  if (!s || s.role !== 'admin') return fail(403, '無管理員權限')
  const d = local()
  d.pinned[id] = !d.pinned[id]
  if (!d.pinned[id]) delete d.pinned[id]
  saveLocal(d)
  return ok(!!d.pinned[id])
}

async function remind(id) {
  const s = getSession()
  if (!s || s.role !== 'admin') return fail(403, '無管理員權限')
  const d = local()
  d.reminds[id] = (d.reminds[id] || 0) + 1
  saveLocal(d)
  return ok(d.reminds[id])
}

// 微信原生转发无法获知最终会话对象，仅记录“发起转发”事件（本地演示）
async function logForward(id) {
  const s = getSession()
  if (!s) return fail(401, '未登入')
  const d = local()
  d.forwards.push({ cid: id, by: s.nickname || 'WeChat 用戶', time: Date.now() })
  saveLocal(d)
  return ok(d.forwards[d.forwards.length - 1])
}

// 401 统一兜底：重新 wx-login 换新 token 后重试一次
function withAuth(fn) {
  return async function (...args) {
    let res = await fn.apply(null, args)
    if (res && res.code === 401) {
      try { await silentLogin(true) } catch (e) { /* ignore */ }
      if (getSession()) res = await fn.apply(null, args)
    }
    return res
  }
}

module.exports = {
  getSession, getIdentity, silentLogin, login, logout, resetDemo,
  refreshProfile: withAuth(refreshProfile),
  updateProfile: withAuth(updateProfile),
  uploadAvatar: withAuth(uploadAvatar),
  bindPhone: withAuth(bindPhone),
  guestSamples, getContract, downloadContract,
  isGuestSample, isServerSample, TYPE_OPTIONS,
  myContracts: withAuth(myContracts),
  allContracts: withAuth(allContracts),
  sign: withAuth(sign),
  materials: withAuth(materials),
  uploadMaterial: withAuth(uploadMaterial),
  saveMaterialInfo: withAuth(saveMaterialInfo),
  deleteMaterialFile: withAuth(deleteMaterialFile),
  submitMaterials: withAuth(submitMaterials),
  fetchMaterialFile,
  invalidateDocFile,
  togglePin: withAuth(togglePin),
  remind: withAuth(remind),
  logForward: withAuth(logForward)
}
