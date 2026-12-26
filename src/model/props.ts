import type { LayerType, PropValue } from './types';

/**
 * 属性的取值形态：
 * - percent：百分比数值（输出带 %）
 * - vec2percent / vec2：二维值，输出为两个属性（如 x/y、anchorX/anchorY）
 * - text：多行文本；string：单行字符串；font：字体名
 */
export type PropKind =
  | 'number'
  | 'percent'
  | 'color'
  | 'string'
  | 'text'
  | 'bool'
  | 'font'
  | 'vec2percent'
  | 'vec2';

/**
 * tween：可变且可渐变（关键帧之间插值）
 * step：可变但不可渐变（BAS 中立即生效，关键帧一律按定格处理）
 * false：不可变（只能写在 def 里）
 */
export type AnimKind = 'tween' | 'step' | false;

/**
 * 并联分组：引擎把 x y rotateX rotateY rotateZ scale 视为同一属性（transform），
 * 并联语句里同组属性时间重叠会被丢弃，所以同组属性必须放在同一条 set 链里。
 */
export type PropCategory = 'transform' | 'alpha' | 'color' | 'content' | 'fontSize' | 'text';

export type Section = 'transform' | 'text' | 'style' | 'path' | 'button';

export interface PropSpec {
  id: string;
  label: string;
  section: Section;
  kind: PropKind;
  anim: AnimKind;
  /** 新建图层时的默认值 */
  def: PropValue;
  /** 引擎/文档默认值；值相同时可以省略输出 */
  engineDef?: PropValue;
  /** 输出到 BAS 的属性名（二维值为两个） */
  bas: string[];
  /** 输出保留的小数位 */
  digits: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  cat?: PropCategory;
  /**
   * 只对 anim: 'step' 有意义：引擎把它写进 CSS 关键帧（zIndex），而不是像 content 那样用脚本切换。
   * 带时长的段会把它按整数逐级插值，所以关键帧处要用 0s / step-end 段瞬间切换；
   * 也没有 content 那种"按动画结束次序切换"的问题，不必整层单链。
   */
  cssStep?: boolean;
  hint?: string;
}

const position = (def: [number, number]): PropSpec => ({
  id: 'position',
  label: '位置',
  section: 'transform',
  kind: 'vec2percent',
  anim: 'tween',
  def,
  engineDef: [0, 0],
  bas: ['x', 'y'],
  digits: 3,
  step: 0.1,
  unit: '%',
  cat: 'transform',
  hint: '相对画面宽高的百分比；子级为相对父级文字框的百分比',
});

const alphaSpec = (hint: string): PropSpec => ({
  id: 'alpha',
  label: '不透明度',
  section: 'transform',
  kind: 'number',
  anim: 'tween',
  def: 1,
  engineDef: 1,
  bas: ['alpha'],
  digits: 3,
  min: 0,
  max: 1,
  step: 0.01,
  cat: 'alpha',
  hint,
});

const zIndex: PropSpec = {
  id: 'zIndex',
  label: '层级 zIndex',
  section: 'transform',
  kind: 'number',
  // 官方文档写"不可变"，实际引擎会把 set 里的 zIndex 写进 CSS 关键帧，可以改
  anim: 'step',
  cssStep: true,
  def: 0,
  engineDef: 0,
  bas: ['zIndex'],
  digits: 0,
  step: 1,
  hint: '同一条弹幕内生效，值大的在上；相同时按图层顺序。可打关键帧（在关键帧处立即切换）',
};

const fontFamily: PropSpec = {
  id: 'fontFamily',
  label: '字体',
  section: 'text',
  kind: 'font',
  anim: false,
  def: '',
  engineDef: '',
  bas: ['fontFamily'],
  digits: 0,
  hint: '留空为平台默认字体；观众电脑缺字体时会回退',
};

