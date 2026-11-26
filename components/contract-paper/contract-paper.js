// components/contract-paper/contract-paper.js — 合同纸面：按服务端 blocks 渲染
// blocks 规则见 docs/对外合同查询接口说明.md：
//   kind = meta/title/subtitle/h/p/table/sign，顺序与 docx 完全一致，照块渲染。
//   sign 块恒为最后：双方各一张竖排卡（公司侧=含「华星」的格）；高才移民原表是四列两行，
//   这里按「甲方 | 乙方」两列重组，避免手机上四列并排挤压。
//   stamped=true 才叠公司印信图；空段即图片位；客户签名图叠客户格（签名线下方）。
// 印信图用 ?key= 直连（<image> 带不了鉴权头）；客户签名图由 api 层经 me 接口取成本地
// 临时文件路径后给到 signed.sigPath（带 ?key= 的对外地址取不到示例合同的签名）。
const config = require('../../utils/config')
const util = require('../../utils/util')
const { tableModel } = require('./table-model')
const { paperTitle, paperSub, paperMeta, previewText } = require('./paper-model')

const SEAL_URL = `${config.BASE_URL}/api/open/company-seal.png?key=${config.OPEN_API_KEY}`
const SIGN_URL = `${config.BASE_URL}/api/open/company-sign.png?key=${config.OPEN_API_KEY}`

function firstEmptyAfter(lines, idx) {
  if (idx < 0) return -1
  for (let i = idx + 1; i < lines.length; i++) {
    if (!String(lines[i]).trim()) return i
  }
  return -1
}

// sign 块 → 渲染模型。图片宽度按文档实测尺寸换算（px×2=rpx）：
// 公司签字 154px、公司公章 125px、客户签名 163px（双方两列卡）；
// 高才移民重组成两列后每格更窄，图片按 110/95/120px 收窄，再由 max-width 兜底
function buildSign(b, signed, mode) {
  if (!b) return null
  const rows = b.rows || []
  const stamped = !!b.stamped
  const showImgs = mode !== 'preview'
  const sigUrl = (signed && signed.sigPath) || ''

  // 高才移民：原表是「甲方签字｜签名线｜乙方｜公司名」四列两行。
  // 手机上四列会挤成一条条，这里按左右两组重组成两张卡，复用版式 A 的渲染。
  if (rows.length >= 2 && (rows[0] || []).length >= 4) {
    const r0 = rows[0]
    const r1 = rows[1] || []
    const pairs = [[0, 1], [2, 3]]
    const cells = pairs.map(pair => {
      const label = String(r0[pair[0]] == null ? '' : r0[pair[0]])
      const value = String(r0[pair[1]] == null ? '' : r0[pair[1]])
      const isCompany = (label + value).indexOf('华星') >= 0
      // 签名线（一串下划线）不显示文字，改用图片位；公司名、日期照原样保留
      const head = /^_{2,}$/.test(value.trim()) ? label : label + value
      const lines = [{ text: head, cls: 'sg-party', empty: false, img: '', imgW: 0 }]
      if (isCompany) {
        if (showImgs && stamped) {
          lines.push({ text: '', empty: false, img: SIGN_URL, imgW: 220 })
          lines.push({ text: '', empty: false, img: SEAL_URL, imgW: 190 })
        } else {
          lines.push({ text: '', empty: true, img: '', imgW: 0 })
        }
      } else if (showImgs && sigUrl) {
        lines.push({ text: '', empty: false, img: sigUrl, imgW: 240 })
      } else {
        lines.push({ text: '', empty: true, img: '', imgW: 0 })
      }
      lines.push({
        text: String(r1[pair[0]] == null ? '' : r1[pair[0]]) + String(r1[pair[1]] == null ? '' : r1[pair[1]]),
        cls: 'sg-date', empty: false, img: '', imgW: 0
      })
      return { lines, isCompany }
    })
    return { layout: 'A', cells, stamped, showImgs }
  }

  // 版式 A：一行的两格，格内多行文本，空行=图片位
  const cells = (rows[0] || []).map(text => {
    const lines = String(text).split('\n')
    const isCompany = String(text).indexOf('华星') >= 0
    const lineIdx = lines.findIndex(l => /_{2,}/.test(l))
    const sealIdx = lines.findIndex(l => l.indexOf('公司印章') >= 0)
    const sigSlot = firstEmptyAfter(lines, lineIdx)
    const sealSlot = firstEmptyAfter(lines, sealIdx)
    const rendered = lines.map((l, i) => {
      let img = ''
      let imgW = 0
      if (showImgs && i === sigSlot) {
        if (isCompany && stamped) { img = SIGN_URL; imgW = 308 }
        else if (!isCompany && sigUrl) { img = sigUrl; imgW = 326 }
      }
      if (showImgs && i === sealSlot && isCompany && stamped) { img = SEAL_URL; imgW = 250 }
      return { text: l, cls: '', empty: !String(l).trim(), img, imgW }
    })
    return { lines: rendered, isCompany }
  })
  return { layout: 'A', cells, stamped, showImgs }
}

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    contract: { type: Object, value: null },
    mode: { type: String, value: 'preview' }, // preview | full | signed | admin | sample
    signed: { type: Object, value: null },
    partyA: { type: String, value: '' },
    // 是否已阅读至合同底部：未读完不允许签署
    canSign: { type: Boolean, value: false }
  },
  data: {
    titleText: '', subText: '', metaText: '',
    bodyBlocks: [],
    headBlocks: [],
    signModel: null,
    masked: false,
    showRibbon: false,
    showSignZone: false,
    showSignedInfo: false,
    maskName: '', maskId: '',
    fmtTime: '',
    // 未登录首屏「隐藏正文」占位条的根数：比任何屏幕能放下的都多，多出的被裁掉
    ghostBars: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]
  },
  observers: {
    'contract, mode, signed': function (c, mode, signed) {
      if (!c) return
      const blocks = c.blocks || []
      const signB = blocks.filter(b => b.kind === 'sign').pop() || null
      // table 块带上排版模型（WXML 不做运算，只照模型排）
      const body = blocks
        .filter(b => ['title', 'subtitle', 'meta', 'sign'].indexOf(b.kind) < 0)
        .map(b => (b.kind === 'table' ? Object.assign({}, b, { model: tableModel(b) }) : b))

      // preview：只放一段开头正文做预览，不渲染全文模糊层，避免把表格 / 金额条款
      // 提前露出；取哪一段（连同脱敏）与转发卡片图共用 paper-model.previewText。
      // 纸面撑满一屏（见 contract.wxss），登录门禁落在纸面底部，中间用占位条填满
      const head = mode === 'preview' ? previewText(c, true) : ''
      const headBlocks = head ? [{ kind: 'p', text: head }] : []

      this.setData({
        titleText: paperTitle(c),
        subText: paperSub(c),
        metaText: paperMeta(c),
        bodyBlocks: body,
        headBlocks,
        signModel: buildSign(signB, signed, mode),
        masked: mode === 'preview',
        showRibbon: !!signed && mode !== 'preview' && mode !== 'full',
        showSignZone: mode === 'full',
        showSignedInfo: !!signed && (mode === 'signed' || mode === 'admin'),
        maskName: util.maskName(c.partyB),
        maskId: util.maskId(c.idNo),
        fmtTime: signed ? util.fmt(signed.time) : ''
      })
    }
  },
  methods: {
    onSign() { this.triggerEvent('sign') },
    onLogin() { this.triggerEvent('login') }
  }
})