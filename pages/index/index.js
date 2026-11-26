// pages/index/index.js — 入口路由：普通打开 / 分享卡片落地统一分发
// 签署状态以服务端为准（详情页加载时判定），入口只负责按会话角色分发。
const api = require('../../utils/api')
const util = require('../../utils/util')

// 启动页最少停留时长：避免一闪而过
const MIN_SPLASH = 400
// 等待启动登录结果的上限：超时或失败都按本地缓存的会话分发，不卡在启动页
const LOGIN_WAIT = 1500

// 分享落地参数原样透传给详情页；by 是转发人昵称（转发时带在分享路径里）
function shareQuery(options) {
  let q = `id=${options.id}${options.from === 'share' ? '&from=share' : ''}`
  if (options.by) q += `&by=${encodeURIComponent(util.qs(options.by))}`
  return q
}

Page({
  data: { hint: '正在開啟…' },

  async onLoad(options) {
    const t0 = Date.now()
    const id = options.id || ''

    let url = ''
    let hint = '正在開啟…'

    if (id) {
      // 分享落地：/pages/index/index?id=xx&from=share&by=xx → 合同详情（门禁/待签/已签由详情页判定）
      url = `/pages/contract/contract?${shareQuery(options)}`
      hint = '正在開啟合約…'
    } else {
      // 已登录用户：等启动时的静默登录出结果再分发，角色以服务端最新为准
      // （后台刚改的管理员角色，下次打开即生效）
      const app = getApp()
      if (api.getSession() && app && app.loginReady) {
        await Promise.race([app.loginReady, new Promise(r => setTimeout(r, LOGIN_WAIT))])
      }
      if (this._unloaded) return
      const session = api.getSession()
      if (session && session.role === 'admin') {
        url = '/pages/admin/admin'
        hint = '正在進入管理台…'
      } else {
        // 游客与登录客户都进合同列表（游客可浏览示例，点详情才触发登录）
        url = '/pages/list/list'
        hint = '正在進入合約列表…'
      }
    }

    this.setData({ hint: hint })
    this._timer = setTimeout(() => wx.redirectTo({ url }), Math.max(0, MIN_SPLASH - (Date.now() - t0)))
  },

  onUnload() {
    this._unloaded = true
    if (this._timer) clearTimeout(this._timer)
  }
})