const TEXT_PROPS: PropSpec[] = [
  position([50, 50]),
  {
    id: 'anchor',
    label: '锚点',
    section: 'transform',
    kind: 'vec2',
    anim: false,
    def: [0.5, 0.5],
    engineDef: [0, 0],
    bas: ['anchorX', 'anchorY'],
    digits: 3,
    step: 0.05,
    hint: '定位、缩放、旋转的中心，取值为文字框宽高的比例（0.5 为中心）',
  },
  {
    id: 'scale',
    label: '缩放',
    section: 'transform',
    kind: 'number',
    anim: 'tween',
    def: 1,
    engineDef: 1,
    bas: ['scale'],
    digits: 4,
    step: 0.01,
    cat: 'transform',
  },
  {
    id: 'rotateZ',
    label: '旋转 Z',
    section: 'transform',
    kind: 'number',
    anim: 'tween',
    def: 0,
    engineDef: 0,
    bas: ['rotateZ'],
    digits: 2,
    step: 1,
    unit: '°',
    cat: 'transform',
  },
  {
    id: 'rotateX',
    label: '旋转 X',
    section: 'transform',
    kind: 'number',
    anim: 'tween',
    def: 0,
    engineDef: 0,
    bas: ['rotateX'],
    digits: 2,
    step: 1,
    unit: '°',
    cat: 'transform',
    hint: '作为子级时透视效果会消失',
  },
  {
    id: 'rotateY',
    label: '旋转 Y',
    section: 'transform',
    kind: 'number',
    anim: 'tween',
    def: 0,
    engineDef: 0,
    bas: ['rotateY'],
    digits: 2,
    step: 1,
    unit: '°',
    cat: 'transform',
  },
  alphaSpec('会与父级相乘'),
  zIndex,
  {
    id: 'content',
    label: '文本内容',
    section: 'text',
    kind: 'text',
    anim: 'step',
    def: '文本',
    bas: ['content'],
    digits: 0,
    cat: 'content',
    hint: '可变不可渐变：关键帧处立即切换',
  },
  {
    id: 'fontSize',
    label: '字号',
    section: 'text',
    kind: 'percent',
    anim: 'step',
    def: 5,
    bas: ['fontSize'],
    digits: 3,
    min: 0,
    step: 0.1,
    unit: '%',
    cat: 'fontSize',
    hint: '百分比 = 画面宽度 × 百分比，避免分辨率不同导致错位；不可渐变（要渐变请用缩放）。0 表示不写字号（引擎默认 25px，不随画面缩放，常用于空对象）',
  },
  {
    id: 'color',
    label: '颜色',
    section: 'text',
    kind: 'color',
    anim: 'tween',
    def: 0xffffff,
    engineDef: 0xffffff,
    bas: ['color'],
    digits: 0,
    cat: 'color',
  },
  fontFamily,
  {
    id: 'bold',
    label: '粗体',
    section: 'style',
    kind: 'bool',
    anim: false,
    def: 1,
    engineDef: 1,
    bas: ['bold'],
    digits: 0,
  },
  {
    id: 'textShadow',
    label: '文字阴影',
    section: 'style',
    kind: 'bool',
    anim: false,
    def: 1,
    engineDef: 1,
    bas: ['textShadow'],
    digits: 0,
    hint: '需要纯色效果时关闭',
  },
  {
    id: 'strokeWidth',
    label: '描边宽度',
    section: 'style',
    kind: 'number',
    anim: false,
    def: 0,
    engineDef: 0,
    bas: ['strokeWidth'],
    digits: 2,
    min: 0,
    step: 0.5,
    unit: 'px',
  },
  {
    id: 'strokeColor',
    label: '描边颜色',
    section: 'style',
    kind: 'color',
    anim: false,
    def: 0xffffff,
    engineDef: 0xffffff,
    bas: ['strokeColor'],
    digits: 0,
  },
];

export const DEFAULT_PATH_D =
  'M50 2 L61.8 36.2 L97.6 36.2 L68.6 57.4 L79.4 92 L50 70.6 L20.6 92 L31.4 57.4 L2.4 36.2 L38.2 36.2 Z';

