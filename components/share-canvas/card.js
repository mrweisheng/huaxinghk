// components/share-canvas/card.js — 转发卡片图：模型 + 绘制（纯计算，不碰 wx，可在 Node 里直接跑）
// 版式照 contract-paper 的未登录首屏：红头纸面 → 合同全名 → 编号行 → 本公司 / 客戶 / 證件號碼 →
// 开头正文（渐隐）。分享卡片面积有限，不再放「登录查看完整」提示；登录门禁只在页面里。
// 分享卡片是给收件人看的转发封面，姓名 / 证件号一律脱敏，与转发人是否登录无关；
// 管理台内部页面仍显示完整资料。
const util = require('../../utils/util')
const { paperTitle, paperSub, paperMeta, previewText } = require('../contract-paper/paper-model')

// 逻辑尺寸 500×400（5:4，微信分享卡片的推荐尺寸）；导出同尺寸 JPEG，体积约 30KB，
// 不走 1000×800 PNG（前者分享端更稳，后者容易超过平台对转发图的体积限制）
const W = 500
const H = 400
const OUT_W = 500
const OUT_H = 400

// 取色与 contract-paper.wxss / app.wxss 一致
const C = {
  paper: '#fdfcf8', paperLine: '#e8e2d4',
  bar: ['#d0342c', '#b03a3e'],
  ink: '#1a1a1a', title: '#17324D', sub: '#B58A3A', meta: '#6F7E8C', body: '#1D2733',
  gate: '#2a2620', muted: '#9a8f7d', faint: '#b3a892',
  ghost: '#ece5d6', seal: '#b03a3e', sealBg: 'rgba(176,58,62,.06)',
  wx: '#07c160'
}
const FONT = 'sans-serif'
const PAD = 22 // 纸面左右内边距
const LABEL_W = 62 // 「證件號碼：」6 个字的宽度：三行的值对齐成一列
const ROW_H = 21
const LINE_H = 18 // 开头正文行高
const GHOST_H = 5 // 「隐藏正文」占位条
const GHOST_W = [1, .96, 1, .86, 1, .93, .74, .98]
const PAD_BOTTOM = 14

// 卡片模型。分享卡片一律脱敏（opts.masked !== false）；key 供画布缓存复用
function cardModel(c, opts) {
  const o = opts || {}
  // 默认脱敏：分享卡片是给收件人看的，任何调用方漏传都不能把完整姓名 / 证件号带出去
  const masked = o.masked !== false
  const signed = !!o.signed
  return {
    key: `${c.no || c.id}|${masked ? 1 : 0}|${signed ? 1 : 0}`,
    brand: '華星合同簽',
    tag: [c.title, c.sample ? '示例' : (signed ? '已簽署' : '待簽署')].filter(Boolean).join(' · '),
    title: paperTitle(c),
    sub: paperSub(c),
    meta: paperMeta(c),
    partyA: String(o.partyA == null ? '' : o.partyA),
    partyB: masked ? util.maskName(c.partyB) : String(c.partyB == null ? '' : c.partyB),
    idNo: masked ? util.maskId(c.idNo) : String(c.idNo == null ? '' : c.idNo),
    masked,
    preview: previewText(c, masked)
  }
}

function setFont(ctx, size, weight) {
  ctx.font = (weight ? weight + ' ' : '') + size + 'px ' + FONT
}

