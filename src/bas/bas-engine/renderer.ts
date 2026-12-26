import basUtils from './utils'
import type { IButtonTarget, IDef, IDefAttrs, IDm, IPlayer, ISet } from './parser'
import { redundantLifetimes } from './lifetime'

export interface IRendererOptions {
  container: HTMLDivElement
  dm: IDm
  startTime: number
  animationEndCallback?: (dan: BasRenderer) => void
  player?: IPlayer
  size?: { width: number; height: number }
  onTargetClick?: (target: IButtonTarget, defName: string) => void
}

interface IStaticPathTemplate {
  key?: string
  opening?: string
  path?: string
}

export class BasRenderer {
  private defs: IDef[]
  private xProportion: number
  private yProportion: number
  private prefix = ['', '-webkit-']
  private measureCanvas: CanvasRenderingContext2D | null = null
  private player?: IPlayer
  private startTime: number
  private container: HTMLDivElement
  private animationEndCallback?: (dan: BasRenderer) => void
  private onTargetClick?: (target: IButtonTarget, defName: string) => void
  private defsByName = new Map<string, IDef>()
  private childrenByParent = new Map<string, IDef[]>()
  private omittedLifetimes: Set<string>
  private nativeEmptyKeyframes =
    basUtils.browser.version.browser === 'chrome' &&
    basUtils.browser.version.version >= 76 &&
    !basUtils.browser.version.edge

  dm: IDm
  endProgress: Record<string, number> = {}
  private endedAnimations: Record<string, Set<string>> = {}
  ele!: HTMLDivElement

  constructor(options: IRendererOptions) {
    const width = options.size ? options.size.width : options.container.offsetWidth
    const height = options.size ? options.size.height : options.container.offsetHeight
    this.xProportion = Math.max(1, width) / 100
    this.yProportion = Math.max(1, height) / 100
    this.container = options.container
    this.dm = options.dm
    this.percentObj2Num(this.dm)
    this.defs = this.dm.defs || []
    for (const def of this.defs) {
      if (!this.defsByName.has(def.name)) this.defsByName.set(def.name, def)
      const parent = def.attrs?.parent
      if (parent) {
        const children = this.childrenByParent.get(parent) || []
        children.push(def)
        this.childrenByParent.set(parent, children)
      }
    }
    this.omittedLifetimes = redundantLifetimes(this.dm, this.defsByName)
    this.startTime = options.startTime
    this.player = options.player
    this.animationEndCallback = options.animationEndCallback
    this.onTargetClick = options.onTargetClick

    this.init()
  }

  init() {
    const itemsTemp = this.itemsTemplate()
    if (itemsTemp) {
      const perspective = (this.xProportion * 100) / 2 / Math.tan((Math.PI / 180) * (55 / 2))
      this.ele = basUtils.string2DOM(
        `<div class="bas-danmaku-item-wrap" data-dmid="${this.dm.dmid ?? ''}" data-bas-dmid="${this.dm.dmid ?? ''}" style="perspective:${perspective}px;-webkit-perspective:${perspective}px;">${this.animationTemplate()}${itemsTemp}</div>`
      )

      for (let i = 0; i < this.defs.length; i++) {
        const name = this.defs[i].name
        const animations = this.dm.def2set?.[name] || []
        // Seek catch-up: when scrubbing to startTime > 0, count animations that already finished
        // so transient attributes (content/text/fontSize) reflect the current frame accurately.
        const ended = new Set<string>()
        let expired = false
        if (this.startTime > 0) {
          for (const anim of animations) {
            const endAt = (anim.delay || 0) + (anim.duration || 0)
            if (endAt <= this.startTime + 1e-6) {
              ended.add(anim.name)
              if (anim.name.endsWith('-duration')) {
                expired = true
              }
            }
          }
          if (ended.size >= animations.length && animations.length > 0) {
            expired = true
          }
        }
        this.endedAnimations[name] = ended
        this.endProgress[name] = ended.size

        if (expired) {
          const itemEl = this.ele.querySelector(`.bas-danmaku-item--${name}`)
          if (itemEl && itemEl.parentNode) {
            itemEl.parentNode.removeChild(itemEl)
          }
          continue
        }

        // Apply initial transient state up to current step
        for (let step = 0; step <= ended.size && step < animations.length; step++) {
          this.applyTransienceAtIndex(name, step)
        }
      }

      this.bindEvents(this.ele)
    }
  }

