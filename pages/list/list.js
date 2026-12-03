// pages/list/list.js — 合同列表：游客可浏览本地示例合同，点击详情时才触发登录（审核合规）
// 登录用户的列表来自服务端「我的合同」：本人已签合同 + 本人的一份示例合同（可签），
// 外加分享落地看过的未签合同（本地记录）。
const api = require('../../utils/api')
const config = require('../../utils/config')
const util = require('../../utils/util')

// 办理资料状态文案（已签合同；服务端在合同上带 doc_status）
const DOC_TEXT = {
  none: '待提交', draft: '待完善', reviewing: '審核中', correction: '需補正', done: '已齊全'
}

// 業務識別（2026-12-03 卡片視覺重設計）：圖標 + 色帶按業務類型編碼
const BIZ = {
  car: { ic: '🚗', band: '#0e9f6e' },
  car_buy: { ic: '🚙', band: '#0f766e' },
  transfer_gx: { ic: '🔄', band: '#2f7fd6' },
  transfer_ns: { ic: '🔄', band: '#2f7fd6' },
  new_port: { ic: '🛂', band: '#8b5cf6' },
  immigration: { ic: '🎓', band: '#d97706' },
}
const BIZ_SAMPLE = { ic: '📄', band: '#8a94a3' }

Page({
  data: {
    guest: false,
    session: null,
    companyName: config.COMPANY_NAME,
    items: [],
    stats: { all: 0, signed: 0, pending: 0 },
    filter: 'all', // all | pending | signed
    totalHint: '', // 服务端命中数超过单次返回上限时的提示
    loaded: false,
    error: '',
    showLogin: false,
    showProfile: false,
    loginReason: '登入後可查閱公司發送給您的合約',
    sampleId: 's1'
  },

  onShow() {
    const session = api.getSession()
    if (session && session.role === 'admin') {
      wx.redirectTo({ url: '/pages/admin/admin' })
      return
    }
    this.setData({ session, guest: !session, companyName: config.COMPANY_NAME })
    if (session) this.load()
    else this.loadGuest()
  },

  toItems(items) {
    return items.map(it => {
      // 業務識別（2026-12-03 卡片視覺重設計）：圖標+色帶按業務類型編碼
      const c = it.contract
      const biz = c.sample ? BIZ_SAMPLE : (BIZ[c.type] || BIZ_SAMPLE)
      return {
      id: c.id,
      title: c.title,
      no: c.no,
      amount: c.amount,
      client: c.partyB || '',
      band: biz.band, ic: biz.ic,
      docTotal: c.docTotal || 0,
      docDone: c.docDone || 0,
      keyFacts: c.keyFacts || [],
      date: c.date,
      // 示例合同：游客看的是本地样例（只读）；登录用户的是服务端下发的本人示例（可签）
      sample: !!c.sample,
      signed: !!it.signed,
      pinned: !!it.pinned,
      docStatus: c.docStatus || '',
      docText: DOC_TEXT[c.docStatus] || '',
      sigPath: it.signed ? it.signed.sigPath : '',
      sigText: it.signed ? it.signed.sigText : '',
      timeText: it.signed ? util.fmtShort(it.signed.time) : ''
      }
    })
  },

  // 游客：写死的示例合同，可滑动浏览，无需登录
  async loadGuest() {
    const res = await api.guestSamples()
    if (res.code !== 0) return
    this.setData({ items: this.toItems(res.data.items), stats: res.data.stats, loaded: true, error: '', totalHint: '' })
  },

  async load() {
    const res = await api.myContracts()
    if (res.code === 401) {
      this.setData({ guest: true, session: null, error: '', totalHint: '' })
      this.loadGuest()
      return
    }
    if (res.code !== 0) {
      // 加载失败留在本页给出重试入口，不跳转
      this.setData({ error: res.msg || '載入失敗', loaded: false })
      return
    }
    const d = res.data
    const items = this.toItems(d.items)
    // 【模拟数据·本地演示】置顶优先排序（置顶状态存本地）
    items.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0))
    // served 是服务端本次返回的条数（不含本地记录的待签），total 是命中总数
    const served = d.served || 0
    this.setData({
      items,
      stats: d.stats,
      loaded: true,
      error: '',
      totalHint: d.total > served ? `僅顯示前 ${served} 份，共 ${d.total} 份` : ''
    })
  },

  retry() {
    this.load()
  },

  setFilter(e) {
    this.setData({ filter: e.currentTarget.dataset.f })
  },

  // 是否本地游客样例：公开只读样例，不设登录门禁
  isGuestSample(id) {
    return api.isGuestSample(id)
  },

  openSample(id) {
    wx.navigateTo({ url: `/pages/contract/contract?id=${id}&mode=sample` })
  },

  // 点进详情才做登录校验；本地样例不设门禁，弹层说明目的、可拒绝
  openContract(e) {
    const id = e.currentTarget.dataset.id
    if (this.isGuestSample(id)) {
      this.openSample(id)
      return
    }
    if (this.data.guest) {
      this._afterLogin = id
      this.setData({ showLogin: true, loginReason: '登入後可查閱公司發送給您的合約' })
      return
    }
    wx.navigateTo({ url: `/pages/contract/contract?id=${id}` })
  },

  // 「去签署」同样先进入合同详情，滑到底部后才能手写签名
  goSign(e) {
    const id = e.currentTarget.dataset.id
    if (this.isGuestSample(id)) {
      this.openSample(id)
      return
    }
    if (this.data.guest) {
      this._afterLogin = id
      this.setData({ showLogin: true, loginReason: '登入後可查閱並確認您的合約' })
      return
    }
    wx.navigateTo({ url: `/pages/contract/contract?id=${id}` })
  },

  // 办理资料入口（已签合同的资料状态条）
  goMaterials(e) {
    const id = e.currentTarget.dataset.id
    if (id) wx.navigateTo({ url: '/pages/materials/materials?no=' + id })
  },

  onLoginTap() {
    this.setData({ showLogin: true, loginReason: '登入後可查閱並確認您的合約' })
  },

  onLoginSuccess() {
    this.setData({ showLogin: false })
    wx.showToast({ title: '登入成功', icon: 'success', duration: 900 })
    const target = this._afterLogin
    this._afterLogin = null
    this.onShow()
    // 登录前点的是某份合同：登录后直接进入详情
    if (target) {
      setTimeout(() => wx.navigateTo({ url: `/pages/contract/contract?id=${target}` }), 350)
    }
  },

  // 个人资料只由用户主动打开（点头像或头部的「點按頭像完善資料」）。
  // 不在登录后自动弹：昵称和头像都是选填，之前每次登录都弹，打断用户查阅和签署。
  openProfile() {
    if (!api.getSession()) {
      this.setData({ showLogin: true, loginReason: '登入後可設定頭像暱稱' })
      return
    }
    this.setData({ showProfile: true })
  },

  onProfileClose() {
    this.setData({ showProfile: false, session: api.getSession() })
  },

  onProfileSaved(e) {
    const session = (e.detail && e.detail.session) || api.getSession()
    this.setData({ session, showProfile: false })
  },

  onLoginClose() {
    this._afterLogin = null
    this.setData({ showLogin: false })
  },

  // 拒绝登录也可继续体验：只读浏览示例合同
  onSampleBrowse(e) {
    this.setData({ showLogin: false })
    wx.navigateTo({ url: `/pages/contract/contract?id=${e.detail.id}&mode=sample` })
  },

  onLogout() {
    wx.showModal({
      title: '登出',
      content: '登出後需重新 WeChat 登入才能查看合約',
      confirmText: '登出',
      confirmColor: '#d0342c',
      success: async r => {
        if (!r.confirm) return
        await api.logout()
        wx.reLaunch({ url: '/pages/index/index' })
      }
    })
  },

  // 列表卡片含金额等资料，右上角转发一律用通用封面与入口，避免微信默认截屏
  onShareAppMessage() {
    return {
      title: '華星合同簽 · 合約查閱',
      path: '/pages/index/index',
      imageUrl: '/assets/share-cover.jpg',
      imagePath: '/assets/share-cover.jpg'
    }
  }
})
