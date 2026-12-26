import basUtils from './utils'
import type { IButtonTarget, IDef, IDefAttrs, IDm, ISet } from './parser'

export interface EvaluatedBasElement {
  dmid: string
  name: string
  type: 'DefText' | 'DefButton' | 'DefPath' | string
  parentName: string | null
  alive: boolean
  // Computed live layout / style values at exact timestamp
  xPx: number
  yPx: number
  stageXPx: number // Approximate stage-space X (including parent offset) for anchor overlay
  stageYPx: number // Approximate stage-space Y (including parent offset) for anchor overlay
  rotateX: number
  rotateY: number
  rotateZ: number
  scale: number
  alpha: number
  color: number
  zIndex: number
  // Inner typography / content / button / path
  content: string
  text: string
  fontSize: number
  fontFamily: string
  bold: boolean
  textShadow: boolean
  strokeWidth: number
  strokeColor: number
  anchorX?: number
  anchorY?: number
  // Button
  textColor: number
  textAlpha: number
  fillColor: number
  fillAlpha: number
  target?: IButtonTarget
  // Path
  d: string
  viewBox?: string
  width?: number
  height?: number
  initialScale: number
  borderColor: number
  borderAlpha: number
  borderWidth: number
  strokeDasharray?: string | number
  strokeDashoffset?: string | number
  // Effective parent dimensions (if this element is a parent)
  measuredWidth: number
  measuredHeight: number
  // Flag when transient content overwrote innerHTML (wiping children per Bilibili behavior)
  transientOverwroteContent: boolean
  // Flag when dynamic fontSize < 12 replaced inner transform
  transientSmallFontSize: boolean
}

export interface EvaluatedBasFrame {
  dmid: string
  perspectivePx: number
  elements: EvaluatedBasElement[]
  byName: Map<string, EvaluatedBasElement>
}

// ===== Exact CSS Timing Function Evaluator =====

function solveCubicBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1

  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx

  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by

  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t
  const sampleDerivX = (t: number) => (3 * ax * t + 2 * bx) * t + cx

  // Newton-Raphson first
  let t = x
  for (let i = 0; i < 8; i++) {
    const err = sampleX(t) - x
    if (Math.abs(err) < 1e-6) return sampleY(t)
    const d = sampleDerivX(t)
    if (Math.abs(d) < 1e-6) break
    t -= err / d
  }

  // Bisection fallback for guaranteed convergence
  let lo = 0
  let hi = 1
  t = x
  for (let i = 0; i < 20; i++) {
    const val = sampleX(t)
    if (Math.abs(val - x) < 1e-6) break
    if (x > val) lo = t
    else hi = t
    t = 0.5 * (lo + hi)
  }
  return sampleY(t)
}

export function isValidCssEasing(easingRaw: string | undefined): boolean {
  if (!easingRaw) return true
  const s = easingRaw.trim()
  if (
    s === 'linear' ||
    s === 'ease' ||
    s === 'ease-in' ||
    s === 'ease-out' ||
    s === 'ease-in-out' ||
    s === 'step-start' ||
    s === 'step-end'
  ) {
    return true
  }
  if (s.includes('&nbsp;')) return false

  const bezierMatch = s.match(
    /^cubic-bezier\(\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*\)$/i
  )
  if (bezierMatch) {
    const x1 = parseFloat(bezierMatch[1])
    const x2 = parseFloat(bezierMatch[3])
    return Number.isFinite(x1) && Number.isFinite(x2) && x1 >= 0 && x1 <= 1 && x2 >= 0 && x2 <= 1
  }

  const stepsMatch = s.match(
    /^steps\(\s*(\d+)(?:\s*,\s*(start|end|jump-start|jump-end|jump-none|jump-both))?\s*\)$/i
  )
  if (stepsMatch) {
    return parseInt(stepsMatch[1], 10) >= 1
  }

  return false
}