// 画布不像网页会把连续空白合成一个，这里手动合一下，并去掉首尾空白
function oneLine(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function width(ctx, s) {
  return ctx.measureText(s).width
}

// 超宽截断：放不下就裁到刚好放下「…」
function fit(ctx, text, maxW) {
  const s = String(text == null ? '' : text)
  if (width(ctx, s) <= maxW) return s
  let t = s
  while (t.length && width(ctx, t + '…') > maxW) t = t.slice(0, -1)
  return t + '…'
}

// 折行的最小单位：带单位的数字、脱敏后的证件号（字母数字接一串星号）、西文单词不拆开；中文和其他符号逐字
const ATOM_RE = /[A-Za-z]*\d\w*(?:[年月日]|[:.,\/-]\d+)*\**|[A-Za-z]+|\*+|\s+|./g
// 不能落在行首的收尾标点（含脱敏星号）、不能留在行尾的开头括号
const NO_START = '，。、；：！？）」』】〉》·%…*,.:;!?)]}'
const NO_END = '（「『【〈《([{'

// 折行。行首不留收尾标点、行尾不留开头括号（这种字挤回上一行，略超宽也不难看）；
// maxLines 限定行数，超出时最后一行以「…」收尾
function wrap(ctx, text, maxW, maxLines) {
  const list = oneLine(text).match(ATOM_RE) || []
  const lines = []
  let line = ''
  for (let i = 0; i < list.length; i++) {
    const a = list[i]
    if (!line && !a.trim()) continue // 行首不留空格
    if (line && width(ctx, line + a) > maxW &&
      NO_START.indexOf(a) < 0 && NO_END.indexOf(line.charAt(line.length - 1)) < 0) {
      lines.push(line.replace(/\s+$/, ''))
      line = ''
      if (!a.trim()) continue
    }
    line += a
  }
  if (line) lines.push(line)
  if (maxLines && lines.length > maxLines) {
    const kept = lines.slice(0, maxLines)
    kept[maxLines - 1] = fit(ctx, kept[maxLines - 1], maxW)
    return kept
  }
  return lines
}

// 开头正文：能放几行放几行，剩下的高度用占位条填满，底部渐隐回纸面。
// 高度不够两行时什么都不放：只放得下一行的话会被底部渐隐盖掉大半，像多出来的一道线
function paintBody(ctx, text, x0, x1, top, h) {
  if (h < 3 + LINE_H * 2) return
  const w = x1 - x0
  ctx.save()
  ctx.beginPath()
  ctx.rect(x0, top, w, h)
  ctx.clip()
  let y = top + 3
  if (text) {
    setFont(ctx, 11.5)
    ctx.fillStyle = C.body
    ctx.textAlign = 'left'
    const max = Math.min(6, Math.floor((h - 3) / LINE_H))
    if (max > 0) {
      wrap(ctx, text, w, max).forEach(l => {
        ctx.fillText(l, x0, y + LINE_H / 2)
        y += LINE_H
      })
    }
  }
  y += 6
  ctx.fillStyle = C.ghost
  for (let i = 0; y + GHOST_H <= top + h; i++, y += GHOST_H + 11) {
    roundRect(ctx, x0, y, w * GHOST_W[i % GHOST_W.length], GHOST_H, GHOST_H / 2)
    ctx.fill()
  }
  const fade = ctx.createLinearGradient(0, top + h - 20, 0, top + h)
  fade.addColorStop(0, 'rgba(253,252,248,0)')
  fade.addColorStop(1, C.paper)
  ctx.fillStyle = fade
  ctx.fillRect(x0, top + h - 20, w, 20)
  ctx.restore()
}

// 双方信息的一行：标签在左，值从 LABEL_W 起对齐。
// masked：脱敏值，照页面 .masked 画成红字浅底；strong：不脱敏时值用重一点的字（姓名 / 公司名）
function partyRow(ctx, x0, x1, y, label, value, opts) {
  const masked = !!opts.masked
  setFont(ctx, 12)
  ctx.fillStyle = C.body
  ctx.textAlign = 'left'
  ctx.fillText(label, x0, y + ROW_H / 2)
  const vx = x0 + LABEL_W
  const text = fit(ctx, oneLine(value), x1 - vx - (masked ? 10 : 0))
  if (!text) return
  if (masked) {
    setFont(ctx, 12, 'bold')
    ctx.fillStyle = C.sealBg
    roundRect(ctx, vx - 5, y + 3.5, width(ctx, text) + 10, ROW_H - 7, 3)
    ctx.fill()
    ctx.fillStyle = C.seal
  } else {
    setFont(ctx, 12, opts.strong ? 'bold' : '')
  }
  ctx.fillText(text, vx, y + ROW_H / 2)
}

function paint(ctx, m) {
  ctx.save()
  ctx.textBaseline = 'middle'

  // 底：页面灰底
  const bg = ctx.createLinearGradient(0, 0, 0, H)
  bg.addColorStop(0, '#fafbfc')
  bg.addColorStop(1, '#eef1f4')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)

  // 纸面（带投影）
  const px = 16
  const py = 14
  const pw = W - px * 2
  const ph = H - py * 2
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,.10)'
  ctx.shadowBlur = 16
  ctx.shadowOffsetY = 5
  ctx.fillStyle = C.paper
  roundRect(ctx, px, py, pw, ph, 9)
  ctx.fill()
  ctx.restore()

  // 以下内容都裁在纸面圆角内
  ctx.save()
  roundRect(ctx, px, py, pw, ph, 9)
  ctx.clip()

  // 红头
  const bar = ctx.createLinearGradient(0, 0, W, 0)
  bar.addColorStop(0, C.bar[0])
  bar.addColorStop(1, C.bar[1])
  ctx.fillStyle = bar
  ctx.fillRect(px, py, pw, 4)

  const x0 = px + PAD
  const x1 = px + pw - PAD
  const cw = x1 - x0
  let y = py + 15

  // 品牌行：左边产品名，右边「业务类型 · 签署状态」
  const mark = 15
  const mg = ctx.createLinearGradient(x0, y, x0 + mark, y + mark)
  mg.addColorStop(0, '#0ac56a')
  mg.addColorStop(1, '#079a4d')
  ctx.fillStyle = mg
  roundRect(ctx, x0, y, mark, mark, 4)
  ctx.fill()
  ctx.fillStyle = '#fff'
  setFont(ctx, 10, 'bold')
  ctx.textAlign = 'center'
  ctx.fillText('華', x0 + mark / 2, y + mark / 2 + 0.5)
  ctx.fillStyle = C.ink
  setFont(ctx, 11.5, 'bold')
  ctx.textAlign = 'left'
  ctx.fillText(m.brand, x0 + mark + 6, y + mark / 2 + 0.5)
  if (m.tag) {
    setFont(ctx, 10)
    ctx.fillStyle = C.muted
    ctx.textAlign = 'right'
    ctx.fillText(fit(ctx, m.tag, cw - 120), x1, y + mark / 2 + 0.5)
  }
  y += mark + 9

  // 合同全名：居中加粗，最多两行
  setFont(ctx, 22, 'bold')
  ctx.fillStyle = C.title
  ctx.textAlign = 'center'
  wrap(ctx, m.title, cw, 2).forEach(l => {
    ctx.fillText(l, W / 2, y + 15.5)
    y += 31
  })

  // 英文副标（页面 .b-sub 是全大写）
  if (m.sub) {
    setFont(ctx, 9.5, 'bold')
    ctx.fillStyle = C.sub
    ctx.fillText(fit(ctx, oneLine(m.sub).toUpperCase(), cw), W / 2, y + 7)
    y += 14
  }
  y += 3

  // 编号 / 签署日期行
  if (m.meta) {
    setFont(ctx, 10, 'bold')
    ctx.fillStyle = C.meta
    ctx.textAlign = 'left'
    wrap(ctx, m.meta, cw, 2).forEach(l => {
      ctx.fillText(l, x0, y + 7.5)
      y += 15
    })
    y += 9
  }

  ctx.fillStyle = C.paperLine
  ctx.fillRect(x0, y, cw, 1)
  y += 10

  // 双方信息：未登录脱敏成红字浅底，与页面一致
  partyRow(ctx, x0, x1, y, '本公司：', m.partyA, { strong: true })
  y += ROW_H
  partyRow(ctx, x0, x1, y, '客　戶：', m.partyB, { masked: m.masked, strong: true })
  y += ROW_H
  partyRow(ctx, x0, x1, y, '證件號碼：', m.idNo, { masked: m.masked })
  y += ROW_H + 9

  ctx.fillStyle = C.paperLine
  ctx.fillRect(x0, y, cw, 1)
  y += 10

  // 正文预览 + 占位条直接铺到纸面底部：卡片面积有限，不再画登录提示
  const bodyTop = y
  const bodyBottom = py + ph - PAD_BOTTOM
  paintBody(ctx, m.preview, x0, x1, bodyTop, bodyBottom - bodyTop)

  ctx.restore()
  ctx.restore()
}

module.exports = { W, H, OUT_W, OUT_H, cardModel, paint }
