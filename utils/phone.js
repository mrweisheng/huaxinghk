// utils/phone.js — 手机号绑定
// 方式 A（首选）：<button open-type="getPhoneNumber"> → e.detail.code → 后台换微信验证过的手机号
//   前提：非个人主体 + 已完成认证 + 隐私指引中勾选"手机号"；0.03 元/次成功调用。
// 方式 B（兜底）：用户手动输入 8-15 位数字 → api.bindPhone({ phone })。
//   接口文档写明「未认证小程序退化为输入框」：微信侧拿不到 code、且不是用户拒绝时，
//   体验版 / 正式版同样退化为手动输入，否则这些环境无法签署。
// 开发版额外常驻「手动输入」入口，方便联调。

function isDev() {
  try {
    return wx.getAccountInfoSync().miniProgram.envVersion === 'develop'
  } catch (e) {
    return false
  }
}

// 微信手机号验证在当前环境是否不可用（拿过一次「不可用」后记住，下次直接进手动输入）
let wxUnavailable = false
function markUnavailable() { wxUnavailable = true }
function unavailable() { return wxUnavailable }
// 是否展示「手动输入」入口
function manualAllowed() { return wxUnavailable || isDev() }

// 归一 getPhoneNumber 回调：
//   code 已拿到凭证 / deny 用户拒绝 / privacy 未同意隐私指引 / unavailable 拿不到凭证
function readEvent(e) {
  const d = (e && e.detail) || {}
  if (d.code) return { kind: 'code', code: d.code }
  const msg = d.errMsg || ''
  if (/deny|cancel/i.test(msg)) return { kind: 'deny' }
  if (/privacy/i.test(msg)) return { kind: 'privacy' }
  return { kind: 'unavailable' }
}

// 与服务端一致：8-15 位纯数字（大陆 11 位、香港 8 位）
function validPhone(v) { return /^[0-9]{8,15}$/.test(String(v || '').trim()) }

module.exports = { isDev, unavailable, manualAllowed, markUnavailable, readEvent, validPhone }
