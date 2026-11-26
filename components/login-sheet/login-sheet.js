// components/login-sheet/login-sheet.js — 半屏登录弹层
// 合规要点：用户主动触发、说明登录目的、不收集任何资料、提供明显的暂不登录入口
// 头像昵称/手机号不在这里收集：登录只换 openid / token，资料由「个人资料」独立完成
const api = require('../../utils/api')

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    show: { type: Boolean, value: false },
    // 登录目的说明，由页面传入
    reason: { type: String, value: '登入後可查閱公司發送給您的合約' },
    sampleId: { type: String, value: '' }
  },
  data: {
    busy: false
  },
  observers: {
    show(v) {
      if (v) this.setData({ busy: false })
    }
  },
  methods: {
    onLogin() { this.doLogin() },

    // 角色由服务端 user.role 决定（工作台「用户管理」里设置），不再有本地管理员演示入口
    async doLogin() {
      if (this.data.busy) return
      this.setData({ busy: true })
      try {
        const res = await api.login()
        if (res.code !== 0) {
          wx.showToast({ title: res.msg || '登入失敗', icon: 'none' })
          this.setData({ busy: false })
          return
        }
        this.setData({ busy: false })
        this.triggerEvent('success', { session: res.data })
      } catch (err) {
        wx.showToast({ title: 'WeChat 登入失敗，請重試', icon: 'none' })
        this.setData({ busy: false })
      }
    },

    openAgreement() {
      wx.navigateTo({ url: '/pages/doc/doc?type=agreement' })
    },
    openPrivacy() {
      wx.navigateTo({ url: '/pages/doc/doc?type=privacy' })
    },

    onClose() {
      if (this.data.busy) return
      this.triggerEvent('close')
    },
    onSample() {
      this.triggerEvent('sample', { id: this.data.sampleId })
    },
    noop() {}
  }
})
