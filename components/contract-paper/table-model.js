// components/contract-paper/table-model.js — 合同表格 → 手机端排版模型
// blocks 只带二维文本（合并格留空串），列宽、合并、底色都没有，版式只能从数据形态推断。
// 规则按后端全部模板的实际结构定（卖车 / 收车 / 高新过户 / 纳税过户 / 四个口岸的新办 / 高才移民）：
//   pairs    4 列多行：双方信息表「甲方标签｜值｜乙方标签｜值」→ 甲方、乙方各一张竖排小卡
//   kv       2 列，首列是短标签（车辆数据、过户信息、费用）：标签列收窄，值占大头
//   list     2 列且首列全空：首列只是装饰色条 → 去掉，每期一张卡片（高才移民分期付款）
//   two      其余 2 列：两块并列的长内容（新办的收款账户）→ 上下各占整行
//   one      1 列：整行
//   fees     3 列多行、第三列是金额数字：费用表「项目｜金额大写｜金额数字」→ 项目在左，
//            右边一格内数字在上、大写在下
//   feehead  单行 3–4 列且含金额（高才移民的服务费汇总）→ 一张费用卡：标签 / 数字 / 大写 / 期数
//   stack    其余单行多列：每格占整行，宁可长也不横向挤
//   cols     没见过的多行形态：逐格竖排，保证不丢内容
// 统一输出 groups：每组是一张表，组内是行，行内是格，WXML 用一套结构排完。
// 只改排布，不改文字：每个非空的格都原样进入模型。
const NUM_RE = /[A-Za-z¥￥$]{0,4}\d[\d,]*(?:\.\d+)?%?/g
const CJK_RE = /[\u4e00-\u9fff]/
const PARTY_RE = /甲方|乙方|卖方|买方|委托方|服务方|客户/
// 单行表格里含货币金额的格（高才移民服务费汇总）
const MONEY_RE = /(?:HK\$|RMB|CNY|USD|¥|￥|\$)\s*\d[\d,]*/
// 费用格的「像金额」判断：带币种数字，或「元整 / 大写」字样（空白模板也会命中）
const AMOUNTISH_RE = /(?:HK\$|RMB|CNY|USD|¥|￥|\$)\s*\d|元整|大写/
// 「港币（大写）伍拾万元整（HK$500,000 / ¥444,400）」→ 大写、数字两行
const AMOUNT_TAIL_RE = /^([\s\S]*?)[（(]\s*([^（）()]*(?:HK\$|RMB|CNY|USD|¥|￥|\$)\s*\d[\d,]*(?:\.\d+)?(?:\s*\/\s*[^（）()]*?(?:HK\$|RMB|CNY|USD|¥|￥|\$)?\s*\d[\d,]*(?:\.\d+)?)?[^（）()]*)[）)]\s*$/
// 分期行开头的期数 / 款项名（后面必须跟标点、空格或行尾，避免把「第二期款」截成「第二期」）
const PHASE_RE = /^\s*(第[一二三四五六七八九十百]+期(?:款)?|首期款|首期|定金|订金|尾款|余款|中期|末期|全款)(?:\s*[：:，,]\s*|\s+|$)([\s\S]*)$/

const filled = s => !!String(s == null ? '' : s).trim()

// 把一段文字拆成片段，标出含数字的（金额、电话、证件号、车架号），排版时不从数字中间断行：
//   n=1 不超过 12 个字符（金额、电话、香港身份证）任何列都不拆；
//   n=2 13–24 个字符（内地身份证、车架号、银行户口）只在占大半行的格里不拆；
//   n=0 更长的照常折行，免得撑破格子
function segments(text) {
  const s = String(text == null ? '' : text)
  const segs = []
  let last = 0
  let m
  NUM_RE.lastIndex = 0
  while ((m = NUM_RE.exec(s))) {
    if (m.index > last) segs.push({ t: s.slice(last, m.index), n: 0 })
    const len = m[0].length
    segs.push({ t: m[0], n: len <= 12 ? 1 : (len <= 24 ? 2 : 0) })
    last = m.index + len
  }
  if (last < s.length || !segs.length) segs.push({ t: s.slice(last), n: 0 })
  return segs
}

// 英文小标（标签下方的 REGISTRATION MARK 一类）才用小一号字：
// 必须全是英文、且不带数字；金额 / 编号 / 下划线行不算英文小标。
function isEnglishSubline(text) {
  const s = String(text || '')
  return /[A-Za-z]/.test(s) && !/[0-9]/.test(s) && !CJK_RE.test(s)
}

function line(text, cls) {
  const s = String(text == null ? '' : text)
  return { en: isEnglishSubline(s), cls: cls || '', segs: segments(s) }
}

// 一格按原来的换行分行
function cell(text, cls) {
  const lines = String(text == null ? '' : text).split('\n').map(l => line(l))
  return { lines, cls: cls || '' }
}

