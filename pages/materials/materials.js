// pages/materials/materials.js — 办理资料：签署后按清单上传照片 / 填写信息，确认后提交公司核验
// 清单由服务端按业务类型下发（doc_templates 快照），分组：合同与车辆 → 本人 → 主司机 → 副司机；
// 按需资料（如两地牌司机信息可后补）不计入提交进度；资料图片是私有存储，
// <image> 带不了 Bearer 头，统一用 wx.downloadFile 取临时路径展示。
const api = require('../../utils/api')

const CONSENT_KEY = 'hx_doc_consent_v1'
const MAX_PHOTOS = 6 // 单项最多张数（服务端同口径校验）
const ROLE_ORDER = ['contract', 'customer', 'main_driver', 'sub_driver']
const ROLE_TITLES = {
  contract: '合約與車輛',
  customer: '本人資料',
  main_driver: '主司機資料',
  sub_driver: '副司機資料'
}
const STATUS_TEXT = {
  missing: '未上傳', uploaded: '未提交', pending: '待核驗', approved: '已核驗', rejected: '需補正'
}
const DOC_STATUS = {
  none: { text: '資料未開始', cls: 'none' },
  draft: { text: '資料待提交', cls: 'draft' },
  reviewing: { text: '資料審核中', cls: 'reviewing' },
  correction: { text: '資料需補正', cls: 'correction' },
  done: { text: '資料已齊全', cls: 'done' }
}

