// components/contract-paper/contract-paper.js — 合同纸面：按服务端 blocks 渲染
// blocks 规则见 docs/对外合同查询接口说明.md：
//   kind = meta/title/subtitle/h/p/table/sign，顺序与 docx 完全一致，照块渲染。
//   sign 块恒为最后：双方各一张竖排卡（公司侧=含「华星」的格）；高才移民原表是四列两行，
//   这里按「甲方 | 乙方」两列重组，避免手机上四列并排挤压。
//   卡内不照抄 docx 行，主动构造对称序列：抬头/标签/CSS 签名线/签名图位/[公司印章+章图位]/日期，
//   图位固定高度、日期底部对齐（2026-12-02，修折行与两侧错位）；stamped=true 才叠公司印信图。
// 印信图用 ?key= 直连（<image> 带不了鉴权头）；客户签名图由 api 层经 me 接口取成本地
// 临时文件路径后给到 signed.sigPath（带 ?key= 的对外地址取不到示例合同的签名）。
const config = require('../../utils/config')
const util = require('../../utils/util')
const { tableModel } = require('./table-model')
const { paperTitle, paperSub, paperMeta, previewText } = require('./paper-model')

const SEAL_URL = `${config.BASE_URL}/api/open/company-seal.png?key=${config.OPEN_API_KEY}`
const SIGN_URL = `${config.BASE_URL}/api/open/company-sign.png?key=${config.OPEN_API_KEY}`

// sign 块 → 渲染模型（2026-12-02 重构：不再逐行照抄 docx 文本，主动构造对称卡）。
// 之前逐行渲染有四个别扭：41 个下划线签名线在窄卡折成两条、两格抬头长短不同导致
// 签名线/日期高低不齐、客户格的印章占位空段没图可填塌成一行、签名回传补的等高空段
// 再推一把。现在两卡统一序列：抬头 / 标签 / CSS 签名线（一条，永不折行）/ 签名图位 /
// 〔公司印章 + 章图位〕/ 日期；图位固定高度（没图也占位，客户未签/取消电子签章同样占位），
// 日期 margin-top:auto 底部对齐——日期永远同线。docx 行里除抬头/标签/日期外的
// 下划线行与空段（含签名回传补的）全部丢弃。
function cellModel(text, opts) {
  const ls = String(text || '').split('\n').map(s => s.trim())
  const take = test => { const i = ls.findIndex(test); return i < 0 ? '' : ls.splice(i, 1)[0] }
  const party = take(s => s)
  const label = take(s => s.indexOf('签署') >= 0 || s.indexOf('簽署') >= 0)
  const sealLabel = take(s => s.indexOf('公司印章') >= 0)
  const date = take(s => s.indexOf('日期') >= 0)
  const sigImg = opts.isCompany
    ? (opts.stamped && opts.showImgs ? SIGN_URL : '')
    : (opts.showImgs && opts.sigUrl ? opts.sigUrl : '')
  const sealImg = opts.isCompany && opts.stamped && opts.showImgs ? SEAL_URL : ''
  return { party, label, date, isCompany: opts.isCompany,
           sealLabel: sealLabel || '公司印章：', sigImg, sealImg }
}

function buildSign(b, signed, mode) {
  if (!b) return null
  const rows = b.rows || []
  const stamped = !!b.stamped
  const showImgs = mode !== 'preview'
  const sigUrl = (signed && signed.sigPath) || ''
  const mk = (text, isCompany) => cellModel(text, { isCompany, stamped, showImgs, sigUrl })

  // 高才移民：原表是「甲方签字｜签名线｜乙方｜公司名」四列两行。
  // 手机上四列会挤成一条条，这里按左右两组重组成两张卡，复用同一卡模型。
  if (rows.length >= 2 && (rows[0] || []).length >= 4) {
    const r0 = rows[0] || []
    const r1 = rows[1] || []
    const cells = [[0, 1], [2, 3]].map(pair => {
      const label = String(r0[pair[0]] == null ? '' : r0[pair[0]])
      const value = String(r0[pair[1]] == null ? '' : r0[pair[1]])
      const isCompany = (label + value).indexOf('华星') >= 0
      // 签名线（一串下划线）不进文本，统一由 CSS 签名线呈现
      const head = /^_{2,}$/.test(value.trim()) ? label : label + value
      const m = mk(head, isCompany)
      // 日期行在表的第二行：左右两半拼回一句
      m.date = String(r1[pair[0]] == null ? '' : r1[pair[0]]) +
               String(r1[pair[1]] == null ? '' : r1[pair[1]])
      return m
    })
    return { layout: 'A', cells }
  }

  // 版式 A（车/过户/新办）：一行两格
  const cells = (rows[0] || []).map(text => mk(text, String(text).indexOf('华星') >= 0))
  return { layout: 'A', cells }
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