function cellFromLines(lines, cls) {
  return { lines: lines.length ? lines : [line('')], cls: cls || '' }
}

// 带金额的值：数字在上（加粗），大写在下（小字）。
// 原表常见「港币（大写）X元整（HK$X / ¥X）」，手机上一行放不下，折成两行看。
function splitAmount(text) {
  const s = String(text == null ? '' : text)
  if (!/(大写|元整|币|费用|价款|售价)/.test(s)) return null
  const m = s.match(AMOUNT_TAIL_RE)
  if (!m) return null
  const words = m[1].trim()
  const nums = m[2].trim()
  if (!words || !nums || !MONEY_RE.test(nums)) return null
  return { words, nums }
}

function valueCell(text, cls) {
  const s = String(text == null ? '' : text)
  const amt = splitAmount(s)
  const base = (cls || '') + (filled(s) ? '' : ' b-blank')
  if (amt) {
    return cellFromLines([line(amt.nums, 'b-fee-amt'), line(amt.words, 'b-fee-words')], base + ' b-amt')
  }
  return cell(s, base)
}

function kvRow(label, value) {
  return [cell(label, 'b-label'), valueCell(value, 'b-val b-wide')]
}

// 费用表第三列的样子：金额数字（¥ / HK$ / 纯数字开头）
function feeCell(words, nums) {
  const lines = []
  if (filled(nums)) lines.push(line(nums, 'b-fee-amt'))
  if (filled(words)) lines.push(line(words, 'b-fee-words'))
  return cellFromLines(lines, 'b-val b-wide b-amt')
}

// 三列费用表：新版是「项目｜大写｜数字」，老版是「项目｜大写+数字｜付款日期」。
// 两种都按「项目 + 金额」渲染，日期另起一行。
function fee3Cell(first, second) {
  if (MONEY_RE.test(second) && !/付款日期|日期/.test(second)) return feeCell(first, second)
  const amt = splitAmount(first)
  const lines = []
  if (amt) {
    lines.push(line(amt.nums, 'b-fee-amt'))
    lines.push(line(amt.words, 'b-fee-words'))
  } else if (filled(first)) {
    lines.push(line(first, 'b-fee-words'))
  }
  if (filled(second)) lines.push(line(second, 'b-fee-extra'))
  return cellFromLines(lines, 'b-val b-wide b-amt')
}

// 四列费用表（老版）：项目｜大写｜数字｜付款日期，数字和大写都收进同一格
function fee4Cell(rest) {
  const idxNums = rest.findIndex(t => MONEY_RE.test(t) && !/付款日期|日期/.test(t))
  const idxWords = rest.findIndex((t, i) => i !== idxNums && /大写/.test(t))
  const lines = []
  if (idxNums >= 0) lines.push(line(rest[idxNums], 'b-fee-amt'))
  if (idxWords >= 0) lines.push(line(rest[idxWords], 'b-fee-words'))
  rest.forEach((t, i) => {
    if (i !== idxNums && i !== idxWords && filled(t)) lines.push(line(t, 'b-fee-extra'))
  })
  return cellFromLines(lines, 'b-val b-wide b-amt')
}

// 像「标签」的格：短，最多两行（中文 + 英文小标），不含长串数字
function labelLike(text) {
  const s = String(text || '')
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length
  return s.split('\n').length <= 2 && s.length <= 40 && cjk <= 14 && !/\d{7,}/.test(s)
}

// 双方信息表的组头：「甲方（委托方）｜陈楚红」→ 标签一行、名字一行
function partyHeadCell(label, value) {
  const lines = []
  if (filled(label)) lines.push(line(label, 'b-gh-k'))
  if (filled(value)) lines.push(line(value, 'b-gh-v'))
  return lines.length ? cellFromLines(lines, 'b-grouphead') : null
}

// 分期一行：「第一期  于签订合约后…」→ 期数一行、说明一行
function phaseCell(text) {
  const s = String(text == null ? '' : text)
  const m = s.match(PHASE_RE)
  const lines = []
  if (m && m[1]) {
    lines.push(line(m[1], 'b-phase'))
    String(m[2] || '').split('\n').forEach(t => { if (filled(t)) lines.push(line(t, 'b-phase-body')) })
  } else {
    s.split('\n').forEach(t => { if (filled(t)) lines.push(line(t, 'b-phase-body')) })
  }
  return cellFromLines(lines, 'b-val b-wide b-phase-cell')
}

