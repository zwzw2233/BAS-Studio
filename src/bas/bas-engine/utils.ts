export function htmlEncode(str: string, hasSpace?: boolean, hasSpecial?: boolean): string {
  let result = String(str ?? '')
  if (!hasSpecial) {
    result = result
      .replace(/&/g, '')
      .replace(/</g, '')
      .replace(/>/g, '')
      .replace(/"/g, '')
      .replace(/'/g, '')
      .replace(/\//g, '')
      .replace(/:/g, '')
      .replace(/;/g, '')
  }
  return result
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2f;')
    .replace(/ /g, hasSpace ? ' ' : '&nbsp;')
    .replace(/\n/g, '<br>')
}

export function extend<T extends Record<string, any>>(child: T, parent: Record<string, any>): T {
  const cp: Record<string, any> = {}
  if (child) {
    for (const k in child) {
      if (Object.prototype.hasOwnProperty.call(child, k)) {
        cp[k] = child[k]
      }
    }
  }
  if (parent) {
    for (const k in parent) {
      if (Object.prototype.hasOwnProperty.call(parent, k)) {
        cp[k] = parent[k]
      }
    }
  }
  return cp as T
}

export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as unknown as T
  }
  const out: Record<string, any> = {}
  for (const key of Object.keys(value as Record<string, any>)) {
    out[key] = deepClone((value as Record<string, any>)[key])
  }
  return out as T
}

export function string2DOM(str: string): HTMLDivElement {
  const host = document.createElement('div')
  host.innerHTML = str.trim()
  return host.firstElementChild as HTMLDivElement
}

export function colorFromInt(value: number): string {
  const safe = Number.isFinite(value) ? (Math.floor(value) >>> 0) & 0xffffff : 0xffffff
  return '#' + ('000000' + safe.toString(16)).slice(-6)
}

export function rgbaFormat(color: number, opacity: number): string {
  const safeColor = Number.isFinite(color) ? (Math.floor(color) >>> 0) & 0xffffff : 0
  const rgb = ('000000' + safeColor.toString(16)).slice(-6)
  const alpha = Number.isFinite(opacity) ? opacity : 1
  return `rgba(${parseInt(rgb.slice(0, 2), 16)},${parseInt(rgb.slice(2, 4), 16)},${parseInt(
    rgb.slice(4, 6),
    16
  )},${alpha})`
}

function detectBrowserVersion() {
  if (typeof navigator === 'undefined') {
    return { browser: 'chrome', version: 120, edge: false, safari: false, trident: false }
  }
  const ua = navigator.userAgent.toLowerCase()
  const edge = /\bedge\//.test(ua)
  const chromeMatch = ua.match(/chrome\/(\d+)/)
  if (chromeMatch) {
    return {
      browser: 'chrome',
      version: parseInt(chromeMatch[1], 10),
      edge,
      safari: false,
      trident: false,
    }
  }
  return {
    browser: 'other',
    version: 0,
    edge,
    safari: /safari/.test(ua) && !/chrome/.test(ua),
    trident: /trident/.test(ua),
  }
}

export const basUtils = {
  extend,
  deepClone,
  string2DOM,
  colorFromInt,
  rgbaFormat,
  htmlEncode,
  browser: {
    version: detectBrowserVersion(),
  },
}

export default basUtils
