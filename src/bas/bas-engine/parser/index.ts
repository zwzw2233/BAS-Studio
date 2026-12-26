import basUtils from '../utils'
import BasParser from './bas-parser'

export interface IPercentNum {
  numType: 'number' | 'percent' | string
  value: number
}

export interface ICommon {
  x?: IPercentNum | number
  y?: IPercentNum | number
  zIndex?: IPercentNum | number
  scale?: IPercentNum | number
  duration?: number
}

export interface IText extends ICommon {
  content?: string
  alpha?: IPercentNum | number
  color?: number
  anchorX?: IPercentNum | number
  anchorY?: IPercentNum | number
  fontSize?: IPercentNum | number
  fontFamily?: string
  bold?: IPercentNum | number
  textShadow?: IPercentNum | number
  strokeWidth?: IPercentNum | number
  strokeColor?: number
  rotateX?: IPercentNum | number
  rotateY?: IPercentNum | number
  rotateZ?: IPercentNum | number
  parent?: string
}

export interface IButtonTarget {
  objType: 'seek' | 'av' | 'bangumi' | string
  time?: number
  page?: number
  av?: number
  bvid?: string | number
  seasonId?: number
  episodeId?: number
}

export interface IButton extends ICommon {
  text?: string
  fontSize?: IPercentNum | number
  textColor?: number
  textAlpha?: IPercentNum | number
  fillColor?: number
  fillAlpha?: IPercentNum | number
  target?: IButtonTarget
}

export interface IPath extends ICommon {
  d?: string
  viewBox?: string
  borderColor?: number
  borderAlpha?: IPercentNum | number
  borderWidth?: IPercentNum | number
  fillColor?: number
  fillAlpha?: IPercentNum | number
  strokeDasharray?: string | IPercentNum | number
  strokeDashoffset?: string | IPercentNum | number
}

export interface IDefAttrs extends IText, IButton, IPath {
  width?: any
  height?: any
}

export interface IDef {
  attrs?: IDefAttrs
  name: string
  type?: 'DefText' | 'DefButton' | 'DefPath' | string
  obj_type?: string
  _reg_order?: number
}

export interface ISet {
  attrs?: Record<string, any>
  defaultEasing?: string
  default_easing?: any
  duration?: any
  targetName?: string
  target_name?: string
  type: string
  items?: ISet[]
}

export interface ISetItems {
  items: ISet[]
  type: string
}

export interface ID2S {
  name: string
  valueStart?: any
  valueEnd: any
  easing?: string
  duration?: number
  delay?: number
  group?: number
  [key: string]: any
}

export interface IDef2set {
  [key: string]: ID2S[]
}

export interface IBasConflict {
  objectName: string
  attr: string
  keptGroup: number
  droppedGroup: number
  keptInterval: [number, number]
  droppedInterval: [number, number]
}

export interface IDm {
  defs?: IDef[]
  sets?: Array<ISet | ISetItems>
  class?: number
  color?: number
  date?: number
  dmid?: string
  mode?: number
  size?: number
  stime: number
  text: string
  easing?: string
  duration?: number
  def2set?: IDef2set
  test?: boolean
  setsIntervals?: Record<string, any[]>
}

export interface IParseResult {
  defs: IDef[]
  sets: Array<ISet | ISetItems>
  duration?: number
  def2set?: IDef2set
}

export interface IPlayer {
  pause(): any
  seek(time: number | string, type?: number, autoSeek?: any): any
  [key: string]: any
}

