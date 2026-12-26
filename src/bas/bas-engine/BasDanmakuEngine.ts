import './bas-danmaku.css'
import basUtils from './utils'
import BasRenderer from './renderer'
import { parseBas, type IButtonTarget, type IDm, type IPlayer } from './parser'
import prepareDanmaku from './preprocess'

export interface IBasEngineOptions {
  container: HTMLElement
  easing?: string
  visible?: boolean
  timeSyncFunc?: (() => number) | null
  blockJudge?: (dm: IDm) => boolean
  onTargetClick?: (target: IButtonTarget, defName: string) => void
}

export class BasDanmakuEngine {
  private options: IBasEngineOptions
  private paused = true
  private dmList: IDm[] = []
  private cdmList: IDm[] = []
  private cTime = 0
  private pTime = 0
  private time0 = 0
  private pauseTime = 0
  private startTime = Date.now()
  private playbackRate = 1
  private visibleStatus: boolean
  private wrap!: HTMLDivElement
  private player?: IPlayer
  private resolutionWidth = 0
  private resolutionHeight = 0
  private frameId?: number
  private destroyed = false
  private frameVersion = 0

  inited = false
  container: HTMLElement

  constructor(options: IBasEngineOptions, player?: IPlayer) {
    this.options = {
      easing: 'linear',
      visible: true,
      timeSyncFunc: null,
      ...options,
    }
    this.player = player
    this.container = this.options.container
    this.visibleStatus = this.options.visible ?? true
  }

  init() {
    if (this.destroyed || this.inited) return
    this.wrap = basUtils.string2DOM(
      `<div class="bas-danmaku ${this.paused ? 'bas-danmaku-pause' : ''}"></div>`
    )
    this.container.appendChild(this.wrap)
    this.inited = true
    if (this.resolutionWidth && this.resolutionHeight) {
      this.resize(this.resolutionWidth, this.resolutionHeight)
    }
  }

  setBlockJudge(fn?: (dm: IDm) => boolean) {
    this.options.blockJudge = fn
    this.refresh()
  }

  setDanmakus(dms: IDm[], currentTimeSec?: number) {
    if (this.destroyed) return
    if (!this.inited) this.init()
    const preparedList: IDm[] = []
    for (const raw of dms) {
      const dm = basUtils.deepClone(raw)
      if (!dm.defs || !dm.sets) {
        try {
          const parsed = parseBas(dm.text)
          dm.defs = parsed.defs
          dm.sets = parsed.sets
        } catch {
          continue
        }
      }
      if (!dm.def2set) {
        prepareDanmaku(dm, this.options.easing || 'linear')
      }
      preparedList.push(dm)
    }
    this.dmList = preparedList
    if (typeof currentTimeSec === 'number' && Number.isFinite(currentTimeSec)) {
      this.time0 = currentTimeSec * 1000
      this.pauseTime = currentTimeSec * 1000
      this.cTime = currentTimeSec * 1000
      this.pTime = currentTimeSec * 1000
      this.startTime = Date.now()
    }
    this.refresh()
  }

  setPlaybackRate(rate: number) {
    const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1
    if (!this.paused) {
      this.updateTime()
      this.time0 = this.cTime
      this.startTime = Date.now()
    }
    this.playbackRate = safeRate
    this.applyPlaybackRateToDom()
  }

  private applyPlaybackRateToDom() {
    if (!this.wrap || typeof this.wrap.getAnimations !== 'function') return
    for (const anim of this.wrap.getAnimations({ subtree: true })) {
      anim.playbackRate = this.playbackRate
    }
  }

  private render() {
    if (!this.paused && !this.destroyed && this.visibleStatus && this.frameId === undefined) {
      this.frameId = window.requestAnimationFrame(() => {
        this.frameId = undefined
        this.render()
      })
      this.renderDanmaku()
    }
  }

  private cancelRender() {
    if (this.frameId !== undefined) {
      window.cancelAnimationFrame(this.frameId)
      this.frameId = undefined
    }
  }

  private measureSize() {
    return {
      width: this.wrap?.offsetWidth || this.container.offsetWidth || 800,
      height: this.wrap?.offsetHeight || this.container.offsetHeight || 450,
    }
  }

  private renderDanmaku() {
    this.updateTime()
    this.refreshCdmList()
    this.drawDanmaku()
  }

  private updateTime() {
    this.pTime = this.cTime
    const now = Date.now()
    this.cTime = this.time0 + (now - this.startTime) * this.playbackRate

    if (typeof this.options.timeSyncFunc === 'function') {
      const vtime = this.options.timeSyncFunc()
      if (Math.abs(vtime - this.cTime) > 150 || Number.isNaN(this.cTime)) {
        this.cTime = vtime
        this.pTime = vtime
        this.time0 = vtime
        this.startTime = now
        this.refresh()
      }
    }
  }

  private refreshCdmList() {
    if (!this.visibleStatus) {
      this.clear()
      return
    }
    this.cdmList = []
    if (Math.abs(this.cTime - this.pTime) < 500) {
      for (let i = 0; i < this.dmList.length; i++) {
        const stime = this.dmList[i].stime
        if (stime >= this.pTime / 1000 && stime < this.cTime / 1000) {
          this.cdmList.push(this.dmList[i])
        }
      }
    }
  }