const PATH_PROPS: PropSpec[] = [
  position([40, 30]),
  alphaSpec('作用在整个图形上（官方文档没列出，但引擎支持，常用来让图形逐个出现）；会与父级相乘'),
  zIndex,
  {
    id: 'd',
    label: '路径 d',
    section: 'path',
    kind: 'text',
    anim: false,
    def: DEFAULT_PATH_D,
    bas: ['d'],
    digits: 0,
    hint: 'SVG 路径数据',
  },
  {
    id: 'viewBox',
    label: 'viewBox',
    section: 'path',
    kind: 'string',
    anim: false,
    def: '0 0 100 100',
    engineDef: '',
    bas: ['viewBox'],
    digits: 0,
    hint: '画布范围 "x y 宽 高"；左上角就是图形的定位点',
  },
  {
    id: 'width',
    label: '宽度',
    section: 'path',
    kind: 'percent',
    anim: false,
    def: 20,
    engineDef: 0,
    bas: ['width'],
    digits: 3,
    min: 0,
    step: 0.5,
    unit: '%',
    hint: '设置 viewBox 后生效；0 表示不写',
  },
  {
    id: 'height',
    label: '高度',
    section: 'path',
    kind: 'percent',
    anim: false,
    def: 0,
    engineDef: 0,
    bas: ['height'],
    digits: 3,
    min: 0,
    step: 0.5,
    unit: '%',
    hint: '一般只写宽度即可；0 表示不写',
  },
  {
    id: 'scale',
    label: '缩放',
    section: 'path',
    kind: 'number',
    anim: false,
    def: 1,
    engineDef: 1,
    bas: ['scale'],
    digits: 4,
    step: 0.01,
    hint: 'path 的缩放不可变；要做动画请把它挂到文本父级下',
  },
  {
    id: 'fillColor',
    label: '填充颜色',
    section: 'path',
    kind: 'color',
    anim: false,
    def: 0x00a1d6,
    engineDef: 0xffffff,
    bas: ['fillColor'],
    digits: 0,
  },
  {
    id: 'fillAlpha',
    label: '填充透明度',
    section: 'path',
    kind: 'number',
    anim: false,
    def: 1,
    engineDef: 1,
    bas: ['fillAlpha'],
    digits: 3,
    min: 0,
    max: 1,
    step: 0.01,
  },
  {
    id: 'borderWidth',
    label: '描边宽度',
    section: 'path',
    kind: 'number',
    anim: false,
    def: 0,
    engineDef: 0,
    bas: ['borderWidth'],
    digits: 2,
    min: 0,
    step: 0.5,
  },
  {
    id: 'borderColor',
    label: '描边颜色',
    section: 'path',
    kind: 'color',
    anim: false,
    def: 0xffffff,
    engineDef: 0,
    bas: ['borderColor'],
    digits: 0,
  },
  {
    id: 'borderAlpha',
    label: '描边透明度',
    section: 'path',
    kind: 'number',
    anim: false,
    def: 1,
    engineDef: 1,
    bas: ['borderAlpha'],
    digits: 3,
    min: 0,
    max: 1,
    step: 0.01,
  },
];

const BUTTON_PROPS: PropSpec[] = [
  position([40, 40]),
  alphaSpec('作用在整个按钮上；注意透明的按钮仍然可以点击'),
  zIndex,
  {
    id: 'text',
    label: '按钮文字',
    section: 'button',
    kind: 'string',
    anim: 'step',
    def: '按钮',
    bas: ['text'],
    digits: 0,
    cat: 'text',
  },
  {
    id: 'fontSize',
    label: '字号',
    section: 'button',
    kind: 'percent',
    anim: 'step',
    def: 3,
    bas: ['fontSize'],
    digits: 3,
    min: 0,
    step: 0.1,
    unit: '%',
    cat: 'fontSize',
    hint: '0 表示不写字号（引擎默认 25px）',
  },
  {
    id: 'scale',
    label: '缩放',
    section: 'button',
    kind: 'number',
    anim: false,
    def: 1,
    engineDef: 1,
    bas: ['scale'],
    digits: 4,
    step: 0.01,
  },
  {
    id: 'textColor',
    label: '文字颜色',
    section: 'button',
    kind: 'color',
    anim: false,
    def: 0xffffff,
    engineDef: 0,
    bas: ['textColor'],
    digits: 0,
  },
  {
    id: 'textAlpha',
    label: '文字透明度',
    section: 'button',
    kind: 'number',
    anim: false,
    def: 1,
    engineDef: 1,
    bas: ['textAlpha'],
    digits: 3,
    min: 0,
    max: 1,
    step: 0.01,
  },
  {
    id: 'fillColor',
    label: '填充颜色',
    section: 'button',
    kind: 'color',
    anim: false,
    def: 0x00a1d6,
    engineDef: 0xffffff,
    bas: ['fillColor'],
    digits: 0,
  },
  {
    id: 'fillAlpha',
    label: '填充透明度',
    section: 'button',
    kind: 'number',
    anim: false,
    def: 1,
    engineDef: 1,
    bas: ['fillAlpha'],
    digits: 3,
    min: 0,
    max: 1,
    step: 0.01,
  },
  { ...fontFamily, section: 'button' },
];

export const PROPS: Record<LayerType, PropSpec[]> = {
  text: TEXT_PROPS,
  path: PATH_PROPS,
  button: BUTTON_PROPS,
};

export function getSpec(type: LayerType, id: string): PropSpec | undefined {
  return PROPS[type].find((s) => s.id === id);
}

export const LAYER_TYPE_LABEL: Record<LayerType, string> = {
  text: '文本',
  path: '图形',
  button: '按钮',
};