export function parseBas(basCode: string): IParseResult {
  const defaultCommon: ICommon = {
    x: { numType: 'number', value: 0 },
    y: { numType: 'number', value: 0 },
    zIndex: { numType: 'number', value: 0 },
    scale: { numType: 'number', value: 1 },
    duration: undefined,
  }

  const defaultText: IText = {
    content: '请输入内容',
    alpha: { numType: 'number', value: 1 },
    color: 16777215,
    anchorX: { numType: 'number', value: 0 },
    anchorY: { numType: 'number', value: 0 },
    fontSize: { numType: 'number', value: 25 },
    fontFamily: 'SimHei',
    bold: { numType: 'number', value: 1 },
    textShadow: { numType: 'number', value: 1 },
    strokeWidth: { numType: 'number', value: 0 },
    strokeColor: 16777215,
    rotateX: { numType: 'number', value: 0 },
    rotateY: { numType: 'number', value: 0 },
    rotateZ: { numType: 'number', value: 0 },
    parent: undefined,
  }

  const defaultButton: IButton = {
    text: '请输入内容',
    fontSize: { numType: 'number', value: 25 },
    textColor: 0,
    textAlpha: { numType: 'number', value: 1 },
    fillColor: 16777215,
    fillAlpha: { numType: 'number', value: 1 },
    target: undefined,
  }

  const defaultPath: IPath = {
    d: undefined,
    viewBox: undefined,
    borderColor: 0,
    borderAlpha: { numType: 'number', value: 1 },
    borderWidth: { numType: 'number', value: 0 },
    fillColor: 16777215,
    fillAlpha: { numType: 'number', value: 1 },
  }

  function parseAttrs(attrs: Record<string, any>) {
    if (!attrs) return
    for (const attr in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, attr)) {
        if (
          attrs[attr] &&
          typeof attrs[attr].value !== 'undefined' &&
          typeof attrs[attr].value?.numType !== 'undefined' &&
          typeof attrs[attr].easing === 'undefined'
        ) {
          attrs[attr] = attrs[attr].value
        } else if (
          attrs[attr] &&
          typeof attrs[attr].value !== 'undefined' &&
          typeof attrs[attr].type !== 'undefined'
        ) {
          attrs[attr] = attrs[attr].value
        }
        switch (attr) {
          case 'content':
            attrs[attr] = basUtils.htmlEncode(attrs[attr], false, true)
            break
          case 'fontFamily':
            attrs[attr] = basUtils.htmlEncode(attrs[attr], true, false)
            break
          case 'parent':
            attrs[attr] = basUtils.htmlEncode(attrs[attr], false, false)
            break
          case 'text':
            attrs[attr] = basUtils.htmlEncode(attrs[attr], false, true)
            break
          case 'd':
            attrs[attr] = basUtils.htmlEncode(attrs[attr], true, false)
            break
          case 'viewBox':
            attrs[attr] = basUtils.htmlEncode(attrs[attr], true, false)
            break
          default:
            if (typeof attrs[attr] === 'string') {
              attrs[attr] = basUtils.htmlEncode(attrs[attr], false, false)
            }
        }
      }
    }
  }

  function parseSets(set: Record<string, any>) {
    parseAttrs(set.attrs)
    if (!set.duration || typeof set.duration.value !== 'number') {
      throw new Error(`set 语句缺少有效时长（目标对象：${set.target_name || '未知'}）`)
    }
    set.duration = set.duration.value
    set.defaultEasing =
      set.default_easing && basUtils.htmlEncode(set.default_easing.value, false, false)
    set.targetName = set.target_name
  }

  const parseResult = BasParser.parse(basCode)
  const defs: IDef[] = parseResult.defs || []
  for (let i = 0; i < defs.length; i++) {
    parseAttrs(defs[i].attrs!)
    if (defs[i].attrs?.target) {
      const parsedTarget: IButtonTarget = { objType: 'seek' }
      const rawTarget = defs[i].attrs!.target as unknown as Array<[string, any]>
      if (Array.isArray(rawTarget)) {
        for (let j = 0; j < rawTarget.length; j++) {
          const item = rawTarget[j]
          if (item[0] === 'seasonId' || item[0] === 'episodeId') {
            parsedTarget.objType = 'bangumi'
          } else if (item[0] === 'av' || item[0] === 'page') {
            parsedTarget.objType = 'av'
          }
          if (item[1]?.value && item[1].value.value !== undefined) {
            ;(parsedTarget as any)[item[0]] = item[1].value.value
          } else if (item[1]?.value !== undefined) {
            ;(parsedTarget as any)[item[0]] = item[1].value
          }
        }
      }
      defs[i].attrs!.target = parsedTarget
    }
    defs[i].attrs = basUtils.extend(defaultCommon as any, defs[i].attrs || {})
    if (defs[i].type === 'DefText') {
      defs[i].attrs = basUtils.extend(defaultText as any, defs[i].attrs!)
    } else if (defs[i].type === 'DefButton') {
      defs[i].attrs = basUtils.extend(defaultButton as any, defs[i].attrs!)
    } else if (defs[i].type === 'DefPath') {
      defs[i].attrs = basUtils.extend(defaultPath as any, defs[i].attrs!)
    }
  }

  const sets: Array<ISet | ISetItems> = parseResult.sets || []
  for (let i = 0; i < sets.length; i++) {
    const s = sets[i] as ISet
    if (!s.items) {
      parseSets(s)
    } else {
      for (let j = 0; j < s.items.length; j++) {
        if (s.items[j]?.attrs) {
          parseSets(s.items[j])
        }
      }
    }
  }

  return { defs, sets }
}

export default parseBas
