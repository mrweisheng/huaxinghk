// pages/admin/admin.js — 管理台：全部合同（线上对外接口）/ 搜索筛选排序 / 微信原生转发
// 注意：置顶、转发计数为本地演示数据（服务端未实现），页面顶部有明确标识。
const api = require('../../utils/api')
const util = require('../../utils/util')
const zh = require('../../utils/zh')
const { paperTitle } = require('../../components/contract-paper/paper-model')
const { cardModel } = require('../../components/share-canvas/card')

const SORTS = ['置頂優先', '轉發最多', '編號排序']
// 业务类型筛选：首项「全部」，其余与接口文档字段表的 type 取值一致
const TYPE_OPTIONS = [{ key: '', label: '全部類型' }].concat(api.TYPE_OPTIONS)
// 角色的界面名：服务端 role_label 是简体，这里按 role 用本地的繁体名
const ROLE_LABELS = { user: '普通用戶', admin: '管理員', super: '超級管理員' }

Page({
  data: {
    session: null,
    roleLabel: '',
    raw: [],
    items: [],
    stats: { all: 0, signed: 0, pending: 0, pinned: 0 },
    truncated: false, // 命中总数超过单次返回上限（200），本地数据不完整
    totalHint: '',
    filter: 'all', // all | pending | signed | pinned
    query: '',
    types: TYPE_OPTIONS.map(t => t.label),
    typeIndex: 0,
    sorts: SORTS,
    sortIndex: 0,
    loaded: false,
    error: ''
  },

  onShow() {
    const session = api.getSession()
    if (!session) {
      wx.reLaunch({ url: '/pages/index/index' })
      return
    }
    if (session.role !== 'admin') {
      wx.redirectTo({ url: '/pages/list/list' })
      return
    }
    this.setData({
      session,
      roleLabel: ROLE_LABELS[session.serverRole] || '管理員'
    })
    // 每次回到管理台都重新画分享卡片：签署状态 / 客户资料可能已变化，旧临时图也可能被清理
    this._shareCards = {}
    this._shareBusy = {}
    this.load()
  },

  // 搜索 / 类型筛选走本地还是服务端：本地数据完整时在本地算即可；数据被单次上限截断、
  // 或当前数据本身是服务端筛选的结果（清空条件后本地就没有全量数据）时，改走服务端参数
  needServer() {
    return this.data.truncated || !!(this._fetched && (this._fetched.client || this._fetched.type))
  },

  // 加载失败一律留在本页给出重试入口，不跳列表页 / 首页——它们看到管理员身份会再跳回
  // 管理台，来回跳转成死循环（对外接口未启用返回 403、密钥不符返回 401 时就会出现）
  async load() {
    const server = this.needServer()
    const client = server ? this.data.query.trim() : ''
    const type = server && this.data.typeIndex > 0 ? TYPE_OPTIONS[this.data.typeIndex].key : ''
    const seq = this._seq = (this._seq || 0) + 1
    const res = await api.allContracts(client || type ? { client, type } : undefined)
    if (seq !== this._seq) return // 已被后发的请求取代
    if (res.code !== 0) {
      const msg = res.msg || '載入失敗'
      if (this.data.raw.length) return wx.showToast({ title: msg, icon: 'none' })
      this.setData({ error: msg, loaded: false })
      return
    }
    this._fetched = { client, type }
    const raw = res.data.items.map(it => ({
      id: it.contract.id,
      title: it.contract.title,
      no: it.contract.no,
      type: it.contract.type,
      amount: it.contract.amount,
      partyB: it.contract.partyB,
      nick: it.contract.customer.nick,
      color: it.contract.customer.color,
      signed: !!it.signed,
      pinned: it.pinned,
      fwdCount: it.fwdCount,
      sigPath: it.signed ? it.signed.sigPath : '',
      sigText: it.signed ? it.signed.sigText : '',
      timeText: it.signed ? util.fmtShort(it.signed.time) : ''
    }))
    const total = res.data.total || raw.length
    this.setData({
      raw,
      stats: res.data.stats,
      truncated: total > raw.length,
      totalHint: total > raw.length ? `共 ${total} 份，當前載入前 ${raw.length} 份，可按客戶名或類型篩選` : '',
      loaded: true,
      error: ''
    })
    this.apply()
  },

  retry() {
    this.load()
  },

  // 搜索 + 筛选 + 排序（本地计算；数据不完整时由 load() 改走服务端的 client / type 参数）
  apply() {
    const { raw, filter, query, sortIndex, typeIndex } = this.data
    const q = query.trim().toLowerCase()
    // 客户名是后端数据，可能存成简体也可能存成繁体：两边都归一成繁体再比对，
    // 输入简体或繁体都能搜到（只用于比对，不改变显示）
    const norm = s => zh.toTrad(String(s).toLowerCase())
    const qn = norm(q)
    const typeKey = typeIndex > 0 ? TYPE_OPTIONS[typeIndex].key : ''
    let items = raw.filter(it => {
      if (typeKey && it.type !== typeKey) return false
      if (filter === 'pending' && it.signed) return false
      if (filter === 'signed' && !it.signed) return false
      if (filter === 'pinned' && !it.pinned) return false
      if (!q) return true
      return norm(it.title + it.partyB + it.no + it.nick).indexOf(qn) >= 0
    })
    if (sortIndex === 0) {
      items.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.fwdCount - a.fwdCount)
    } else if (sortIndex === 1) {
      items.sort((a, b) => b.fwdCount - a.fwdCount)
    } else {
      items.sort((a, b) => a.no.localeCompare(b.no))
    }
    this.setData({ items })
  },

  onQuery(e) {
    const value = e.detail.value
    if (this._qTimer) clearTimeout(this._qTimer)
    this._qTimer = setTimeout(() => {
      this.setData({ query: value })
      if (this.needServer()) this.load()
      else this.apply()
    }, 160)
  },

  setFilter(e) {
    this.setData({ filter: e.currentTarget.dataset.f })
    this.apply()
  },

  onSort(e) {
    this.setData({ sortIndex: Number(e.detail.value) })
    this.apply()
  },

  onType(e) {
    this.setData({ typeIndex: Number(e.detail.value) })
    if (this.needServer()) this.load()
    else this.apply()
  },

  openContract(e) {
    wx.navigateTo({ url: `/pages/contract/contract?id=${e.currentTarget.dataset.id}&mode=admin` })
  },

  // 点转发时先开始取详情 / 画卡片图，微信随后调 onShareAppMessage 时大概率已画好；
  // 没画好仍会走 share.promise，超时则由通用封面兜底
  onShareTap(e) {
    const id = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.id : ''
    this._shareId = id || ''
    if (id) this.shareCard(id)
  },

  async onTogglePin(e) {
    const id = e.currentTarget.dataset.id
    const res = await api.togglePin(id)
    if (res.code !== 0) return wx.showToast({ title: res.msg, icon: 'none' })
    const raw = this.data.raw.map(it => it.id === id ? { ...it, pinned: res.data } : it)
    const stats = { ...this.data.stats, pinned: raw.filter(it => it.pinned).length }
    this.setData({ raw, stats })
    this.apply()
    wx.showToast({ title: res.data ? '已置頂' : '已取消置頂', icon: 'none' })
  },

  // 卡片上的原生转发按钮：open-type="share"，好友/群选择由微信提供。
  // 分享路径带上转发人昵称，客户打开时显示「xx 向您转发了这份合同」。
  // 卡片图是合同纸面的缩略（合同全名 + 脱敏客户 + 脱敏证件号），标题也用合同全名。
  // 列表里只有业务类型名，要现取详情来画；微信只等 3 秒，没画好就用通用封面 + 业务类型名，不影响转发
  onShareAppMessage(e) {
    const btnId = (e && e.target && e.target.dataset && e.target.dataset.id) || ''
    // 部分基础库/按钮触发时 e.target 取不到 dataset：用点按钮时记下的 id 兜底
    const id = btnId || (e && e.from === 'button' ? (this._shareId || '') : '')
    if (e && e.from === 'button') this._shareId = ''
    const it = this.data.raw.find(x => x.id === id)
    if (id) {
      api.logForward(id).then(res => {
        if (res.code === 0) {
          const raw = this.data.raw.map(x => x.id === id ? { ...x, fwdCount: x.fwdCount + 1 } : x)
          this.setData({ raw })
          this.apply()
        }
      })
    }
    const s = this.data.session || {}
    const by = s.nickname ? `&by=${encodeURIComponent(s.nickname)}` : ''
    // 基础分享对象必须带 path。微信对 promise 以 resolve 结果为准，
    // promise 里只返回 { imageUrl } 会把 path 弄丢，对方点开就只剩小程序入口、看不到合同。
    const base = {
      title: it ? `${it.title}｜請查閱並確認` : '華星合同簽',
      path: id ? `/pages/index/index?id=${id}&from=share${by}` : '/pages/index/index',
      // 通用封面，避免微信默认截取当前页面（管理台卡片含客户姓名）
      imageUrl: '/assets/share-cover.jpg',
      imagePath: '/assets/share-cover.jpg'
    }
    if (!id) return base
    const promise = this.shareCard(id).then(card => {
      if (!card || !card.path) return base
      try {
        wx.getFileSystemManager().accessSync(card.path)
      } catch (e) {
        return base
      }
      return Object.assign({}, base, {
        title: `${card.title}｜請查閱並確認`,
        imageUrl: card.path,
        imagePath: card.path
      })
    })
    return Object.assign({}, base, { promise })
  },

  // 取详情 → 画卡片图，resolve { title, path }，取不到 / 画不出 resolve 空串。
  // 画好的按合同编号缓存，同一份合同再次转发不用重取；进行中的标记留到画完才清，
  // 期间再点转发直接等这一次的结果，不会重复取详情
  shareCard(id) {
    const cache = this._shareCards || (this._shareCards = {})
    const busy = this._shareBusy || (this._shareBusy = {})
    if (cache[id]) {
      // 临时图片可能已被系统清理：失效就当没画过，重新生成
      try {
        wx.getFileSystemManager().accessSync(cache[id].path)
        return Promise.resolve(cache[id])
      } catch (e) {
        delete cache[id]
      }
    }
    if (busy[id]) return busy[id]
    busy[id] = api.getContract(id, { sig: false })
      .then(res => {
        const d = res.code === 0 ? res.data : null
        const canvas = this.selectComponent('#shareCanvas')
        if (!d || !d.contract || !canvas) return ''
        // 卡片是给收件人看的转发封面：姓名 / 证件号一律脱敏，管理台内部页面才显示完整资料
        return canvas.draw(cardModel(d.contract, { partyA: d.partyA, masked: true, signed: d.signed }))
          .then(path => (path ? { title: paperTitle(d.contract), path } : ''))
      })
      .then(card => {
        delete busy[id]
        if (card) cache[id] = card
        return card
      })
      .catch(() => {
        delete busy[id]
        return ''
      })
    return busy[id]
  },

  onLogout() {
    wx.showModal({
      title: '登出',
      content: '登出後需重新 WeChat 登入',
      confirmText: '登出',
      confirmColor: '#d0342c',
      success: async r => {
        if (!r.confirm) return
        await api.logout()
        wx.reLaunch({ url: '/pages/index/index' })
      }
    })
  },

  onUnload() {
    if (this._qTimer) clearTimeout(this._qTimer)
  }
})
