// components/phone-sheet/phone-sheet.js — 签署前手机号验证（个人资料页也复用这个弹层）
// 交互约束：微信不允许用代码直接唤起手机号授权，必须由用户点击
// <button open-type="getPhoneNumber">。所以这里用弹层承接"触摸签名区"的动作。
// 两种方式（接口文档：二选一）：
//   A 微信手机号快捷验证——首选；
//   B 手动输入——微信侧拿不到凭证且并非用户拒绝时（未认证主体等）自动退化，
//     开发版另常驻「手动输入」入口方便联调。
const privacy = require('../../utils/privacy')
const phone = require('../../utils/phone')
const api = require('../../utils/api')

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    show: { type: Boolean, value: false },
    reason: { type: String, value: '簽署前需要驗證手機號碼，用於聯繫及留存簽署記錄' }
  },
  data: {
    busy: false,
    needsPrivacy: false,
    manual: false, // 手动输入模式
    manualAllowed: false, // 是否展示「手动输入」入口
    manualHint: '',
    phone: ''
  },
  observers: {
    show(v) {
      if (!v) return
      // 上次确认过微信验证不可用：直接进手动输入
      const manual = phone.unavailable()
      this.setData({
        busy: false,
        needsPrivacy: false,
        manual,
        manualAllowed: phone.manualAllowed(),
        manualHint: manual ? 'WeChat 手機號碼驗證暫不可用，請手動輸入手機號碼' : '',
        phone: ''
      })
      privacy.needAuthorize().then(n => this.setData({ needsPrivacy: n }))
    }
  },
  methods: {
    async onAgree() {
      const ok = await privacy.ensure()
      if (ok) this.setData({ needsPrivacy: false })
    },
    openPrivacy() { privacy.openContract() },

    // 未同意隐私协议时先走协议授权，再让用户点手机号按钮
    onPhoneTap() {
      if (this.data.needsPrivacy) this.onAgree()
    },

    async onGetPhone(e) {
      if (this.data.busy) return
      const r = phone.readEvent(e)
      if (r.kind === 'deny') return wx.showToast({ title: '已取消手機號碼授權', icon: 'none' })
      if (r.kind === 'privacy') return this.setData({ needsPrivacy: true })
      if (r.kind === 'unavailable') {
        // 微信侧没有返回手机号凭证：退化为手动输入
        phone.markUnavailable()
        this.setData({
          manual: true,
          manualAllowed: true,
          manualHint: 'WeChat 手機號碼驗證暫不可用，請手動輸入手機號碼'
        })
        return
      }
      this.setData({ busy: true })
      this.finish(await api.bindPhone({ code: r.code }))
    },

    onManual() { this.setData({ manual: true, manualHint: '' }) },
    onBackToWx() { this.setData({ manual: false, phone: '' }) },
    onPhoneInput(e) { this.setData({ phone: e.detail.value }) },

    async onManualSubmit() {
      if (this.data.busy) return
      const p = this.data.phone.trim()
      if (!phone.validPhone(p)) return wx.showToast({ title: '手機號碼格式不正確', icon: 'none' })
      this.setData({ busy: true })
      this.finish(await api.bindPhone({ phone: p }))
    },

    // 绑定结果统一处理：成功通知页面并关闭，失败留在弹层（可重试或换一种方式）
    finish(res) {
      this.setData({ busy: false })
      if (!res || res.code !== 0) {
        wx.showToast({ title: (res && res.msg) || '手機號碼驗證失敗', icon: 'none' })
        return
      }
      this.triggerEvent('success', { phoneMasked: res.data.phoneMasked })
      this.triggerEvent('close')
    },

    onClose() {
      if (!this.data.busy) this.triggerEvent('close')
    },
    noop() {}
  }
})