Page({
  data: {
    no: '',
    loading: true,
    error: '',
    configured: true,
    docStatus: 'none',
    statusText: '',
    statusCls: 'none',
    statusSub: '',
    notes: [],
    groups: [],
    todo: [],
    rejectedText: '',
    requiredTotal: 0,
    requiredDone: 0,
    canSubmit: false,
    submitting: false,
    submitHint: ''
  },

  onLoad(options) {
    this.setData({ no: options.no || '' })
    this._raw = []   // 服务端原始 items（decorate 后用于渲染）
    this._paths = {} // 图片临时路径：`${id}_${idx}` → temp path
    this._last = {}  // 最近一次 GET materials 的响应（局部更新后重建视图用）
  },

  onShow() {
    if (this.data.no) this.load()
  },

  async load() {
    this.setData({ loading: true, error: '' })
    const res = await api.materials(this.data.no)
    if (res.code !== 0) {
      this.setData({ loading: false, error: res.msg || '載入失敗，請稍後重試' })
      return
    }
    this._last = res.data || {}
    this._raw = this._last.items || []
    this.applyData()
    this.fetchPhotos()
  },

  // items → 分组视图模型。数据量小（单项 ≤12），每次变更整组重建 setData，
  // 避免按路径更新 groups 的下标错位问题。
  applyData() {
    const d = this._last || {}
    const items = this._raw.map(it => this.decorate(it))
    const groups = []
    ROLE_ORDER.forEach(role => {
      const list = items.filter(it => (it.person_role || 'customer') === role)
      if (list.length) groups.push({ role, title: ROLE_TITLES[role] || '資料', items: list })
    })
    // 未知 role 兜底归入「本人資料」，避免条目消失
    items.filter(it => !ROLE_ORDER.includes(it.person_role || 'customer')).forEach(it => {
      let g = groups.find(x => x.role === 'customer')
      if (!g) { g = { role: 'customer', title: ROLE_TITLES.customer, items: [] }; groups.push(g) }
      g.items.push(it)
    })
    const required = items.filter(it => it.required && !it.conditional)
    const done = required.filter(it => it.satisfied).length
    const rejected = items.filter(it => it.status === 'rejected')
    // 圖級待辦（2026-12-03）：後台逐張標記的「哪張需重拍」，點立即替換一步完成
    const todo = []
    items.forEach(it => {
      (it.file_marks || []).forEach((m, i) => {
        if (m && m.status === 'rejected') {
          todo.push({ key: it.id + '_' + i, itemId: it.id,
                      name: it.name + ' · 第' + (i + 1) + '張', reason: m.reason || '' })
        }
      })
    })
    const st = DOC_STATUS[d.doc_status] || DOC_STATUS.none
    const canSubmit = required.length > 0 && done === required.length &&
      (d.doc_status === 'none' || d.doc_status === 'draft')
    const submitHint = d.doc_status === 'done'
      ? '資料已全部核驗通過'
      : d.doc_status === 'correction'
        ? (todo.length ? '完成上方待辦重拍後，公司會再次核驗' : '請按退回原因重拍上傳')
        : d.doc_status === 'reviewing'
          ? '資料已提交，等待公司核驗'
          : (required.length && done === required.length)
            ? '必填資料已齊備，可提交公司核驗'
            : '請先完成必填資料，再提交核驗'
    this.setData({
      loading: false,
      configured: d.configured !== false,
      docStatus: d.doc_status || 'none',
      statusText: st.text,
      statusCls: st.cls,
      statusSub: d.doc_submitted_at ? '提交時間 ' + d.doc_submitted_at : '',
      notes: d.notes || [],
      groups,
      todo,
      rejectedText: rejected.map(it => it.name).join('、'),
      requiredTotal: required.length,
      requiredDone: done,
      canSubmit,
      submitHint
    })
  },

  // 服务端 item → 视图模型（含编辑权限、图级标记与图片临时路径）
  decorate(it) {
    const kind = it.kind || 'photo'
    const marks = it.file_marks || []
    const files = (it.files || []).map((f, i) => {
      const mk = marks[i]
      return { idx: i, path: this._paths[it.id + '_' + i] || '',
               marked: !!(mk && mk.status === 'rejected'),
               markReason: (mk && mk.reason) || '' }
    })
    const satisfied = kind === 'info'
      ? !!(it.value && String(it.value).trim())
      : files.length >= (it.min_photos || 1)
    const locked = it.status === 'pending' || it.status === 'approved'
    return {
      ...it,
      kind,
      statusText: STATUS_TEXT[it.status] || it.status,
      files,
      satisfied,
      // 待核验/已核验的项锁定；未提交/未上传/已退回均可编辑
      canEdit: !locked,
      canAdd: !locked && kind === 'photo' && files.length < MAX_PHOTOS,
      canDelete: !locked && kind === 'photo' && files.length > 0
    }
  },

  // 图片逐张取临时路径；每取到一张就重建一次视图（图片少，开销可忽略）
  fetchPhotos() {
    this._raw.forEach(it => {
      if ((it.kind || 'photo') !== 'photo') return
      ;(it.files || []).forEach((f, i) => {
        const key = it.id + '_' + i
        if (this._paths[key]) return
        api.fetchMaterialFile(this.data.no, it.id, i).then(path => {
          if (!path) return
          this._paths[key] = path
          this.applyData()
        })
      })
    })
  },

  retry() {
    this.load()
  },

  // 首次选图前告知用途（审核合规）；同意一次记录本地，之后不再打扰
  ensureConsent() {
    try { if (wx.getStorageSync(CONSENT_KEY)) return Promise.resolve(true) } catch (e) { /* ignore */ }
    return new Promise(resolve => {
      wx.showModal({
        title: '資料用途與私隱說明',
        content: '您上傳的相片只用於本合約事項的資料核驗、辦理及記錄留存，僅限本公司有權限的經辦人員查閱，不會以公開連結提供。是否同意並繼續？',
        confirmText: '同意',
        cancelText: '暫不上傳',
        success: r => {
          if (!r.confirm) return resolve(false)
          try { wx.setStorageSync(CONSENT_KEY, Date.now()) } catch (e) { /* ignore */ }
          resolve(true)
        },
        fail: () => resolve(false)
      })
    })
  },

  async onChoose(e) {
    const itemId = Number(e.currentTarget.dataset.id)
    const item = this.findItem(itemId)
    if (!item || !item.canAdd) return
    if (!(await this.ensureConsent())) return
    const remain = Math.max(1, MAX_PHOTOS - item.files.length)
    const res = await new Promise(resolve => {
      wx.chooseMedia({
        count: Math.min(remain, 3),
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        sizeType: ['compressed'],
        success: resolve,
        fail: () => resolve(null)
      })
    })
    const files = (res && res.tempFiles) || []
    if (!files.length) return
    for (const f of files) {
      wx.showLoading({ title: '上傳中…', mask: true })
      const r = await api.uploadMaterial(this.data.no, itemId, f.tempFilePath)
      wx.hideLoading()
      if (r.code !== 0) {
        wx.showToast({ title: r.msg || '上傳失敗', icon: 'none' })
        if (r.code === 401) break
        continue
      }
      this.replaceItem(r.data && r.data.item)
    }
  },

  // 圖級替換（2026-12-03）：只針對被標記的那張；新圖原位頂替，無需先刪除。
  // 被標記的圖點擊即進替換；其餘圖點擊僅預覽（綠圖不可替換，見 onTapPhoto）。
  startReplace(e) {
    const itemId = Number(e.currentTarget.dataset.id)
    const idx = Number(e.currentTarget.dataset.idx)
    const item = this.findItem(itemId)
    if (!item || !item.files[idx] || !item.files[idx].marked) return
    this._replace = { itemId, idx }
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['camera', 'album'],
      sizeType: ['compressed'],
      success: async res => {
        const f = (res.tempFiles || [])[0]
        if (!f) return
        wx.showLoading({ title: '替換中…', mask: true })
        const r = await api.uploadMaterial(this.data.no, itemId, f.tempFilePath, idx)
        wx.hideLoading()
        if (r.code !== 0) return wx.showToast({ title: r.msg || '替換失敗，請稍後重試', icon: 'none' })
        // 服務端回帶最新 doc_status（標記清完 → 審核中），狀態卡即時歸位不用重進頁面
        if (r.data && r.data.doc_status) {
          this._last = this._last || {}
          this._last.doc_status = r.data.doc_status
        }
        // 清掉該槽位的兩層緩存（頁面級 _paths + api 層 docFileCache）：
        // 不清會一直顯示舊圖，客戶以為替換沒成功
        api.invalidateDocFile(this.data.no, itemId, idx)
        delete this._paths[itemId + '_' + idx]
        this.replaceItem(r.data && r.data.item)
        wx.showToast({ title: '已重新上傳，等待核驗', icon: 'none' })
      }
    })
  },

  // 縮略圖點擊分流：被標記 → 替換；其餘 → 僅預覽（不可誤替換）
  onTapPhoto(e) {
    const itemId = Number(e.currentTarget.dataset.id)
    const idx = Number(e.currentTarget.dataset.idx)
    const item = this.findItem(itemId)
    if (item && item.files[idx] && item.files[idx].marked) return this.startReplace(e)
    this.onPreview(e)
  },

  onDeleteFile(e) {
    const itemId = Number(e.currentTarget.dataset.id)
    const idx = Number(e.currentTarget.dataset.idx)
    const item = this.findItem(itemId)
    if (!item || !item.canDelete) return
    wx.showModal({
      title: '刪除相片',
      content: '確定刪除這張相片？',
      confirmText: '刪除',
      confirmColor: '#d0342c',
      success: async r => {
        if (!r.confirm) return
        const res = await api.deleteMaterialFile(this.data.no, itemId, idx)
        if (res.code !== 0) return wx.showToast({ title: res.msg || '刪除失敗', icon: 'none' })
        this.replaceItem(res.data && res.data.item)
      }
    })
  },

  onInfoBlur(e) {
    const itemId = Number(e.currentTarget.dataset.id)
    const value = String(e.detail.value || '').trim()
    const item = this.findItem(itemId)
    if (!item || item.kind !== 'info' || !item.canEdit) return
    if ((item.value || '') === value) return
    if (!value) {
      wx.showToast({ title: '請先填寫內容', icon: 'none' })
      return
    }
    api.saveMaterialInfo(this.data.no, itemId, value).then(res => {
      if (res.code !== 0) return wx.showToast({ title: res.msg || '儲存失敗', icon: 'none' })
      this.replaceItem(res.data && res.data.item)
    })
  },

  async onPreview(e) {
    const itemId = Number(e.currentTarget.dataset.id)
    const idx = Number(e.currentTarget.dataset.idx)
    const item = this.findItem(itemId)
    if (!item) return
    const urls = item.files.map(f => f.path).filter(Boolean)
    if (!urls.length) return
    const current = (item.files[idx] && item.files[idx].path) || urls[0]
    wx.previewImage({ current, urls })
  },

  findItem(id) {
    for (const g of this.data.groups) {
      const it = g.items.find(x => x.id === id)
      if (it) return it
    }
    return null
  },

  // 用服务端返回的最新 item 替换并重建视图；新增文件从零开始下载临时路径
  replaceItem(item) {
    if (!item) return
    // 被删除的旧文件路径一并清掉，避免脏缓存
    const old = this._raw.find(it => it.id === item.id)
    if (old && (old.files || []).length > (item.files || []).length) {
      for (let i = (item.files || []).length; i < (old.files || []).length; i++) delete this._paths[item.id + '_' + i]
    }
    this._raw = this._raw.map(it => (it.id === item.id ? item : it))
    this.applyData()
    this.fetchPhotos()
  },

  onSubmit() {
    if (!this.data.canSubmit || this.data.submitting) return
    wx.showModal({
      title: '確認提交',
      content: '提交後公司同事會逐項核驗，不合格的資料會退回並說明原因。確定提交？',
      confirmText: '提交',
      success: async r => {
        if (!r.confirm) return
        this.setData({ submitting: true })
        const res = await api.submitMaterials(this.data.no)
        this.setData({ submitting: false })
        if (res.code !== 0) return wx.showToast({ title: res.msg || '提交失敗', icon: 'none' })
        wx.showToast({ title: '已提交，待公司核驗', icon: 'success' })
        if (res.data && res.data.items) {
          this._last = res.data
          this._raw = res.data.items
          this.applyData()
        }
      }
    })
  },

  // 页面含客户资料，右上角转发一律用通用封面，避免微信默认截屏
  onShareAppMessage() {
    return {
      title: '華星合同簽',
      path: '/pages/index/index',
      imageUrl: '/assets/share-cover.jpg',
      imagePath: '/assets/share-cover.jpg'
    }
  }
})
