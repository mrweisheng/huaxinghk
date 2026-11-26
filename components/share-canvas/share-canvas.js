// components/share-canvas/share-canvas.js — 转发卡片图：离屏画布，画好后导出成临时图片路径
// 页面用法：<share-canvas id="shareCanvas" />，取图：this.selectComponent('#shareCanvas').draw(model)
// model 由 card.js 的 cardModel() 组好。
// onShareAppMessage 要同步返回 imageUrl，所以页面一般在数据到位后先 draw() 一次把路径存起来，
// 转发时直接用；没画好就用通用封面（assets/share-cover.jpg）。
const card = require('./card')

Component({
  lifetimes: {
    detached() {
      this._canvas = null
      this._ctx = null
      this._nodeP = null
    }
  },
  methods: {
    // 取画布节点：页面首帧渲染完才有，取不到隔一会儿再试
    node() {
      if (this._canvas) return Promise.resolve(this._canvas)
      if (this._nodeP) return this._nodeP
      this._nodeP = new Promise((resolve, reject) => {
        let tries = 0
        const pick = () => {
          wx.createSelectorQuery().in(this).select('#card').fields({ node: true, size: true }).exec(res => {
            const c = res && res[0] && res[0].node
            if (c) {
              this._canvas = c
              this._ctx = c.getContext('2d')
              resolve(c)
            } else if (++tries < 10) {
              setTimeout(pick, 60)
            } else {
              this._nodeP = null
              reject(new Error('share canvas not ready'))
            }
          })
        }
        pick()
      })
      return this._nodeP
    },

    // 画一张卡片图，resolve 临时图片路径（失败 resolve 空串，页面据此退回通用封面）。
    // 同一张图（model.key 相同）直接复用；绘制排队进行，两次 draw 不会画到同一块画布上
    draw(model) {
      if (!model) return Promise.resolve('')
      if (this._done && this._done.key === model.key) return this._done.p
      const job = { key: model.key, p: null }
      job.p = (this._queue || Promise.resolve())
        .then(() => this.node())
        .then(() => {
          const canvas = this._canvas
          // 重设宽高会清空画布并重置绘图状态，正好当清屏用；重新取一次 context 更稳
          canvas.width = card.OUT_W
          canvas.height = card.OUT_H
          this._ctx = canvas.getContext('2d')
          const ctx = this._ctx
          const k = card.OUT_W / card.W
          ctx.setTransform(k, 0, 0, k, 0, 0)
          card.paint(ctx, model)
          // Canvas 2D 绘制是同步的，但个别机型导出前需要让渲染落一帧，否则偶发空白图
          return new Promise(resolve => setTimeout(resolve, 30)).then(() => this.export())
        })
        .catch(() => {
          if (this._done === job) this._done = null // 画失败的不缓存，下次还能重画
          return ''
        })
      this._queue = job.p
      this._done = job
      return job.p
    },

    // 只指定输出尺寸，区域取整张画布；500×400 JPEG 体积小，分享端更稳
    export() {
      return new Promise((resolve, reject) => {
        wx.canvasToTempFilePath({
          canvas: this._canvas,
          x: 0,
          y: 0,
          width: card.OUT_W,
          height: card.OUT_H,
          destWidth: card.OUT_W,
          destHeight: card.OUT_H,
          fileType: 'jpg',
          quality: 0.75,
          success: r => (r && r.tempFilePath ? resolve(r.tempFilePath) : reject(new Error('no temp file'))),
          fail: reject
        }, this)
      })
    }
  }
})
