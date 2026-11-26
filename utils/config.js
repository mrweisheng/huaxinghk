// utils/config.js — 线上服务配置
// 服务地址与 key 来自 contract-agent 部署（docs/对外合同查询接口说明.md）。
// 注意：OPEN_API_KEY 是全局查询钥匙（可查 2026-11-22 之后生成的全部合同），
// 按当前阶段决策内置前端直连；后续若收敛权限，改为经自有服务端中转。
const BASE_URL = 'https://contract.eazycar.top'
const OPEN_API_KEY = 'dDpbeBfxAgxfMyeRrec0rKCksAqUTQiappFr8b8sv3c'

// 公司主体：与合同模板一致（contract-agent 的 server/engine/seal.py COMPANY_NAME）。
// 页面里凡是要写公司全名的地方都取这个值，不要各自写死。
const COMPANY_NAME = '華星資源開發有限公司'

module.exports = { BASE_URL, OPEN_API_KEY, COMPANY_NAME }