export function evaluateCssEasing(easingRaw: string | undefined, u: number): number {
  const t = Math.max(0, Math.min(1, Number.isFinite(u) ? u : 0))
  if (!easingRaw || easingRaw === 'linear') return t
  if (easingRaw === 'ease') return solveCubicBezier(0.25, 0.1, 0.25, 1.0, t)
  if (easingRaw === 'ease-in') return solveCubicBezier(0.42, 0.0, 1.0, 1.0, t)
  if (easingRaw === 'ease-out') return solveCubicBezier(0.0, 0.0, 0.58, 1.0, t)
  if (easingRaw === 'ease-in-out') return solveCubicBezier(0.42, 0.0, 0.58, 1.0, t)
  if (easingRaw === 'step-start') return 1
  if (easingRaw === 'step-end') return t >= 1 ? 1 : 0

  // Note: If easing contains HTML-encoded &nbsp;, real CSS rejects it and falls back to ease.
  if (easingRaw.includes('&nbsp;')) {
    return solveCubicBezier(0.25, 0.1, 0.25, 1.0, t)
  }

  const bezierMatch = easingRaw.match(
    /^cubic-bezier\(\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*\)$/i
  )
  if (bezierMatch) {
    const x1 = parseFloat(bezierMatch[1])
    const y1 = parseFloat(bezierMatch[2])
    const x2 = parseFloat(bezierMatch[3])
    const y2 = parseFloat(bezierMatch[4])
    if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) {
      return solveCubicBezier(0.25, 0.1, 0.25, 1.0, t)
    }
    return solveCubicBezier(x1, y1, x2, y2, t)
  }

  const stepsMatch = easingRaw.match(
    /^steps\(\s*(\d+)(?:\s*,\s*(start|end|jump-start|jump-end|jump-none|jump-both))?\s*\)$/i
  )
  if (stepsMatch) {
    const n = parseInt(stepsMatch[1], 10)
    if (!(n >= 1)) return solveCubicBezier(0.25, 0.1, 0.25, 1.0, t)
    const pos = (stepsMatch[2] || 'end').toLowerCase()
    if (t >= 1) return 1
    if (pos === 'start' || pos === 'jump-start') {
      return Math.min(1, Math.floor(t * n + 1) / n)
    }
    if (pos === 'jump-none') {
      return n <= 1 ? 0 : Math.min(1, Math.floor(t * n) / (n - 1))
    }
    if (pos === 'jump-both') {
      return Math.min(1, (Math.floor(t * n) + 1) / (n + 1))
    }
    return Math.min(1, Math.floor(t * n) / n)
  }

  // Invalid CSS animation-timing-function falls back to initial value `ease`
  return solveCubicBezier(0.25, 0.1, 0.25, 1.0, t)
}

function lerp(a: number, b: number, p: number): number {
  return a + (b - a) * p
}

function lerpColorInt(c1: number, c2: number, p: number): number {
  const a = (Math.floor(c1) >>> 0) & 0xffffff
  const b = (Math.floor(c2) >>> 0) & 0xffffff
  const r1 = (a >> 16) & 0xff
  const g1 = (a >> 8) & 0xff
  const b1 = a & 0xff
  const r2 = (b >> 16) & 0xff
  const g2 = (b >> 8) & 0xff
  const b2 = b & 0xff
  const r = Math.max(0, Math.min(255, Math.round(lerp(r1, r2, p))))
  const g = Math.max(0, Math.min(255, Math.round(lerp(g1, g2, p))))
  const bl = Math.max(0, Math.min(255, Math.round(lerp(b1, b2, p))))
  return (r << 16) | (g << 8) | bl
}

let sharedMeasureCtx: CanvasRenderingContext2D | null = null

