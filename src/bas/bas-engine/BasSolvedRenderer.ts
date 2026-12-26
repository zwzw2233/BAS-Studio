import './bas-danmaku.css'
import basUtils from './utils'
import { evaluateBasAtTime, type EvaluatedBasElement, type EvaluatedBasFrame } from './evaluator'
import type { IButtonTarget, IDm } from './parser'

export interface ISolvedStageOptions {
  container: HTMLElement
  onTargetClick?: (target: IButtonTarget, defName: string) => void
  onElementSelect?: (defName: string, ev: MouseEvent) => void
  visibilityFilter?: (defName: string, dmid: string) => boolean
}

function buildInnerStyle(el: EvaluatedBasElement): string {
  let styleIn = ''
  let transform = ''

  if (el.strokeWidth && el.strokeColor) {
    styleIn += `-webkit-text-stroke:${el.strokeWidth}px ${basUtils.colorFromInt(el.strokeColor)};`
  }
  if (el.fontFamily && (el.type === 'DefText' || el.type === 'DefButton')) {
    styleIn += `font-family:"${el.fontFamily.split(',').join('","')}",sans-serif;`
  }
  if (el.type === 'DefText') {
    styleIn += `text-shadow:${
      el.textShadow
        ? 'rgb(0, 0, 0) 1px 0px 1px, rgb(0, 0, 0) 0px 1px 1px, rgb(0, 0, 0) 0px -1px 1px, rgb(0, 0, 0) -1px 0px 1px'
        : 'none'
    };`
    styleIn += `font-weight:${el.bold ? 'bold' : 'normal'};`
  }

  if (el.type === 'DefText' || el.type === 'DefButton') {
    if (el.fontSize >= 12) {
      styleIn += `font-size:${el.fontSize}px;`
    } else {
      styleIn += 'font-size:12px;'
      transform += `scale(${el.fontSize / 12}) `
    }
  }

  if (!el.transientSmallFontSize && el.anchorX !== undefined && el.anchorY !== undefined) {
    transform += `translate(${-el.anchorX * 100}%,${-el.anchorY * 100}%)`
  }
  if (transform) {
    styleIn += `transform:${transform};`
  }
  return styleIn
}

function buildOuterTransform(el: EvaluatedBasElement): string {
  if (el.type === 'DefButton') {
    return `translate(${el.xPx}px, ${el.yPx}px) scale(${el.scale})`
  }
  let rot = ''
  if (el.rotateX || el.rotateY || el.rotateZ) {
    rot = ` rotateX(${el.rotateX}deg) rotateY(${el.rotateY}deg) rotateZ(${el.rotateZ}deg)`
  }
  if (el.type === 'DefPath') {
    return `translate(${el.xPx}px, ${el.yPx}px)${rot}`
  }
  return `translate(${el.xPx}px, ${el.yPx}px)${rot} scale(${el.scale})`
}

/**
 * Deterministic exact-time BAS stage renderer.
 * Renders the exact same `.bas-danmaku` DOM/CSS/SVG structure as `bilibiliplayer/bas-danmaku`,
 * but solves every element's state mathematically at `timeSec` so seeking, scrubbing,
 * stepping, pausing, and variable playback speeds ALWAYS display the exact frame.
 */
export class BasSolvedStageRenderer {
  private container: HTMLElement
  private wrap: HTMLDivElement
  private onTargetClick?: (target: IButtonTarget, defName: string) => void
  private onElementSelect?: (defName: string, ev: MouseEvent) => void
  private visibilityFilter?: (defName: string, dmid: string) => boolean
  private lastFrames: EvaluatedBasFrame[] = []

  constructor(options: ISolvedStageOptions) {
    this.container = options.container
    this.onTargetClick = options.onTargetClick
    this.onElementSelect = options.onElementSelect
    this.visibilityFilter = options.visibilityFilter

    this.wrap = document.createElement('div')
    this.wrap.className = 'bas-danmaku'
    this.container.appendChild(this.wrap)
  }

  setVisibilityFilter(fn?: (defName: string, dmid: string) => boolean) {
    this.visibilityFilter = fn
  }

  getLastEvaluatedFrames(): EvaluatedBasFrame[] {
    return this.lastFrames
  }

