// pages/contract/contract.js — 合同详情：preview 模糊门禁 / full 待签 / signed 已签 / admin 管理 / sample 游客样例
// 合同全文由服务端 blocks 渲染（contract-paper 组件）；印信图为线上真实图片。
// 未登录（preview）：纸面撑满一屏，信息在上、登录门禁在纸面底部。
// 转发卡片图是合同纸面的缩略（share-canvas 组件现画），未登录转发时姓名 / 证件号脱敏。
const api = require('../../utils/api')
const util = require('../../utils/util')
const { paperTitle } = require('../../components/contract-paper/paper-model')
const { cardModel } = require('../../components/share-canvas/card')

Page({
  data: {
    id: '',
    mode: 'preview',
    contract: null,
    signed: null,
    partyA: '',
    pinned: false,
    forwards: [],
    reminds: 0,
    forwardBy: '華星客戶服務',
    fromShare: false,
    progress: 0,
    progressPct: 0,
    readBottom: false,
    intoView: '',
    canBack: true,
    fmtTime: '',
    loaded: false,
    // 未登录时滚动区内容的最小高度（px）：样式里的 min-height: 100% 不生效的机型由 measure() 补上
    innerMinHeight: 0,
    showLogin: false,
    hasSession: false,
    loginReason: '登入後可查閱公司發送給您的合約'
  },

  onLoad(options) {
    this.setData({
      id: options.id || '',
      fromShare: options.from === 'share',
      canBack: getCurrentPages().length > 1
    })
    // 转发人昵称：转发时带在分享路径里；没有则回退到默认的「华星客服」
    this._by = options.by ? util.qs(options.by) : ''
    this._viewH = 0
    if (!this.data.id) {
      wx.reLaunch({ url: '/pages/list/list' })
    }
  },

  onShow() {
    // 签署页返回后刷新签署状态
    this.load()
  },

  async load() {
    const res = await api.getContract(this.data.id)
    if (res.code !== 0) {
      wx.showToast({ title: res.msg || '載入失敗', icon: 'none' })
      setTimeout(() => wx.reLaunch({ url: '/pages/index/index' }), 1200)
      return
    }
    const { contract, signed, pinned, reminds, partyA } = res.data
    const forwards = res.data.forwards.map(f => ({ ...f, timeText: util.fmtShort(f.time) }))
    const session = api.getSession()
    let mode = 'preview'
    if (api.isGuestSample(this.data.id)) {
      mode = 'sample' // 本地游客样例：只读浏览，无需登录，不支持签署
    } else if (session) {
      if (session.role === 'admin') mode = 'admin'
      else mode = signed ? 'signed' : 'full'
    }
    // 从签名页返回时保留已读进度，避免重新上锁
    const keepRead = mode === 'full' && this.data.mode === 'full' && this.data.readBottom
    this.setData({
      contract, signed, pinned, forwards, reminds, partyA, mode,
      hasSession: !!session,
      forwardBy: this._by || (forwards.length ? forwards[forwards.length - 1].by : '華星客戶服務'),
      fmtTime: signed ? util.fmt(signed.time) : '',
      loaded: true,
      progress: keepRead ? this.data.progress : 0,
      progressPct: keepRead ? this.data.progressPct : 0,
      readBottom: mode !== 'full' ? true : keepRead
    })
    this.renderShareCard()
    setTimeout(() => this.measure(), 60)
  },

  measure() {
    const q = wx.createSelectorQuery().in(this)
    q.select('#scrollView').boundingClientRect()
    q.select('#sign-anchor').boundingClientRect()
    q.select('#scrollInner').boundingClientRect()
    q.exec(res => {
      const view = res && res[0]
      const anchor = res && res[1]
      const inner = res && res[2]
      if (view) this._viewH = view.height
      // 合同内容不足一屏时不会触发 scroll 事件，这里直接视为已读到底
      if (view && anchor && this.data.mode === 'full' && !this.data.readBottom &&
        anchor.top <= view.bottom + 8) {
        this.setData({ readBottom: true, progress: 1, progressPct: 100 })
      }
      // 未登录要铺满一屏，靠的是样式里的 min-height: 100%；个别机型 scroll-view 里百分比高度
      // 不生效时，按滚动区的实测高度补一个固定值
      if (view && inner && this.data.loaded && this.data.mode === 'preview' &&
        view.height > 0 && inner.height < view.height - 1 &&
        this.data.innerMinHeight !== Math.ceil(view.height)) {
        this.setData({ innerMinHeight: Math.ceil(view.height) })
      }
    })
  },

  // 分享卡片图：onShareAppMessage 要同步返回图片路径，所以合同加载后先画好备用。
  // 卡片是给收件人看的转发封面，姓名 / 证件号一律脱敏，不随转发人是否登录而变；
  // 本地游客样例没有真实资料，仍用通用封面。
  renderShareCard(force) {
    const { contract, partyA, mode, signed } = this.data
    if (!contract || mode === 'sample') {
      this._shareKey = ''
      this._shareImg = ''
      this._shareP = null
      return
    }
    const model = cardModel(contract, { partyA, signed, masked: true })
    if (!force && this._shareKey === model.key) return // 同一份合同、同一状态：沿用已画好的
    this._shareKey = model.key
    this._shareImg = ''
    this._shareP = null
    const canvas = this.selectComponent('#shareCanvas')
    if (!canvas) { this._shareKey = ''; return }
    this._shareP = canvas.draw(model).then(path => {
      this._shareImg = path
      // 画失败就清掉 key / promise，转发时还能再试一次
      if (!path) { this._shareKey = ''; this._shareP = null }
      return path
    })
  },

  onScroll(e) {
    const { scrollTop, scrollHeight } = e.detail
    const total = scrollHeight - (this._viewH || 0)
    const p = total > 0 ? Math.min(1, scrollTop / total) : 1
    const readBottom = p >= 0.96
    if (Math.abs(p - this.data.progress) > 0.01 || readBottom !== this.data.readBottom) {
      this.setData({ progress: p, progressPct: Math.round(p * 100), readBottom })
    }
  },

  // 门禁 → 半屏登录弹层：说明目的、可拒绝，登录后原地刷新
  onGateLogin() {
    this.setData({ showLogin: true, loginReason: '登入後可查閱並確認您的合約' })
  },

  onLoginTap() {
    this.setData({ showLogin: true, loginReason: '登入後可查閱並確認您的合約' })
  },

  onLoginSuccess() {
    this.setData({ showLogin: false })
    wx.showToast({ title: '登入成功', icon: 'success', duration: 900 })
    if (this.data.mode === 'sample') {
      setTimeout(() => wx.reLaunch({ url: '/pages/list/list' }), 700)
      return
    }
    this.load()
  },

  onLoginClose() {
    this.setData({ showLogin: false })
  },

  // 纸面签署区 / 底部按钮 → 手写签名页
  onSign() {
    // 必须阅读至底部才允许签署，纸面签署区与底部按钮同一规则
    if (!this.data.readBottom) {
      wx.showToast({ title: '請先閱讀至合約底部', icon: 'none', duration: 1500 })
      this.setData({ intoView: '' })
      setTimeout(() => this.setData({ intoView: 'sign-anchor' }), 30)
      return
    }
    wx.navigateTo({ url: `/pages/sign/sign?id=${this.data.id}` })
  },

  onBottomBtn() {
    if (this.data.readBottom) {
      this.onSign()
    } else {
      this.setData({ intoView: '' })
      setTimeout(() => this.setData({ intoView: 'sign-anchor' }), 30)
      wx.showToast({ title: '請先閱讀至合約底部', icon: 'none', duration: 1200 })
    }
  },

  goList() {
    wx.navigateTo({ url: '/pages/list/list' })
  },

  // 办理资料入口（已签合同）：上传/补正办理所需资料
  goMaterials() {
    wx.navigateTo({ url: '/pages/materials/materials?no=' + this.data.id })
  },

  goHome() {
    wx.reLaunch({ url: '/pages/index/index' })
  },

  // —— 管理员操作 ——
  async onTogglePin() {
    const res = await api.togglePin(this.data.id)
    if (res.code !== 0) return wx.showToast({ title: res.msg, icon: 'none' })
    this.setData({ pinned: res.data })
    wx.showToast({ title: res.data ? '已置頂' : '已取消置頂', icon: 'none' })
  },

  // 【模拟数据·本地演示】催签仅本地计数，不真实发送通知
  async onRemind() {
    const res = await api.remind(this.data.id)
    if (res.code !== 0) return wx.showToast({ title: res.msg, icon: 'none' })
    this.setData({ reminds: res.data })
    wx.showToast({ title: `已記錄催簽 ${res.data} 次（模擬，未真實發送）`, icon: 'none' })
  },

  // —— 下载合同 docx（已签单返回已签版；走 me 接口，见 api.downloadContract）——
  async onDownload() {
    if (!this.data.id) return
    if (api.isGuestSample(this.data.id)) {
      wx.showToast({ title: '示例合約不支援下載', icon: 'none' })
      return
    }
    wx.showLoading({ title: '下載中…', mask: true })
    const res = await api.downloadContract(this.data.id)
    wx.hideLoading()
    if (res.code !== 0) return wx.showToast({ title: res.msg, icon: 'none' })
    wx.openDocument({
      filePath: res.data,
      fileType: 'docx',
      fail: () => wx.showToast({ title: '開啟檔案失敗', icon: 'none' })
    })
  },

  // 微信原生转发：open-type="share" 触发，右上角菜单的转发也走这里；好友/群选择由微信提供。
  // 分享路径带上转发人昵称，对方打开时显示「xx 向您转发了这份合同」
  onShareAppMessage() {
    const c = this.data.contract
    const id = this.data.id
    // 临时图片可能已被系统清理：失效就当作没画好，本次转发补画一次
    let img = this._shareImg
    if (img) {
      try { wx.getFileSystemManager().accessSync(img) } catch (e) { img = ''; this._shareImg = ''; this._shareP = null }
    }
    // 首次画图失败 / 画布还没准备好：本次转发再补画一次；3 秒内没画好仍用通用封面
    if (!img && !this._shareP) this.renderShareCard(true)
    api.logForward(id).then(res => {
      if (res.code === 0) {
        const forwards = this.data.forwards.concat([{ ...res.data, timeText: util.fmtShort(res.data.time) }])
        this.setData({ forwards, forwardBy: res.data.by })
      }
    })
    const s = api.getSession() || {}
    const by = s.nickname ? `&by=${encodeURIComponent(s.nickname)}` : ''
    // 基础分享对象：即使后面的画图 promise 失败，path / title / 通用封面也必须完整保留。
    // 微信对 promise 的处理是以 resolve 结果为准，promise 里少写 path 会导致对方点开后没有合同 id。
    const base = {
      // 标题用合同全名（contract.title 只是业务类型名）
      title: c ? `${paperTitle(c)}｜請查閱並確認` : '華星合同簽',
      path: `/pages/index/index?id=${id}&from=share${by}`,
      // 画好的卡片图；还没画好（或游客样例）用通用封面，不让微信默认截取当前页面（首屏含双方资料）
      // imageUrl / imagePath 同时给：不同基础库对「临时文件作为分享缩略图」支持字段不同
      imageUrl: img || '/assets/share-cover.jpg',
      imagePath: img || '/assets/share-cover.jpg'
    }
    if (img || !this._shareP) return base
    // 刚进页面就转发、图还没画好：3 秒内画好就用画好的，超时用基础分享对象。
    // resolve 必须返回完整对象（含 path），不能只返回 { imageUrl }。
    const promise = this._shareP.then(path => {
      if (!path) return base
      try {
        wx.getFileSystemManager().accessSync(path)
        return Object.assign({}, base, { imageUrl: path, imagePath: path })
      } catch (e) {
        return base
      }
    })
    return Object.assign({}, base, { promise })
  }
})