function measureTextWidth(content: string, fontSize: number, bold: boolean, fontFamily: string): number {
  const fallback = Math.max(1, content.length) * fontSize * 0.6
  if (typeof document === 'undefined') return fallback
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) {
    return fallback
  }
  if (!sharedMeasureCtx) {
    try {
      sharedMeasureCtx = document.createElement('canvas').getContext('2d')
    } catch {
      sharedMeasureCtx = null
    }
  }
  if (!sharedMeasureCtx) return fallback
  sharedMeasureCtx.font = `${bold ? 'bold ' : ''} ${fontSize}px ${fontFamily}`
  return sharedMeasureCtx.measureText(content || '').width
}

/**
 * Normalize percent/number objects identically to bilibiliplayer/bas-danmaku Renderer.percentObj2Num.
 */
function normalizeAttrsClone(dm: IDm, stageW: number, stageH: number): IDm {
  const copy = basUtils.deepClone(dm)
  const xProp = Math.max(1, stageW) / 100
  const yProp = Math.max(1, stageH) / 100

  const convert = (attrs: Record<string, any> | undefined) => {
    if (!attrs) return
    for (const key in attrs) {
      if (!Object.prototype.hasOwnProperty.call(attrs, key)) continue
      const val = attrs[key]
      if (val == null || typeof val !== 'object') continue
      let obj: any
      if (val.numType) obj = val
      else if (val.value && val.value.numType) obj = val.value
      else continue

      let converted: number
      if (obj.numType === 'number') {
        if (key === 'x') converted = obj.value / xProp
        else if (key === 'y') converted = obj.value / yProp
        else converted = obj.value
      } else if (obj.numType === 'percent') {
        if (key === 'fontSize' || key === 'width') converted = obj.value * xProp
        else if (key === 'height') converted = obj.value * yProp
        else converted = obj.value
      } else {
        converted = obj.value
      }

      if (val.numType) attrs[key] = converted
      else attrs[key].value = converted
    }
  }

  for (const def of copy.defs || []) convert(def.attrs as any)
  for (const s of copy.sets || []) {
    const setItem = s as ISet
    if (setItem.items) {
      for (const child of setItem.items) convert(child?.attrs)
    } else {
      convert(setItem.attrs)
    }
  }
  if (copy.def2set) {
    for (const name in copy.def2set) {
      if (!Object.prototype.hasOwnProperty.call(copy.def2set, name)) continue
      for (const anim of copy.def2set[name]) {
        convert(anim.valueStart)
        convert(anim.valueEnd)
      }
    }
  }
  return copy
}

function hasAnyTransformProp(obj: Record<string, any> | undefined | null): boolean {
  if (!obj) return false
  return (
    obj.x !== undefined ||
    obj.y !== undefined ||
    obj.rotateX !== undefined ||
    obj.rotateY !== undefined ||
    obj.rotateZ !== undefined ||
    obj.scale !== undefined
  )
}

function toFinite(val: any, fallback: number): number {
  const n = Number(val)
  return Number.isFinite(n) ? n : fallback
}

/**
 * Deterministic exact-time BAS state solver.
 * Given a compiled IDm and exact video time `timeSec`, directly solves the exact alive status,
 * transform, opacity, color, zIndex, parent-relative coordinates, and transient properties
 * for EVERY `def` without relying on CSS negative animation-delay timing quirks.
 */
