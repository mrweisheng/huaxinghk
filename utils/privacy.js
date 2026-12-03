// utils/privacy.js — 隐私协议授权
// 头像昵称、手机号、选图等属于隐私接口：用户未同意《隐私保护指引》前，微信会直接拦截。
// 2023-10-17 起隐私能力全量强制，无需在 app.json 里开关。
// 注意：wx.login 本身不触发隐私授权弹窗，但服务端仍会取得 openid 等帐户资料；
// 这些资料须在隐私指引中说明，不能表述为「登录不收集个人信息」。

// 确保用户已同意隐私协议；返回 Promise<boolean>
function ensure() {
  return new Promise(resolve => {
    if (!wx.getPrivacySetting) return resolve(true) // 低版本基础库无隐私校验
    wx.getPrivacySetting({
      success: r => {
        if (!r.needAuthorization) return resolve(true)
        if (!wx.requirePrivacyAuthorize) return resolve(true)
        wx.requirePrivacyAuthorize({
          success: () => resolve(true),
          fail: () => resolve(false)
        })
      },
      fail: () => resolve(true)
    })
  })
}

// 查询是否仍需授权
function needAuthorize() {
  return new Promise(resolve => {
    if (!wx.getPrivacySetting) return resolve(false)
    wx.getPrivacySetting({
      success: r => resolve(!!r.needAuthorization),
      fail: () => resolve(false)
    })
  })
}

// 打开《小程序用户隐私保护指引》（需在小程序后台配置）
function openContract() {
  if (wx.openPrivacyContract) {
    wx.openPrivacyContract({
      fail: () => wx.navigateTo({ url: '/pages/doc/doc?type=privacy' })
    })
    return
  }
  wx.navigateTo({ url: '/pages/doc/doc?type=privacy' })
}

module.exports = { ensure, needAuthorize, openContract }
