// utils/util.js — 通用工具
const pad = n => (n < 10 ? '0' + n : '' + n)

function fmt(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
function fmtShort(ts) {
  const d = new Date(ts)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
function maskName(name) { return name ? name[0] + '**' : '**' }
function maskId(id) { return id ? id.slice(0, 4) + '************' : '****' }
// 金额脱敏：保留符号与小数位结构，如 ¥38,000.00 → ¥**,***.00（兼容 HK$）
function maskMoney(amt) {
  if (!amt) return '¥*,***.00'
  const m = String(amt).match(/^(HK\$|¥)([\d,]+)\.(\d+)$/)
  if (!m) return '¥*,***.00'
  const intPart = m[2].replace(/\d/g, '*')
  return `${m[1]}${intPart}.${m[3]}`
}
function maskCn(cn) { return cn ? cn.replace(/./g, '*') : '***' }

// 金额格式化：360000 + CNY → ¥360,000.00；HKD → HK$360,000.00
function fmtMoney(amount, currency) {
  const n = Number(amount)
  if (!isFinite(n)) return ''
  const sym = currency === 'HKD' ? 'HK$' : '¥'
  const fixed = n.toFixed(2)
  const [int, dec] = fixed.split('.')
  return sym + int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + dec
}

// '2026-11-22' / '2026-11-22 16:36:52' → 2026年11月22日
function fmtDateCn(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return String(s || '')
  return `${m[1]}年${Number(m[2])}月${Number(m[3])}日`
}

// 服务端时间串 '2026-11-22 16:36:52' → 时间戳（iOS 兼容）
function parseTime(s) {
  if (!s) return 0
  const t = new Date(String(s).replace(' ', 'T')).getTime()
  return isFinite(t) ? t : 0
}

// 页面参数解码：入口页收到的是否已解码随基础库 / 入口而异，这里两种情况都兼容
function qs(s) {
  const v = String(s || '')
  try { return decodeURIComponent(v) } catch (e) { return v }
}

module.exports = { fmt, fmtShort, maskName, maskId, maskMoney, maskCn, fmtMoney, fmtDateCn, parseTime, qs }