  animationCallback(e: AnimationEvent) {
    const parts = e.animationName.split('-')
    const name: string = parts[2]
    if (!name || !this.dm.def2set?.[name]) return
    const ended = this.endedAnimations[name] || (this.endedAnimations[name] = new Set<string>())
    if (ended.has(e.animationName)) return
    ended.add(e.animationName)
    this.endProgress[name] = ended.size

    this.transience(name)

    this.animationEndCallback?.(this)

    if (
      ended.size === this.dm.def2set[name].length ||
      parts[3] === 'duration'
    ) {
      const target = e.target as HTMLElement | null
      if (target?.parentNode) {
        target.parentNode.removeChild(target)
      }
      if (this.ele.getElementsByClassName('bas-danmaku-item').length === 0) {
        if (this.ele.parentNode === this.container) {
          this.container.removeChild(this.ele)
        }
      }
    }
  }

  private transience(defName: string) {
    const index = this.endProgress[defName]
    this.applyTransienceAtIndex(defName, index)
  }

  private applyTransienceAtIndex(defName: string, index: number) {
    const def2set = this.dm.def2set?.[defName]?.[index]
    if (!def2set?.valueEnd) return
    let inner: HTMLElement | null = null
    try {
      inner = this.ele.querySelector(
        `.bas-danmaku-item--${defName} .bas-danmaku-item-inner`
      ) as HTMLElement | null
    } catch {
      return
    }
    if (!inner) return

    if (def2set.valueEnd.content) {
      inner.innerHTML = def2set.valueEnd.content
    }
    if (def2set.valueEnd.text) {
      inner.innerHTML = def2set.valueEnd.text
    }
    if (def2set.valueEnd.fontSize) {
      const fontSize = def2set.valueEnd.fontSize
      if (fontSize >= 12) {
        inner.style.fontSize = `${fontSize}px`
      } else {
        inner.style.fontSize = '12px'
        inner.style.transform = `scale(${fontSize / 12})`
      }
    }
  }

