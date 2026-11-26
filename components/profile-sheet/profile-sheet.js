// components/profile-sheet/profile-sheet.js — 个人资料（头像 / 昵称 / 手机号）
// 与登录完全解耦：可跳过、可随时修改；头像昵称属于隐私接口，需先同意隐私协议。
// 昵称用 form + form-type=submit 收集，这是官方推荐方式（blur 时会异步做内容安全检测）。
// 手机号验证复用 phone-sheet（弹在个人资料层之上），微信验证 / 手动输入两种方式都在那里处理。
const api = require('../../utils/api')
const privacy = require('../../utils/privacy')

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    show: { type: Boolean, value: false },
    // 签署前强制补齐手机号
    requirePhone: { type: Boolean, value: false },
    hint: { type: String, value: '' }
  },
  data: {
    avatarUrl: '',
    nickname: '',
    phoneMasked: '',
    initial: 'W',
    busy: false,
    needsPrivacy: false,
    showPhone: false
  },
  observers: {
    show(v) {
      if (!v) return
      const s = api.getSession() || {}
      const nickname = s.nickname || ''
      this._nickEdited = false
      this.setData({
        avatarUrl: s.avatarUrl || '',
        nickname,
        phoneMasked: s.phoneMasked || '',
        initial: (nickname || 'W')[0],
        busy: false,
        needsPrivacy: false,
        showPhone: false
      })
      privacy.needAuthorize().then(n => this.setData({ needsPrivacy: n }))
      // 资料以服务端为准：打开时刷新一次（头像 / 手机号 / 角色可能在别处变更）
      api.refreshProfile().then(res => {
        if (res.code !== 0 || !this.data.show) return
        const u = res.data || {}
        const name = u.nickname || ''
        this.setData({
          avatarUrl: u.avatarUrl || '',
          phoneMasked: u.phoneMasked || '',
          // 用户已经开始输入昵称时不要覆盖输入框
          nickname: this._nickEdited ? this.data.nickname : name,
          initial: (this.data.nickname || name || 'W')[0]
        })
      })
    }
  },
  methods: {
    async onAgree() {
      const ok = await privacy.ensure()
      if (ok) {
        this.setData({ needsPrivacy: false })
        wx.showToast({ title: '已同意，可設定頭像暱稱', icon: 'none' })
      }
    },
    openPrivacy() { privacy.openContract() },

    // 未同意隐私协议时点击头像 → 先弹授权
    onAvatarTap() {
      if (this.data.needsPrivacy) this.onAgree()
    },
    async onChooseAvatar(e) {
      const temp = (e.detail && e.detail.avatarUrl) || ''
      if (!temp || this.data.busy) return
      this.setData({ busy: true })
      const res = await api.uploadAvatar(temp)
      this.setData({ busy: false })
      if (res.code !== 0) return wx.showToast({ title: res.msg || '頭像上傳失敗，請重試', icon: 'none' })
      this.setData({ avatarUrl: res.data })
    },

    onNickInput(e) {
      const v = (e.detail.value || '')
      this._nickEdited = true
      this.setData({ nickname: v, initial: (v.trim() || 'W')[0] })
    },

    // 手机号：点开验证弹层（微信不允许代码直接唤起手机号授权，必须由用户点按钮）
    openPhone() {
      this.setData({ showPhone: true })
    },
    onPhoneDone(e) {
      this.setData({ phoneMasked: (e.detail && e.detail.phoneMasked) || '', showPhone: false })
      wx.showToast({ title: '手機號碼已驗證', icon: 'success' })
    },
    onPhoneClose() {
      this.setData({ showPhone: false })
    },

    async onSave(e) {
      if (this.data.busy) return
      const nickname = (((e.detail && e.detail.value && e.detail.value.nickname) || this.data.nickname) || '').trim()

      if (this.data.requirePhone && !this.data.phoneMasked) {
        wx.showToast({ title: '請先驗證手機號碼', icon: 'none' })
        return
      }
      if (!nickname && !this.data.avatarUrl && !this.data.phoneMasked) {
        wx.showToast({ title: '可稍後再填，不影響使用', icon: 'none' })
        this.triggerEvent('close')
        return
      }

      this.setData({ busy: true })
      // 头像在选择时已即时上传（uploadAvatar），这里只保存昵称
      const res = await api.updateProfile({ nickname })
      this.setData({ busy: false })
      if (res.code !== 0) {
        wx.showToast({ title: res.msg || '儲存失敗', icon: 'none' })
        return
      }
      this.triggerEvent('saved', { session: res.data })
      this.triggerEvent('close')
      wx.showToast({ title: '已儲存', icon: 'success' })
    },

    onClose() {
      if (!this.data.busy) this.triggerEvent('close')
    },
    noop() {}
  }
})