  renderFrame(dms: IDm[], timeSec: number, stageW: number, stageH: number): EvaluatedBasFrame[] {
    const frames: EvaluatedBasFrame[] = []
    const frag = document.createDocumentFragment()

    for (const dm of dms) {
      const frame = evaluateBasAtTime(dm, timeSec, stageW, stageH)
      frames.push(frame)
      const aliveElements = frame.elements.filter((el) => el.alive)
      if (aliveElements.length === 0) continue

      const itemWrap = document.createElement('div')
      itemWrap.className = 'bas-danmaku-item-wrap'
      itemWrap.dataset.dmid = frame.dmid
      itemWrap.dataset.basDmid = frame.dmid
      itemWrap.style.perspective = `${frame.perspectivePx}px`
      itemWrap.style.webkitPerspective = `${frame.perspectivePx}px`

      const childrenByParent = new Map<string, EvaluatedBasElement[]>()
      const roots: EvaluatedBasElement[] = []

      for (const el of aliveElements) {
        if (el.parentName && frame.byName.has(el.parentName)) {
          const list = childrenByParent.get(el.parentName) || []
          list.push(el)
          childrenByParent.set(el.parentName, list)
        } else {
          roots.push(el)
        }
      }

      const buildNode = (el: EvaluatedBasElement): HTMLDivElement => {
        const outer = document.createElement('div')
        const typeSlug =
          el.type === 'DefButton' ? 'button' : el.type === 'DefPath' ? 'path' : 'text'
        outer.className = `bas-danmaku-item bas-danmaku-item-${typeSlug} bas-danmaku-item--${el.name}`
        outer.dataset.basDef = el.name
        outer.style.opacity = String(el.alpha)
        outer.style.zIndex = String(el.zIndex)
        outer.style.transform = buildOuterTransform(el)

        if (this.visibilityFilter && this.visibilityFilter(el.name, frame.dmid)) {
          outer.style.visibility = 'hidden'
        }

        if (el.type === 'DefText') {
          outer.style.color = basUtils.colorFromInt(el.color)
        } else if (el.type === 'DefButton') {
          outer.style.color = basUtils.rgbaFormat(el.textColor, el.textAlpha)
          outer.style.backgroundColor = basUtils.rgbaFormat(el.fillColor, el.fillAlpha)
        }

        const inner = document.createElement('div')
        inner.className = 'bas-danmaku-item-inner'
        inner.setAttribute('style', buildInnerStyle(el))

        if (el.type === 'DefText') {
          inner.innerHTML = el.content
        } else if (el.type === 'DefButton') {
          inner.innerHTML = el.text
          if (el.target) {
            outer.addEventListener('click', (ev) => {
              ev.stopPropagation()
              this.onTargetClick?.(el.target!, el.name)
            })
          }
        } else if (el.type === 'DefPath') {
          const svgNS = 'http://www.w3.org/2000/svg'
          const svg = document.createElementNS(svgNS, 'svg')
          svg.setAttribute('version', '1.1')
          svg.setAttribute('baseProfile', 'full')

          if (el.viewBox) {
            svg.setAttribute('viewBox', el.viewBox)
            if (el.width || el.height) {
              if (el.width) svg.setAttribute('width', String(el.width * (el.initialScale || 1)))
              if (el.height) svg.setAttribute('height', String(el.height * (el.initialScale || 1)))
            } else {
              const vbW = parseInt(el.viewBox.split(' ')[2], 10)
              if (Number.isFinite(vbW)) {
                svg.setAttribute('width', String(vbW * (el.initialScale || 1)))
              }
            }
          } else if (el.initialScale) {
            svg.style.transform = `scale(${el.initialScale})`
            svg.style.transformOrigin = '0 0'
            svg.style.overflow = 'visible'
          }

          const path = document.createElementNS(svgNS, 'path')
          path.setAttribute('d', el.d || '')
          path.setAttribute('fill', basUtils.rgbaFormat(el.fillColor, el.fillAlpha))
          path.setAttribute('stroke', basUtils.rgbaFormat(el.borderColor, el.borderAlpha))
          path.setAttribute('stroke-width', String(el.borderWidth))
          if (el.strokeDasharray !== undefined && el.strokeDasharray !== '') {
            path.setAttribute('stroke-dasharray', String(el.strokeDasharray))
          }
          if (el.strokeDashoffset !== undefined && el.strokeDashoffset !== '') {
            path.setAttribute('stroke-dashoffset', String(el.strokeDashoffset))
          }
          svg.appendChild(path)
          inner.appendChild(svg)
        }

        if (this.onElementSelect) {
          outer.addEventListener('mousedown', (ev) => {
            if (ev.button === 0) this.onElementSelect?.(el.name, ev)
          })
        }

        // Append children unless transient content overwrote innerHTML
        if (!el.transientOverwroteContent) {
          const kids = childrenByParent.get(el.name)
          if (kids?.length) {
            for (const kid of kids) {
              inner.appendChild(buildNode(kid))
            }
          }
        }

        outer.appendChild(inner)
        return outer
      }

      for (const root of roots) {
        itemWrap.appendChild(buildNode(root))
      }

      frag.appendChild(itemWrap)
    }

    this.wrap.innerHTML = ''
    this.wrap.appendChild(frag)
    this.lastFrames = frames
    return frames
  }

  clear() {
    this.wrap.innerHTML = ''
    this.lastFrames = []
  }

  destroy() {
    this.wrap.remove()
  }
}

export default BasSolvedStageRenderer
