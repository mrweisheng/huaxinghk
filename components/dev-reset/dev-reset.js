// components/dev-reset/dev-reset.js — 测试工具：一键清除登录态与已签合同数据
// 仅开发版 / 体验版渲染，正式版（release）不显示，避免误操作真实用户数据。
const api = require('../../utils/api')

Component({
  data: {
    show: false
  },

  lifetimes: {
    attached() {
      let env = ''
      try { env = wx.getAccountInfoSync().miniProgram.envVersion } catch (e) { /* ignore */ }
      this.setData({ show: env !== 'release' })
    }
  },

  methods: {
    onTap() {
      if (this._busy) return
      this._busy = true
      api.resetDemo()
      wx.showToast({ title: '測試資料已清除', icon: 'none', duration: 1200 })
      setTimeout(() => {
        this._busy = false
        const pages = getCurrentPages()
        const top = pages[pages.length - 1]
        if (!top) return
        // 管理台重置后已无管理员身份，直接回到客户端列表
        if (top.route === 'pages/admin/admin') {
          wx.reLaunch({ url: '/pages/list/list' })
          return
        }
        // 其余页面原地刷新为游客态，不整页重载、不跳闪屏
        if (top.route === 'pages/list/list') top.setData({ filter: 'all' })
        if (typeof top.onShow === 'function') top.onShow()
      }, 400)
    }
  }
})