  private drawDanmaku(
    dm: IDm | IDm[] = this.cdmList,
    startTime = 0,
    size?: { width: number; height: number }
  ) {
    if (!this.visibleStatus || this.destroyed) return
    if (!this.inited) this.init()

    if (Array.isArray(dm)) {
      if (!dm.length) return
      const measured = size || this.measureSize()
      for (const dan of dm) {
        this.drawDanmaku(dan, 0, measured)
      }
      return
    }

    const extenddm = basUtils.deepClone(dm)
    const dan = new BasRenderer({
      container: this.wrap,
      dm: extenddm,
      startTime,
      size: size || this.measureSize(),
      player: this.player,
      onTargetClick: this.options.onTargetClick,
    })

    if (!dan.ele) return
    if (this.options.blockJudge && this.options.blockJudge(dan.dm)) {
      dan.ele.style.visibility = 'hidden'
    } else {
      dan.ele.style.visibility = ''
    }
    this.wrap.appendChild(dan.ele)
    if (this.playbackRate !== 1 && typeof dan.ele.getAnimations === 'function') {
      for (const anim of dan.ele.getAnimations({ subtree: true })) {
        anim.playbackRate = this.playbackRate
      }
    }
  }

  play() {
    if (this.destroyed) return
    if (!this.inited) this.init()
    if (!this.paused) {
      if (this.dmList.length) this.render()
      return
    }
    this.time0 = this.pauseTime
    this.startTime = Date.now()
    this.paused = false
    this.wrap?.classList.remove('bas-danmaku-pause')
    this.applyPlaybackRateToDom()
    if (this.dmList.length) {
      this.render()
    }
  }

  pause() {
    if (this.destroyed) return
    this.paused = true
    this.cancelRender()
    if (!this.inited) this.init()
    this.wrap.classList.add('bas-danmaku-pause')
    const now = Date.now()
    this.pauseTime = this.time0 + (now - this.startTime) * this.playbackRate
  }

  seek(timeSec: number, inPosition = true) {
    if (this.destroyed) return
    const safeSec = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0
    this.time0 = safeSec * 1000
    this.pauseTime = safeSec * 1000
    this.startTime = Date.now()
    if (!this.inited) this.init()
    this.pTime = safeSec * 1000
    this.cTime = safeSec * 1000
    this.clear()
    if (inPosition && this.dmList.length && this.visibleStatus && this.wrap) {
      this.refresh()
    }
  }

  async renderAt(timeSec: number): Promise<boolean> {
    if (this.destroyed) return false
    if (!Number.isFinite(timeSec) || timeSec < 0) {
      throw new RangeError('Invalid BAS frame time')
    }
    this.pause()
    const requestedVersion = ++this.frameVersion
    if (document.fonts) await document.fonts.ready
    if (this.destroyed || requestedVersion !== this.frameVersion) return false
    this.seek(timeSec)
    const version = this.frameVersion
    if (typeof this.wrap.getAnimations === 'function') {
      for (const animation of this.wrap.getAnimations({ subtree: true })) {
        animation.pause()
        animation.currentTime = 0
      }
    }
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
    return !this.destroyed && version === this.frameVersion
  }

  refresh() {
    if (this.destroyed) return
    this.clear()
    if (!this.visibleStatus || !this.inited) return
    const time = this.cTime / 1000
    let size: { width: number; height: number } | undefined
    for (let i = 0; i < this.dmList.length; i++) {
      const dm = this.dmList[i]
      const dur = dm.duration || 0
      // Inclusive start boundary (stime <= time) so paused preview at t=0 or exact start renders immediately
      if (dm.stime <= time + 1e-6 && dm.stime + dur > time) {
        size = size || this.measureSize()
        this.drawDanmaku(dm, Math.max(0, time - dm.stime), size)
      }
    }
  }

  visible(value: boolean) {
    if (this.destroyed || value === this.visibleStatus) return
    this.visibleStatus = value
    if (value) {
      this.refresh()
      if (!this.paused) this.render()
    } else {
      this.cancelRender()
      this.clear()
    }
  }

  clear() {
    this.frameVersion++
    if (!this.inited) return
    this.cdmList = []
    if (this.wrap) {
      this.wrap.innerHTML = ''
    }
  }

  resize(width = this.resolutionWidth, height = this.resolutionHeight) {
    if (this.destroyed) return
    this.resolutionWidth = width
    this.resolutionHeight = height
    if (this.inited && width > 0 && height > 0) {
      const containerWidth = this.container.offsetWidth || width
      const containerHeight = this.container.offsetHeight || height
      if (containerWidth / width > containerHeight / height) {
        this.wrap.style.width = (((containerHeight / height) * width) / containerWidth) * 100 + '%'
        this.wrap.style.height = '100%'
      } else {
        this.wrap.style.width = '100%'
        this.wrap.style.height = (((containerWidth / width) * height) / containerHeight) * 100 + '%'
      }
    }
    this.refresh()
  }

  getWrapElement(): HTMLDivElement | null {
    return this.wrap || null
  }

  isPaused(): boolean {
    return this.paused
  }

  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.paused = true
    this.cancelRender()
    this.clear()
    this.wrap?.remove()
  }
}

export default BasDanmakuEngine
