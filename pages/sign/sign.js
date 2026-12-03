// pages/sign/sign.js — 手写签名：手机号验证后进入横屏签名模式
// 画布用 canvas 2d 真笔迹 → 裁到笔迹范围 → PNG dataurl → 线上 me 接口签署（签署即绑定）
// 横屏画布上的淡色姓名/基线只是参考层，导出前会重绘掉，不进入合同。
const api = require('../../utils/api')
const util = require('../../utils/util')

const INK_PAD = 16 // 导出时笔迹四周保留的空白（逻辑像素）

Page({
  data: {
    id: '',
    title: '',
    partyB: '',
    hasInk: false,
    busy: false,
    success: false,
    rec: null,
    fmtTime: '',
    nickname: '',
    avatarUrl: '',
    phoneMasked: '',
    showProfile: false,
    showPhoneSheet: false,
    requirePhone: false,
    profileHint: '',
    // 未验证手机号：竖屏展示说明；验证后进入横屏签名
    isSigning: false,
    pageOrientation: 'portrait'
  },

  onLoad(options) {
    const s = api.getSession() || {}
    const signNow = !!s.phoneMasked
    this.setData({
      id: options.id || '',
      isSigning: signNow,
      pageOrientation: signNow ? 'landscape' : 'portrait',
      nickname: s.nickname || '',
      avatarUrl: s.avatarUrl || '',
      phoneMasked: s.phoneMasked || ''
    })
    this._canvas = null
    this._ctx = null
    this._w = 0
    this._h = 0
    this._dpr = 1
    this._last = null
    this._lastMid = null
    this._initSeq = 0
    // 记录笔迹点位：画布被弹层隐藏 / 横竖屏切换后需要重绘，避免笔迹丢失
    this._strokes = []
    api.getContract(this.data.id).then(res => {
      if (res.code !== 0) {
        wx.showToast({ title: res.msg, icon: 'none' })
        setTimeout(() => this.leavePage(), 1000)
        return
      }
      if (res.data.signed) {
        wx.showToast({ title: '該合約已簽署', icon: 'none' })
        setTimeout(() => this.leavePage(), 1000)
        return
      }
      this.setData({
        title: res.data.contract.title,
        partyB: res.data.contract.partyB
      })
      this.redraw(true)
    })
  },

  onReady() {
    this.initCanvas()
    // page-meta 切换横屏后，节点尺寸可能晚一帧才稳定；再初始化一次
    if (this.data.isSigning) {
      this.setOrientation('landscape')
      clearTimeout(this._rotateTimer)
      this._rotateTimer = setTimeout(() => this.initCanvas(true), 320)
      clearTimeout(this._rotateTimer2)
      this._rotateTimer2 = setTimeout(() => this.ensureLandscapeCanvas(), 720)
    }
  },

  onShow() {
    const s = api.getSession() || {}
    this.setData({
      nickname: s.nickname || '',
      avatarUrl: s.avatarUrl || '',
      phoneMasked: s.phoneMasked || ''
    })
    if (s.phoneMasked && !this.data.isSigning && !this.data.success &&
      !this.data.showProfile && !this.data.showPhoneSheet) {
      this.enterSigning()
    }
  },

  // 手机号验证通过后切横屏；页面其他部分保持不动
  enterSigning() {
    if (this.data.isSigning || this.data.success) return
    this.setData({ isSigning: true, pageOrientation: 'landscape' }, () => {
      this.setOrientation('landscape')
      clearTimeout(this._rotateTimer)
      clearTimeout(this._rotateTimer2)
      this._rotateTimer = setTimeout(() => this.initCanvas(true), 260)
      this._rotateTimer2 = setTimeout(() => this.ensureLandscapeCanvas(), 720)
    })
  },

  // 兜底：如果 720ms 后画布还是竖的，说明 page-meta/API 的旋转还没落到布局上，再取一次
  ensureLandscapeCanvas() {
    if (!this.data.isSigning || this.data.success || this.data.busy) return
    if (this._w && this._h && this._w > this._h) return
    this.initCanvas(true)
  },

  // page-meta 是主方案；个别基础库上再调一次 API 兜底
  setOrientation(value) {
    if (!wx.setPageOrientation) return
    try { wx.setPageOrientation({ orientation: value }) } catch (e) { /* ignore */ }
  },

  onResize() {
    if (!this.data.isSigning || this.data.success || this.data.busy) return
    clearTimeout(this._resizeTimer)
    this._resizeTimer = setTimeout(() => this.initCanvas(true), 180)
  },

  openProfile(e) {
    const requirePhone = !!(e && e.currentTarget && e.currentTarget.dataset.phone)
    this.setData({
      showProfile: true,
      requirePhone,
      profileHint: requirePhone ? '簽署前需驗證手機號碼，用於聯繫及留存簽署記錄' : ''
    })
  },

  onProfileClose() {
    const s = api.getSession() || {}
    this.setData({
      showProfile: false,
      nickname: s.nickname || '',
      avatarUrl: s.avatarUrl || '',
      phoneMasked: s.phoneMasked || ''
    }, () => this.redraw(true))
  },

  onProfileSaved(e) {
    const s = (e.detail && e.detail.session) || api.getSession() || {}
    this.setData({
      showProfile: false,
      nickname: s.nickname || '',
      avatarUrl: s.avatarUrl || '',
      phoneMasked: s.phoneMasked || ''
    }, () => {
      this.redraw(true)
      if (s.phoneMasked && !this.data.isSigning) setTimeout(() => this.enterSigning(), 160)
    })
  },

  onPhoneSuccess(e) {
    const s = api.getSession() || {}
    const p = (e.detail && e.detail.phoneMasked) || s.phoneMasked || ''
    this.setData({ phoneMasked: p, showPhoneSheet: false }, () => {
      this.redraw(true)
      // 等手机号弹层完全收起再转横屏，避免原生弹层和旋转叠加
      setTimeout(() => { if (this.data.phoneMasked) this.enterSigning() }, 160)
    })
    wx.showToast({ title: '驗證成功，可以簽名了', icon: 'none' })
  },

  onPhoneClose() {
    this.setData({ showPhoneSheet: false }, () => this.redraw(true))
  },

  // 取画布节点；横竖屏切换后旧节点会失效，force=true 重新取
  initCanvas(force) {
    if (force) {
      this._canvas = null
      this._ctx = null
    }
    const seq = this._initSeq = (this._initSeq || 0) + 1
    this.pickCanvas(seq, 0)
  },

  pickCanvas(seq, tries) {
    if (seq !== this._initSeq) return
    const id = this.data.isSigning ? '#padLandscape' : '#padPortrait'
    wx.createSelectorQuery().in(this).select(id).fields({ node: true, size: true }).exec(res => {
      if (seq !== this._initSeq) return
      const item = res && res[0]
      if (!item || !item.node || !item.width || !item.height) {
        if (tries < 10) setTimeout(() => this.pickCanvas(seq, tries + 1), 60)
        return
      }
      this._canvas = item.node
      this._ctx = item.node.getContext('2d')
      const oldW = this._w
      const oldH = this._h
      this._w = item.width
      this._h = item.height
      // 极端情况下（用户强转屏幕 / 机型重排）画布尺寸变了：按比例迁移已写笔迹，避免丢失
      if (oldW && oldH && (oldW !== this._w || oldH !== this._h) && this._strokes.length) {
        const sx = this._w / oldW
        const sy = this._h / oldH
        this._strokes = this._strokes.map(stroke => stroke.map(p => ({ x: p.x * sx, y: p.y * sy })))
      }
      this._dpr = wx.getSystemInfoSync().pixelRatio || 2
      this.resetCtx()
      this.redraw(true)
    })
  },

  // 画布尺寸/显隐变化会重置绘图状态，统一在这里重建并重设画笔
  resetCtx() {
    const canvas = this._canvas
    if (!canvas || !this._w || !this._h) return
    const dpr = this._dpr || 1
    canvas.width = this._w * dpr
    canvas.height = this._h * dpr
    const ctx = canvas.getContext('2d')
    this._ctx = ctx
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    // 笔迹黑色（服务端签名图要求：黑色笔迹、透明底 PNG）
    ctx.strokeStyle = '#000000'
    ctx.fillStyle = '#000000'
  },

  // 参考层：淡色姓名 + 虚线签名线。只在屏幕上显示，导出前会被重绘掉。
  drawGuide() {
    const name = String(this.data.partyB || '').trim()
    if (!name || !this._ctx) return
    const ctx = this._ctx
    const text = name.length > 10 ? name.slice(0, 10) : name
    const size = Math.max(22, Math.min(this._h * 0.42, this._w / (text.length + 1.2)))
    ctx.save()
    ctx.globalAlpha = 0.12
    ctx.fillStyle = '#8a7650'
    ctx.font = `600 ${Math.round(size)}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, this._w / 2, this._h * 0.5)
    // 签名基线：放在姓名下方，像字帖一样给落笔位置
    ctx.globalAlpha = 0.5
    ctx.strokeStyle = '#e3d8c0'
    ctx.lineWidth = 1
    if (ctx.setLineDash) ctx.setLineDash([6, 6])
    ctx.beginPath()
    ctx.moveTo(this._w * 0.12, this._h * 0.72)
    ctx.lineTo(this._w * 0.88, this._h * 0.72)
    ctx.stroke()
    if (ctx.setLineDash) ctx.setLineDash([])
    ctx.restore()
  },

  drawDot(p) {
    const ctx = this._ctx
    if (!ctx) return
    ctx.beginPath()
    ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2)
    ctx.fill()
  },

  drawStrokes() {
    const ctx = this._ctx
    if (!ctx) return
    ctx.fillStyle = '#000000'
    ctx.strokeStyle = '#000000'
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    this._strokes.forEach(stroke => {
      if (!stroke.length) return
      this.drawDot(stroke[0])
      let prevMid = stroke[0]
      for (let i = 1; i < stroke.length; i++) {
        const last = stroke[i - 1]
        const p = stroke[i]
        const mid = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 }
        const dist = Math.sqrt((p.x - last.x) ** 2 + (p.y - last.y) ** 2)
        ctx.lineWidth = Math.max(2.0, Math.min(4.6, 4.6 - dist * 0.12))
        ctx.beginPath()
        ctx.moveTo(prevMid.x, prevMid.y)
        ctx.quadraticCurveTo(last.x, last.y, mid.x, mid.y)
        ctx.stroke()
        prevMid = mid
      }
    })
  },

  // withGuide=false：导出前只画笔迹，避免淡色姓名/基线进入合同
  redraw(withGuide) {
    if (!this._ctx) return
    this.resetCtx()
    if (withGuide !== false) this.drawGuide()
    this.drawStrokes()
  },

  onTouchStart(e) {
    // 手机号未验证：不落笔，直接弹出验证层
    if (!this.data.phoneMasked) {
      this.setData({ showPhoneSheet: true })
      return
    }
    // 已验证但还没进入横屏（极少数时序）：先切横屏，这一笔不落
    if (!this.data.isSigning) {
      this.enterSigning()
      return
    }
    if (!this._ctx || this.data.success || this.data.busy) return
    const t = e.touches[0]
    const p = { x: t.x, y: t.y }
    this._last = p
    this._lastMid = p
    this._strokes.push([p])
    this.drawDot(p)
    if (!this.data.hasInk) this.setData({ hasInk: true })
  },

  onTouchMove(e) {
    if (!this.data.phoneMasked || !this.data.isSigning) return
    if (!this._ctx || !this._last || this.data.success || this.data.busy) return
    const t = e.touches[0]
    const p = { x: t.x, y: t.y }
    const last = this._last
    const mid = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 }
    const dist = Math.sqrt((p.x - last.x) ** 2 + (p.y - last.y) ** 2)
    const stroke = this._strokes[this._strokes.length - 1]
    if (stroke) stroke.push(p)
    // 速度感笔锋：快细慢粗
    this._ctx.lineWidth = Math.max(2.0, Math.min(4.6, 4.6 - dist * 0.12))
    this._ctx.beginPath()
    this._ctx.moveTo(this._lastMid.x, this._lastMid.y)
    this._ctx.quadraticCurveTo(last.x, last.y, mid.x, mid.y)
    this._ctx.stroke()
    this._last = p
    this._lastMid = mid
  },

  onTouchEnd() {
    this._last = null
    this._lastMid = null
  },

  onClear() {
    if (this.data.busy) return
    this._strokes = []
    this.setData({ hasInk: false })
    this.redraw(true)
  },

  // 笔迹外接矩形（逻辑像素），导出时裁掉大片空白
  getInkBounds() {
    if (!this._strokes.length || !this._w || !this._h) return null
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    this._strokes.forEach(stroke => stroke.forEach(p => {
      if (p.x < minX) minX = p.x
      if (p.y < minY) minY = p.y
      if (p.x > maxX) maxX = p.x
      if (p.y > maxY) maxY = p.y
    }))
    if (!isFinite(minX)) return null
    const x = Math.max(0, Math.min(minX - INK_PAD, this._w - 20))
    const y = Math.max(0, Math.min(minY - INK_PAD, this._h - 20))
    const right = Math.max(x + 20, Math.min(this._w, maxX + INK_PAD))
    const bottom = Math.max(y + 20, Math.min(this._h, maxY + INK_PAD))
    return {
      x,
      y,
      width: right - x,
      height: bottom - y
    }
  },

  async onConfirm() {
    const { hasInk, busy, id, phoneMasked } = this.data
    if (!hasInk || busy || !this._canvas || !this._ctx) return
    // 合同签署先校验手机号：微信登录只识别 openid；手机号用于联系与留存签署记录，不作强实名认证
    if (!phoneMasked) {
      wx.showToast({ title: '請先驗證手機號碼', icon: 'none' })
      this.setData({ showPhoneSheet: true })
      return
    }
    this.setData({ busy: true })
    try {
      // 导出前重绘成「只有笔迹」：淡色姓名和基线不能进入签名图
      this.redraw(false)
      // 个别机型导出前需要让画布渲染落一帧，否则偶发空白签名
      await new Promise(r => setTimeout(r, 30))
      const bounds = this.getInkBounds() || { x: 0, y: 0, width: this._w, height: this._h }
      const bx = Math.round(bounds.x)
      const by = Math.round(bounds.y)
      const sw = Math.max(1, Math.min(Math.round(bounds.width), Math.floor(this._w - bx)))
      const sh = Math.max(1, Math.min(Math.round(bounds.height), Math.floor(this._h - by)))
      const dpr = this._dpr || 1
      // canvasToTempFilePath 的 x/y/width/height 是画布逻辑坐标；destWidth 才是输出像素
      const destWidth = Math.max(600, Math.round(sw * dpr))
      const destHeight = Math.max(1, Math.round(destWidth * sh / sw))
      const temp = await new Promise((resolve, reject) => {
        wx.canvasToTempFilePath({
          canvas: this._canvas,
          x: bx,
          y: by,
          width: sw,
          height: sh,
          destWidth,
          destHeight,
          fileType: 'png',
          success: r => resolve(r.tempFilePath),
          fail: reject
        }, this)
      })
      this.redraw(true)
      const b64 = await new Promise((resolve, reject) => {
        wx.getFileSystemManager().readFile({ filePath: temp, encoding: 'base64', success: r => resolve(r.data), fail: reject })
      })
      if (b64.length * 3 / 4 > 2 * 1024 * 1024) {
        wx.showToast({ title: '簽名圖過大，請清除重寫', icon: 'none' })
        this.setData({ busy: false })
        return
      }
      const dataUrl = 'data:image/png;base64,' + b64

      // 本人签署走 me 接口：成功即绑定到当前登录用户（服务端校验手机号/重复签署）
      const res = await api.sign(id, { dataUrl })
      if (res.code !== 0) {
        wx.showToast({ title: res.msg || '簽署失敗', icon: 'none' })
        this.setData({ busy: false })
        // 已被签过（本人重复签 / 他人抢先签，服务端 409）：回详情页刷新签署状态
        if (res.code === 409) setTimeout(() => this.leavePage(), 1200)
        return
      }
      this.setData({ success: true, rec: res.data, fmtTime: util.fmt(res.data.time), busy: false })
    } catch (err) {
      this.redraw(true)
      wx.showToast({ title: '簽名生成失敗，請重試', icon: 'none' })
      this.setData({ busy: false })
    }
  },

  onCancelSign() {
    if (this.data.busy) return wx.showToast({ title: '正在簽署，請稍候', icon: 'none' })
    if (!this.data.hasInk) return this.leavePage()
    wx.showModal({
      title: '退出簽名',
      content: '當前簽名尚未提交，確定退出？',
      confirmText: '退出',
      confirmColor: '#d0342c',
      success: r => {
        if (r.confirm) this.leavePage()
      }
    })
  },

  // 关闭签名页：先恢复竖屏，再返回，避免合同页还横着
  leavePage() {
    this.exitTo('back')
  },

  viewContract() {
    this.exitTo('back')
  },

  goList() {
    this.exitTo('list')
  },

  // 签署成功直接去提交办理资料（原型口径：主按钮给提交资料，也可稍后在列表/详情进入）
  goMaterials() {
    const no = this.data.rec && this.data.rec.no
    if (!no) return
    this.setData({ pageOrientation: 'portrait', isSigning: false, success: false })
    this.setOrientation('portrait')
    wx.redirectTo({
      url: '/pages/materials/materials?no=' + no,
      fail: () => wx.navigateTo({ url: '/pages/materials/materials?no=' + no })
    })
  },

  exitTo(kind) {
    this.setData({ pageOrientation: 'portrait', isSigning: false, success: false })
    this.setOrientation('portrait')
    clearTimeout(this._leaveTimer)
    this._leaveTimer = setTimeout(() => {
      if (kind === 'list') return wx.redirectTo({ url: '/pages/list/list' })
      wx.navigateBack({
        fail: () => wx.redirectTo({ url: '/pages/list/list' })
      })
    }, 120)
  },

  onUnload() {
    this._initSeq = (this._initSeq || 0) + 1
    clearTimeout(this._rotateTimer)
    clearTimeout(this._rotateTimer2)
    clearTimeout(this._resizeTimer)
    clearTimeout(this._leaveTimer)
    // page-meta 随页面销毁；这里兜底把方向恢复竖屏
    this.setOrientation('portrait')
    this._canvas = null
    this._ctx = null
  },

  // 签名页含客户姓名与签名，右上角转发一律用通用封面与入口，避免微信默认截屏
  onShareAppMessage() {
    return {
      title: '華星合同簽',
      path: '/pages/index/index',
      imageUrl: '/assets/share-cover.jpg',
      imagePath: '/assets/share-cover.jpg'
    }
  }
})