  private percentObj2Num(dm: IDm) {
    const setNum = (attrs: any) => {
      if (!attrs) return
      for (const item in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, item)) {
          if (attrs[item] == null || typeof attrs[item] !== 'object') continue
          let obj: any
          if (attrs[item].numType) {
            obj = attrs[item]
          } else if (attrs[item].value && attrs[item].value.numType) {
            obj = attrs[item].value
          } else {
            continue
          }
          if (obj.numType === 'number') {
            switch (item) {
              case 'x':
                obj = obj.value / this.xProportion
                break
              case 'y':
                obj = obj.value / this.yProportion
                break
              default:
                obj = obj.value
                break
            }
          } else if (obj.numType === 'percent') {
            switch (item) {
              case 'fontSize':
                obj = obj.value * this.xProportion
                break
              case 'width':
                obj = obj.value * this.xProportion
                break
              case 'height':
                obj = obj.value * this.yProportion
                break
              default:
                obj = obj.value
                break
            }
          }
          if (attrs[item].numType) {
            attrs[item] = obj
          } else if (attrs[item].value && attrs[item].value.numType) {
            attrs[item].value = obj
          }
        }
      }
    }

    for (let i = 0; i < (dm.defs || []).length; i++) {
      setNum(dm.defs![i].attrs)
    }

    for (let i = 0; i < (dm.sets || []).length; i++) {
      const s = dm.sets![i] as ISet
      if (s.items) {
        for (let j = 0; j < s.items.length; j++) {
          setNum(s.items[j]?.attrs)
        }
      } else {
        setNum(s.attrs)
      }
    }

    for (const ds in dm.def2set) {
      if (Object.prototype.hasOwnProperty.call(dm.def2set, ds)) {
        for (let i = 0; i < dm.def2set[ds].length; i++) {
          setNum(dm.def2set[ds][i].valueEnd)
          setNum(dm.def2set[ds][i].valueStart)
        }
      }
    }
  }

  private itemsTemplate() {
    return this.itemsTemplateBatch(this.defs.filter((def) => !def.attrs?.parent))
  }

  private itemsTemplateBatch(
    defs: IDef[],
    xProportion = this.xProportion,
    yProportion = this.yProportion
  ) {
    let tmp = ''
    let group: { key: string; opening: string; paths: string[]; single: string } | undefined
    const flush = () => {
      if (group) {
        tmp +=
          group.paths.length > 1
            ? group.opening + group.paths.join('') + '</svg></div></div>'
            : group.single
        group = undefined
      }
    }

    for (const def of defs) {
      const path: IStaticPathTemplate = {}
      const single = this.itemsTemplateOne(def, xProportion, yProportion, path)
      if (path.key && group?.key === path.key) {
        group.paths.push(path.path!)
      } else {
        flush()
        if (path.key) {
          group = {
            key: path.key,
            opening: path.opening!,
            paths: [path.path!],
            single: single || '',
          }
        } else {
          tmp += single || ''
        }
      }
    }
    flush()
    return tmp
  }

  private itemsTemplateOne(
    def: IDef,
    xProportion = this.xProportion,
    yProportion = this.yProportion,
    path?: IStaticPathTemplate
  ) {
    const split = (animations: any[], type: string) => {
      let splited = ''
      for (let i = 0; i < animations.length; i++) {
        if (type === 'duration') {
          splited += animations[i][type] + 's'
        } else if (type === 'delay') {
          splited += animations[i][type] - this.startTime + 's'
        } else {
          splited += animations[i][type]
        }

        if (i !== animations.length - 1) {
          splited += ','
        }
      }
      return splited
    }

    const item = def.attrs!
    const animations = this.omittedLifetimes.has(def.name)
      ? []
      : this.dm.def2set?.[def.name] || []
    let styleOut = animations.length
      ? `${this.prefixCSS('animation-name', split(animations, 'name'))}${this.prefixCSS(
          'animation-duration',
          split(animations, 'duration')
        )}${this.prefixCSS('animation-timing-function', split(animations, 'easing'))}${this.prefixCSS(
          'animation-delay',
          split(animations, 'delay')
        )}`
      : ''
    for (const i in item) {
      if (Object.prototype.hasOwnProperty.call(item, i)) {
        styleOut += this.getStyleOut(i, (item as any)[i])
      }
    }
    let styleIn = ''

    switch (def.type) {
      case 'DefText': {
        let rotate = ''
        if (item.rotateX || item.rotateY || item.rotateZ) {
          rotate = ` rotateX(${item.rotateX}deg) rotateY(${item.rotateY}deg) rotateZ(${item.rotateZ}deg)`
        }
        styleOut += `transform:translate(${(item.x as number) * xProportion}px, ${
          (item.y as number) * yProportion
        }px)${rotate} scale(${item.scale});`
        styleIn = this.getStyleIn(item)

        let child = ''
        const children = this.childrenByParent.get(def.name) || []
        if (children.length) {
          this.defSize(def)
          child = this.itemsTemplateBatch(
            children,
            (def.attrs!.width as number) / 100,
            (def.attrs!.height as number) / 100
          )
        }

        return `<div class="bas-danmaku-item bas-danmaku-item-text bas-danmaku-item--${def.name}" data-bas-def="${def.name}" style="${styleOut}"><div class="bas-danmaku-item-inner" style="${styleIn}">${item.content}${child}</div></div>`
      }

      case 'DefButton': {
        styleOut += `transform:translate(${(item.x as number) * xProportion}px, ${
          (item.y as number) * yProportion
        }px) scale(${item.scale});color:${basUtils.rgbaFormat(
          item.textColor!,
          item.textAlpha as number
        )};background-color:${basUtils.rgbaFormat(item.fillColor!, item.fillAlpha as number)};`
        styleIn = this.getStyleIn(item)

        return `<div class="bas-danmaku-item bas-danmaku-item-button bas-danmaku-item--${def.name}" data-bas-def="${def.name}" style="${styleOut}"><div class="bas-danmaku-item-inner" style="${styleIn}">${item.text}</div></div>`
      }

      case 'DefPath': {
        styleOut += `transform:translate(${(item.x as number) * xProportion}px, ${
          (item.y as number) * yProportion
        }px)${this.setRotate(item)};`
        styleIn = this.getStyleIn(item)

        let pathChild = ''
        const pathChildren = this.childrenByParent.get(def.name) || []
        if (pathChildren.length) {
          this.defSize(def)
          pathChild = this.itemsTemplateBatch(
            pathChildren,
            (def.attrs!.width as number) / 100,
            (def.attrs!.height as number) / 100
          )
        }

        let svgAttributes = ''
        if (item.viewBox) {
          if (item.width || item.height) {
            svgAttributes = `viewBox="${item.viewBox}" ${
              item.width ? `width="${item.width * ((item.scale as number) || 1)}"` : ''
            } ${item.height ? `height="${item.height * ((item.scale as number) || 1)}"` : ''}`
          } else {
            svgAttributes = `viewBox="${item.viewBox}" width="${
              parseInt(item.viewBox.split(' ')[2], 10) * ((item.scale as number) || 1)
            }"`
          }
        } else if (item.scale) {
          svgAttributes = `style="transform:scale(${item.scale});transform-origin: 0 0;overflow:visible;"`
        }

        const dashAttrs =
          `${item.strokeDasharray !== undefined ? ` stroke-dasharray=${item.strokeDasharray}` : ''}` +
          `${item.strokeDashoffset !== undefined ? ` stroke-dashoffset=${item.strokeDashoffset}` : ''}`
        const pathAttributes = `fill="${basUtils.rgbaFormat(
          item.fillColor!,
          item.fillAlpha as number
        )}" stroke="${basUtils.rgbaFormat(
          item.borderColor!,
          item.borderAlpha as number
        )}"${dashAttrs} stroke-width="${item.borderWidth}" d="${item.d || ''}"`

        const opening = `<div class="bas-danmaku-item bas-danmaku-item-path bas-danmaku-item--${def.name}" data-bas-def="${def.name}" style="${styleOut}"><div class="bas-danmaku-item-inner" style="${styleIn}"><svg version="1.1" baseProfile="full" xmlns="http://www.w3.org/2000/svg" ${svgAttributes}>`
        const viewBox = item.viewBox?.split(' ').map(Number)
        if (
          path &&
          this.omittedLifetimes.has(def.name) &&
          !item.target &&
          !this.childrenByParent.has(def.name) &&
          (item.alpha === undefined || item.alpha === 1) &&
          !styleIn &&
          viewBox?.length === 4 &&
          viewBox.every(Number.isFinite) &&
          viewBox[2] > 0 &&
          viewBox[3] > 0 &&
          typeof item.d === 'string' &&
          /^[MmZzLlHhVvCcSsQqTtAa0-9eE+.,\s-]*$/.test(item.d)
        ) {
          path.key = JSON.stringify([styleOut, styleIn, svgAttributes])
          path.opening = opening
          path.path = `<path ${pathAttributes}></path>`
        }
        return `${opening}<path ${pathAttributes}></path></svg>${pathChild}</div></div>`
      }
    }
    return ''
  }

  private findParent(name: string) {
    return this.defsByName.get(name) || null
  }

  private setRotate(item: IDefAttrs) {
    let rotate = ''
    if (item.rotateX) rotate += ` rotateX(${item.rotateX}deg)`
    if (item.rotateY) rotate += ` rotateY(${item.rotateY}deg)`
    if (item.rotateZ) rotate += ` rotateZ(${item.rotateZ}deg)`
    return rotate
  }

  private defSize(def: IDef) {
    if (def && (!def.attrs?.width || !def.attrs?.height)) {
      const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')
      if (!this.measureCanvas && !isJsdom) {
        this.measureCanvas = document.createElement('canvas').getContext('2d')
      }
      if (this.measureCanvas) {
        this.measureCanvas.font = `${def.attrs?.bold ? 'bold ' : ''} ${def.attrs?.fontSize}px ${
          def.attrs?.fontFamily
        }`
        def.attrs!.width = this.measureCanvas.measureText(def.attrs?.content || '').width
      } else {
        def.attrs!.width = 100
      }
      def.attrs!.height = def.attrs?.fontSize as number
    }
  }

  private getStyleIn(item: IDefAttrs) {
    let styleIn = ''
    let transform = ''
    if (item.strokeWidth && item.strokeColor) {
      styleIn += `-webkit-text-stroke:${item.strokeWidth}px ${basUtils.colorFromInt(
        item.strokeColor
      )};`
    }
    if (Object.prototype.hasOwnProperty.call(item, 'fontFamily') && item.fontFamily !== undefined) {
      styleIn += `font-family:&quot;${item.fontFamily.split(',').join('&quot;,&quot;')}&quot;,sans-serif;`
    }
    if (Object.prototype.hasOwnProperty.call(item, 'textShadow')) {
      styleIn += `text-shadow:${
        item.textShadow
          ? 'rgb(0, 0, 0) 1px 0px 1px, rgb(0, 0, 0) 0px 1px 1px, rgb(0, 0, 0) 0px -1px 1px, rgb(0, 0, 0) -1px 0px 1px'
          : 'none'
      };`
    }
    if (Object.prototype.hasOwnProperty.call(item, 'bold')) {
      styleIn += `font-weight:${item.bold ? 'bold' : 'normal'};`
    }
    if (Object.prototype.hasOwnProperty.call(item, 'fontSize') && item.fontSize !== undefined) {
      if ((item.fontSize as number) >= 12) {
        styleIn += `font-size:${item.fontSize}px;`
      } else {
        styleIn += 'font-size:12px;'
        transform += `scale(${(item.fontSize as number) / 12}) `
      }
    }
    if (
      Object.prototype.hasOwnProperty.call(item, 'anchorX') &&
      Object.prototype.hasOwnProperty.call(item, 'anchorY') &&
      item.anchorX !== undefined &&
      item.anchorY !== undefined
    ) {
      transform += `translate(${-(item.anchorX as number) * 100}%,${-(item.anchorY as number) * 100}%)`
    }
    if (transform) {
      styleIn += `transform:${transform};`
    }
    return styleIn
  }

  private getStyleOut(name: string, value: string | number) {
    switch (name) {
      case 'alpha':
        return `opacity:${value};`
      case 'color':
        return `color:${basUtils.colorFromInt(value as number)};`
      case 'zIndex':
        return `z-index:${value};`
      default:
        return ''
    }
  }

  private animationTemplate() {
    let keyframes = ''
    for (let i = 0; i < this.defs.length; i++) {
      if (this.omittedLifetimes.has(this.defs[i].name)) continue
      const animations = this.dm.def2set?.[this.defs[i].name] || []

      for (let j = 0; j < animations.length; j++) {
        if (!this.defs[i].attrs?.parent) {
          keyframes += this.keyframesTemplate(
            this.defs[i],
            animations[j].name,
            animations[j].valueStart,
            animations[j].valueEnd
          )
        } else {
          const parent = this.findParent(this.defs[i].attrs!.parent!)
          if (parent) {
            this.defSize(parent)
            keyframes += this.keyframesTemplate(
              this.defs[i],
              animations[j].name,
              animations[j].valueStart,
              animations[j].valueEnd,
              (parent.attrs!.width as number) / 100,
              (parent.attrs!.height as number) / 100
            )
          }
        }
      }
    }
    return `<style>${keyframes}</style>`
  }

  private keyframesTemplate(
    def: IDef,
    name: string,
    valueStart: any,
    valueEnd: any,
    xProportion = this.xProportion,
    yProportion = this.yProportion
  ) {
    let styleStart = ''
    let styleEnd = ''

    if (
      (valueStart &&
        (valueStart.x !== undefined ||
          valueStart.y !== undefined ||
          valueStart.rotateX !== undefined ||
          valueStart.rotateY !== undefined ||
          valueStart.rotateZ !== undefined ||
          valueStart.scale !== undefined)) ||
      (valueEnd &&
        (valueEnd.x !== undefined ||
          valueEnd.y !== undefined ||
          valueEnd.rotateX !== undefined ||
          valueEnd.rotateY !== undefined ||
          valueEnd.rotateZ !== undefined ||
          valueEnd.scale !== undefined))
    ) {
      const fixEndUndefined = (prop: string) => {
        if (valueEnd && valueEnd[prop] !== undefined) return valueEnd[prop]
        if (valueStart && valueStart[prop] !== undefined) return valueStart[prop]
        if ((def.attrs as any)[prop] !== undefined) return (def.attrs as any)[prop]
        return 0
      }
      const endX = fixEndUndefined('x') * xProportion
      const endY = fixEndUndefined('y') * yProportion
      const endRotateX = fixEndUndefined('rotateX')
      const endRotateY = fixEndUndefined('rotateY')
      const endRotateZ = fixEndUndefined('rotateZ')
      const endScale = def.type === 'DefPath' ? 1 : fixEndUndefined('scale')

      const fixStartUndefined = (prop: string) => {
        if (valueStart && typeof valueStart[prop] !== 'undefined') return valueStart[prop]
        if (typeof (def.attrs as any)[prop] !== 'undefined') return (def.attrs as any)[prop]
        return 0
      }
      const startX = fixStartUndefined('x') * xProportion
      const startY = fixStartUndefined('y') * yProportion
      const startRotateX = fixStartUndefined('rotateX')
      const startRotateY = fixStartUndefined('rotateY')
      const startRotateZ = fixStartUndefined('rotateZ')
      const startScale = def.type === 'DefPath' ? 1 : fixStartUndefined('scale')

      switch (def.type) {
        case 'DefText':
        case 'DefPath':
          styleStart += `transform:translate(${startX}px, ${startY}px) rotateX(${startRotateX}deg) rotateY(${startRotateY}deg) rotateZ(${startRotateZ}deg) scale(${startScale});`
          styleEnd += `transform:translate(${endX}px, ${endY}px) rotateX(${endRotateX}deg) rotateY(${endRotateY}deg) rotateZ(${endRotateZ}deg) scale(${endScale});`
          break
        case 'DefButton':
          styleStart += `transform:translate(${startX}px, ${startY}px);`
          styleEnd += `transform:translate(${endX}px, ${endY}px);`
          break
      }
    }

    for (const i in valueStart) {
      if (Object.prototype.hasOwnProperty.call(valueStart, i)) {
        styleStart += this.getStyleOut(i, valueStart[i])
      }
    }
    for (const i in valueEnd) {
      if (Object.prototype.hasOwnProperty.call(valueEnd, i)) {
        styleEnd += this.getStyleOut(i, valueEnd[i])
      }
    }
    if (!styleEnd && (styleStart || !this.nativeEmptyKeyframes)) {
      styleEnd = 'line-height:1;'
    }
    if (styleStart) {
      return `
@-webkit-keyframes ${name} {
  0% { ${styleStart} }
  100% { ${styleEnd} }
}
@keyframes ${name} {
  0% { ${styleStart} }
  100% { ${styleEnd} }
}`
    } else {
      return `
@-webkit-keyframes ${name} {
  100% { ${styleEnd} }
}
@keyframes ${name} {
  100% { ${styleEnd} }
}`
    }
  }

  private prefixCSS(key: string, value: string) {
    let result = ''
    for (let i = 0; i < this.prefix.length; i++) {
      result += `${this.prefix[i]}${key}:${value};`
    }
    return result
  }

  private bindEvents(ele: HTMLDivElement) {
    ele.addEventListener('animationend', (e) => this.animationCallback(e as AnimationEvent))
    ele.addEventListener('webkitAnimationEnd', (e) => this.animationCallback(e as AnimationEvent))

    for (let i = 0; i < this.defs.length; i++) {
      const target = this.defs[i].attrs?.target
      if (target) {
        const el = ele.getElementsByClassName(`bas-danmaku-item--${this.defs[i].name}`)[0]
        if (!el) continue
        el.addEventListener('click', (ev) => {
          ev.stopPropagation()
          if (this.onTargetClick) {
            this.onTargetClick(target, this.defs[i].name)
            return
          }
          if (target.objType === 'seek' && this.player && typeof target.time === 'number') {
            this.player.seek(target.time / 1000)
          }
        })
      }
    }
  }

  destroy() {}
}

export default BasRenderer
