// components/contract-paper/paper-model.js — 纸面摘要：合同全名 / 编号行 / 预览开头正文
// 未登录首屏（contract-paper 的 preview）和转发卡片图（components/share-canvas）共用这一份口径，
// 两处的合同标题、脱敏姓名 / 证件号、开头正文保持一致。
const util = require('../../utils/util')

// 合同全名：blocks 的 title 块；没有（如本地游客样例）时退回 contract.title（业务类型名）
function paperTitle(c) {
  const b = ((c && c.blocks) || []).find(x => x.kind === 'title')
  return (b && b.text) || (c && c.title) || ''
}

// 英文副标：blocks 的 subtitle 块，没有（如本地游客样例）时退回 contract.sub
function paperSub(c) {
  const b = ((c && c.blocks) || []).find(x => x.kind === 'subtitle')
  return b ? String(b.text == null ? '' : b.text) : ((c && c.sub) || '')
}

// 编号 / 签署日期行：blocks 的 meta 块，没有则留空
function paperMeta(c) {
  const b = ((c && c.blocks) || []).find(x => x.kind === 'meta')
  return b ? String(b.text == null ? '' : b.text) : ''
}

// 预览正文里如果出现客户姓名 / 证件号，同样做脱敏，避免正文比顶部摘要露出更多
function maskText(text, name, id) {
  let s = String(text == null ? '' : text)
  if (name) s = s.split(String(name)).join(util.maskName(name))
  if (id) s = s.split(String(id)).join(util.maskId(id))
  return s
}

// 预览用的开头正文：跳过第一张双方信息表（首屏已用摘要代替），在下一张表之前取第一段正文；
// 找不到就返回空串，不放正文，避免把金额表 / 车辆表里的内容提前露出。
// mask=true 时正文里的客户姓名 / 证件号一并脱敏
function previewText(c, mask) {
  const blocks = (c && c.blocks) || []
  let skippedTable = false
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    if (b.kind === 'sign') break
    if (b.kind === 'table') {
      if (!skippedTable) { skippedTable = true; continue }
      break
    }
    if (b.kind === 'p') {
      const text = String(b.text == null ? '' : b.text)
      return mask ? maskText(text, c.partyB, c.idNo) : text
    }
  }
  return ''
}

module.exports = { paperTitle, paperSub, paperMeta, previewText }