// 单行多列里的费用汇总：标签 / 金额数字 / 金额大写 / 付款期数
function feeHeadModel(cells) {
  const label = cells[0] && !MONEY_RE.test(cells[0]) && !/大写/.test(cells[0]) ? cells[0] : ''
  const nums = cells.find((t, i) => i > 0 && MONEY_RE.test(t)) ||
    cells.find((t, i) => i > 0 && /元整/.test(t) && !/大写/.test(t)) || ''
  const words = cells.find((t, i) => i > 0 && /大写/.test(t)) || ''
  const phase = cells.find((t, i) => i > 0 && /分[一二三四五六七八九十百两]+期|分期|支付方式|付款方式|一次性/.test(t) &&
    !MONEY_RE.test(t) && !/大写/.test(t)) || ''
  const known = [label, nums, words, phase]
  const used = {}
  known.forEach(t => { if (t) used[t] = 1 })
  const lines = []
  if (filled(label)) lines.push(line(label, 'b-fh-label'))
  if (filled(nums)) lines.push(line(nums, /_{2,}/.test(nums) ? 'b-fh-words' : 'b-fh-num'))
  if (filled(words)) lines.push(line(words, 'b-fh-words'))
  if (filled(phase)) lines.push(line(phase, 'b-fh-phase'))
  // 其余没归类的格（未来模板多出来的说明）原样补在最后，不丢内容
  cells.forEach(t => { if (filled(t) && !used[t]) lines.push(line(t, 'b-fh-extra')) })
  return [cellFromLines(lines, 'b-val b-wide b-feehead-cell')]
}

function tableModel(b) {
  const rows = (b.rows || []).map(r => (r || []).map(c => (c == null ? '' : String(c))))
  if (!rows.length) return null
  const cols = Math.max.apply(null, rows.map(r => r.length))
  const at = (r, i) => (r[i] == null ? '' : r[i])

  let kind = 'cols'
  const partyish = PARTY_RE.test(rows[0].join(' '))
  if (cols === 4 && rows.length >= 2 && partyish) kind = 'pairs'
  else if (cols === 1) kind = 'one'
  else if (cols === 2) {
    if (rows.every(r => !filled(at(r, 0))) && rows.some(r => filled(at(r, 1)))) kind = 'list'
    else if (rows.every(r => labelLike(at(r, 0)))) kind = 'kv'
    else kind = 'two'
  } else if ((cols === 3 || cols === 4) && rows.length >= 2 &&
    rows.every(r => labelLike(at(r, 0))) &&
    rows.some(r => {
      for (let i = 1; i < cols; i++) if (AMOUNTISH_RE.test(at(r, i))) return true
      return false
    })) {
    kind = 'fees'
  } else if (rows.length === 1 && cols >= 3) {
    const cells = rows[0]
    const hasAmount = cells.some(t => MONEY_RE.test(t)) ||
      (cells.some(t => /元整/.test(t)) && cells.some(t => /大写/.test(t)))
    kind = hasAmount ? 'feehead' : 'stack'
  }

  let groups
  if (kind === 'pairs') {
    const group = (labelCol, valueCol) => {
      const out = []
      const head = partyHeadCell(at(rows[0], labelCol), at(rows[0], valueCol))
      if (head) out.push([head])
      for (let i = 1; i < rows.length; i++) {
        const label = at(rows[i], labelCol)
        const value = at(rows[i], valueCol)
        if (!filled(label) && !filled(value)) continue
        if (!filled(label)) out.push([valueCell(value, 'b-val b-wide')])
        else out.push([cell(label, 'b-label'), valueCell(value, 'b-val b-wide')])
      }
      return out
    }
    groups = [group(0, 1)]
    const right = group(2, 3)
    if (right.length) groups.push(right)
  } else if (kind === 'kv') {
    groups = [rows.map(r => kvRow(at(r, 0), at(r, 1)))]
  } else if (kind === 'list') {
    groups = [rows.map(r => [phaseCell(at(r, 1))])]
  } else if (kind === 'one') {
    groups = [rows.map(r => [valueCell(at(r, 0), 'b-val b-wide')])]
  } else if (kind === 'two') {
    groups = []
    rows.forEach(r => {
      const parts = [at(r, 0), at(r, 1)].filter(filled)
      parts.forEach(t => groups.push([[cell(t, 'b-val b-wide')]]))
    })
  } else if (kind === 'fees') {
    groups = [rows.map(r => {
      const label = cell(at(r, 0), 'b-label')
      const value = cols === 3 ? fee3Cell(at(r, 1), at(r, 2)) : fee4Cell([at(r, 1), at(r, 2), at(r, 3)])
      return [label, value]
    })]
  } else if (kind === 'feehead') {
    groups = [[feeHeadModel(rows[0])]]
  } else if (kind === 'stack') {
    groups = [rows[0].filter(filled).map(t => [cell(t, 'b-val b-wide')])]
  } else {
    // 没见过的形态：逐格竖排，宁可长也不横向挤
    groups = rows.map(r => r.filter(filled).map(t => [cell(t, 'b-val b-wide')])).filter(g => g.length)
  }
  return { kind, groups }
}

module.exports = { tableModel }
