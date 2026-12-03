// app.js
const api = require('./utils/api')

App({
  onLaunch() {
    // 恢复业务会话（token 过期由 api 层 401 → 重新 wx-login 兜底）
    this.globalData.session = api.getSession()

    // 静默登录：wx.login → 线上 /api/auth/wx-login 换 token + user；不弹隐私授权弹窗，
    // 但服务端会取得 openid 等帐户资料，具体范围见《私隐保护指引》
    // 每次冷启动都重新登录：换新 token（30 天续期），并用服务端最新 user 刷新已有会话，
    // 后台改的角色下次启动即生效。失败时沿用本地缓存的登录态，不影响使用。
    // 页面无需等待（入口页会等这个结果再按角色分发），登录态由 api.setSession 同步到 globalData
    this.loginReady = api.silentLogin(true)
      .then(id => {
        this.globalData.identity = id
        return id
      })
      .catch(() => null)
  },
  globalData: {
    session: null,
    identity: null
  }
})