export function evaluateBasAtTime(
  dm: IDm,
  timeSec: number,
  stageW: number,
  stageH: number
): EvaluatedBasFrame {
  const safeW = Math.max(1, stageW)
  const safeH = Math.max(1, stageH)
  const xProp = safeW / 100
  const yProp = safeH / 100
  const perspectivePx = safeW / 2 / Math.tan((Math.PI / 180) * (55 / 2))

  const localT = timeSec - (dm.stime || 0)
  const byName = new Map<string, EvaluatedBasElement>()
  const elements: EvaluatedBasElement[] = []

  const totalDur = dm.duration || 0
  if (localT < -1e-6 || (totalDur > 0 && localT >= totalDur - 1e-6) || !dm.defs?.length) {
    return { dmid: String(dm.dmid ?? ''), perspectivePx, elements, byName }
  }

  const normalized = normalizeAttrsClone(dm, safeW, safeH)
  const defs = normalized.defs || []
  const defsByName = new Map<string, IDef>()
  const parentNames = new Set<string>()
  for (const def of defs) {
    if (!defsByName.has(def.name)) defsByName.set(def.name, def)
    if (def.attrs?.parent) parentNames.add(def.attrs.parent)
  }

  const visiting = new Set<string>()

  const evaluateOne = (def: IDef): EvaluatedBasElement => {
    const cached = byName.get(def.name)
    if (cached) return cached

    const attrs = (def.attrs || {}) as IDefAttrs
    const parentName = attrs.parent || null
    let parentEval: EvaluatedBasElement | null = null

    if (parentName && defsByName.has(parentName) && !visiting.has(parentName)) {
      visiting.add(def.name)
      parentEval = evaluateOne(defsByName.get(parentName)!)
      visiting.delete(def.name)
    }

    const animations = normalized.def2set?.[def.name] || []

    // 1. Exact lifetime check
    let deathTime = 4
    const explicitDurAnim = animations.find(
      (a) => a.group === -1 && a.name.endsWith('-duration') && Number.isFinite(a.duration)
    )
    if (explicitDurAnim) {
      deathTime = explicitDurAnim.duration!
    } else if (animations.length > 0) {
      deathTime = 0
      for (const a of animations) {
        const end = (a.delay || 0) + (a.duration || 0)
        if (end > deathTime) deathTime = end
      }
    }

    const ownAlive = deathTime > 0 && localT >= -1e-6 && localT < deathTime - 1e-6
    const parentAlive = parentEval ? parentEval.alive && !parentEval.transientOverwroteContent : true
    const alive = ownAlive && parentAlive

    // 2. Effective coordinate proportions (stage vs parent)
    const effXProp = parentEval ? parentEval.measuredWidth / 100 : xProp
    const effYProp = parentEval ? parentEval.measuredHeight / 100 : yProp

    // Base state from def.attrs
    let xPx = toFinite(attrs.x, 0) * effXProp
    let yPx = toFinite(attrs.y, 0) * effYProp
    let rotateX = toFinite(attrs.rotateX, 0)
    let rotateY = toFinite(attrs.rotateY, 0)
    let rotateZ = toFinite(attrs.rotateZ, 0)
    const initialScale = attrs.scale !== undefined ? toFinite(attrs.scale, 1) : 1
    let scale = initialScale
    let alpha = attrs.alpha !== undefined ? toFinite(attrs.alpha, 1) : 1
    let color = attrs.color !== undefined ? toFinite(attrs.color, 0xffffff) : 0xffffff
    let zIndex = attrs.zIndex !== undefined ? toFinite(attrs.zIndex, 0) : 0

    let content = attrs.content !== undefined ? String(attrs.content) : ''
    let text = attrs.text !== undefined ? String(attrs.text) : ''
    let fontSize = attrs.fontSize !== undefined ? toFinite(attrs.fontSize, 25) : 25
    let transientOverwroteContent = false
    let transientSmallFontSize = false

    // 3. Apply animations in exact CSS cascade order
    // Per CSS spec, if ANY animation-timing-function entry on the element is invalid,
    // the entire declaration is discarded and all animations fall back to `ease`.
    const anyInvalidEasing = animations.some((a) => !isValidCssEasing(a.easing))
    for (let i = 0; i < animations.length; i++) {
      const anim = animations[i]
      if (anim.group === -1) continue // empty lifetime timer
      const delay = anim.delay || 0
      const duration = anim.duration || 0
      if (localT < delay - 1e-6) continue // forwards fill does not apply before delay!

      let p: number
      if (duration <= 0) {
        p = 1
      } else if (localT >= delay + duration - 1e-6) {
        p = 1
      } else {
        const u = Math.max(0, Math.min(1, (localT - delay) / duration))
        p = evaluateCssEasing(anyInvalidEasing ? 'ease' : anim.easing, u)
      }

      const vs = anim.valueStart
      const ve = anim.valueEnd

      // Transform channel (matches Renderer.keyframesTemplate exactly)
      if (hasAnyTransformProp(vs) || hasAnyTransformProp(ve)) {
        const fixStart = (prop: string) => {
          if (vs && vs[prop] !== undefined) return toFinite(vs[prop], prop === 'scale' ? 1 : 0)
          if ((attrs as any)[prop] !== undefined) return toFinite((attrs as any)[prop], prop === 'scale' ? 1 : 0)
          return prop === 'scale' ? 1 : 0
        }
        const fixEnd = (prop: string) => {
          if (ve && ve[prop] !== undefined) return toFinite(ve[prop], prop === 'scale' ? 1 : 0)
          if (vs && vs[prop] !== undefined) return toFinite(vs[prop], prop === 'scale' ? 1 : 0)
          if ((attrs as any)[prop] !== undefined) return toFinite((attrs as any)[prop], prop === 'scale' ? 1 : 0)
          return prop === 'scale' ? 1 : 0
        }

        const startX = fixStart('x') * effXProp
        const startY = fixStart('y') * effYProp
        const endX = fixEnd('x') * effXProp
        const endY = fixEnd('y') * effYProp

        xPx = lerp(startX, endX, p)
        yPx = lerp(startY, endY, p)

        if (def.type === 'DefText' || def.type === 'DefPath') {
          rotateX = lerp(fixStart('rotateX'), fixEnd('rotateX'), p)
          rotateY = lerp(fixStart('rotateY'), fixEnd('rotateY'), p)
          rotateZ = lerp(fixStart('rotateZ'), fixEnd('rotateZ'), p)
          scale = def.type === 'DefPath' ? 1 : lerp(fixStart('scale'), fixEnd('scale'), p)
        } else if (def.type === 'DefButton') {
          // Faithful to Bilibili DefButton keyframes: only translate(x, y), dropping scale
          scale = 1
        }
      }

      // Opacity (alpha)
      if ((vs && vs.alpha !== undefined) || (ve && ve.alpha !== undefined)) {
        const startA = vs && vs.alpha !== undefined ? toFinite(vs.alpha, alpha) : alpha
        const endA = ve && ve.alpha !== undefined ? toFinite(ve.alpha, alpha) : alpha
        alpha = lerp(startA, endA, p)
      }

      // Color
      if ((vs && vs.color !== undefined) || (ve && ve.color !== undefined)) {
        const startC = vs && vs.color !== undefined ? toFinite(vs.color, color) : color
        const endC = ve && ve.color !== undefined ? toFinite(ve.color, color) : color
        color = lerpColorInt(startC, endC, p)
      }

      // zIndex
      if ((vs && vs.zIndex !== undefined) || (ve && ve.zIndex !== undefined)) {
        const startZ = vs && vs.zIndex !== undefined ? toFinite(vs.zIndex, zIndex) : zIndex
        const endZ = ve && ve.zIndex !== undefined ? toFinite(ve.zIndex, zIndex) : zIndex
        zIndex = Math.round(lerp(startZ, endZ, p))
      }
    }

    // 4. Transient properties (content / text / fontSize)
    // In Bilibili Renderer, step 0 fires immediately at t=0, and each subsequent step fires
    // as prior animations finish (delay + duration <= localT).
    let completedCount = 0
    for (let i = 0; i < animations.length; i++) {
      const a = animations[i]
      if (a.group === -1) continue
      const endAt = (a.delay || 0) + (a.duration || 0)
      if (endAt <= localT + 1e-6) {
        completedCount++
      }
    }
    const maxTransientIdx = Math.min(animations.length - 1, completedCount)
    for (let stepIdx = 0; stepIdx <= maxTransientIdx; stepIdx++) {
      const a = animations[stepIdx]
      if (!a || a.group === -1 || !a.valueEnd) continue
      // Only apply if this animation's delay has been reached
      if (localT < (a.delay || 0) - 1e-6 && stepIdx > 0) continue
      if (a.valueEnd.content) {
        content = String(a.valueEnd.content)
        transientOverwroteContent = true
      }
      if (a.valueEnd.text) {
        text = String(a.valueEnd.text)
      }
      if (a.valueEnd.fontSize) {
        fontSize = toFinite(a.valueEnd.fontSize, fontSize)
        if (fontSize < 12) transientSmallFontSize = true
      }
    }

    const fontFamily =
      attrs.fontFamily !== undefined
        ? String(attrs.fontFamily)
        : def.type === 'DefText'
          ? 'SimHei'
          : ''
    const bold = attrs.bold !== undefined ? Boolean(attrs.bold) : true
    const textShadow = attrs.textShadow !== undefined ? Boolean(attrs.textShadow) : true

    // Parent measurement (matches Renderer.defSize; only needed if referenced as a parent)
    let measuredWidth = attrs.width !== undefined ? toFinite(attrs.width, 0) : 0
    let measuredHeight = attrs.height !== undefined ? toFinite(attrs.height, 0) : 0
    if ((!measuredWidth || !measuredHeight) && parentNames.has(def.name)) {
      if (def.type === 'DefText') {
        measuredWidth = measureTextWidth(String(attrs.content || ''), toFinite(attrs.fontSize, 25), bold, fontFamily)
        measuredHeight = toFinite(attrs.fontSize, 25)
      }
    }

    const stageXPx = parentEval ? parentEval.stageXPx + xPx : xPx
    const stageYPx = parentEval ? parentEval.stageYPx + yPx : yPx

    const result: EvaluatedBasElement = {
      dmid: String(dm.dmid ?? ''),
      name: def.name,
      type: def.type || 'DefText',
      parentName,
      alive,
      xPx,
      yPx,
      stageXPx,
      stageYPx,
      rotateX,
      rotateY,
      rotateZ,
      scale,
      alpha,
      color,
      zIndex,
      content,
      text,
      fontSize,
      fontFamily,
      bold,
      textShadow,
      strokeWidth: toFinite(attrs.strokeWidth, 0),
      strokeColor: toFinite(attrs.strokeColor, 0xffffff),
      anchorX: attrs.anchorX !== undefined ? toFinite(attrs.anchorX, 0) : undefined,
      anchorY: attrs.anchorY !== undefined ? toFinite(attrs.anchorY, 0) : undefined,
      textColor: toFinite(attrs.textColor, 0),
      textAlpha: toFinite(attrs.textAlpha, 1),
      fillColor: toFinite(attrs.fillColor, 0xffffff),
      fillAlpha: toFinite(attrs.fillAlpha, 1),
      target: attrs.target,
      d: attrs.d !== undefined ? String(attrs.d) : '',
      viewBox: attrs.viewBox !== undefined ? String(attrs.viewBox) : undefined,
      width: attrs.width !== undefined ? toFinite(attrs.width, 0) : undefined,
      height: attrs.height !== undefined ? toFinite(attrs.height, 0) : undefined,
      initialScale,
      borderColor: toFinite(attrs.borderColor, 0),
      borderAlpha: toFinite(attrs.borderAlpha, 1),
      borderWidth: toFinite(attrs.borderWidth, 0),
      strokeDasharray: attrs.strokeDasharray as any,
      strokeDashoffset: attrs.strokeDashoffset as any,
      measuredWidth,
      measuredHeight,
      transientOverwroteContent,
      transientSmallFontSize,
    }

    byName.set(def.name, result)
    elements.push(result)
    return result
  }

  for (const def of defs) {
    evaluateOne(def)
  }

  return {
    dmid: String(dm.dmid ?? ''),
    perspectivePx,
    elements,
    byName,
  }
}
