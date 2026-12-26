/** 时间统一用毫秒（整数） */
export type Ms = number;

export type LayerType = 'text' | 'path' | 'button';

export type StepPos = 'jump-start' | 'jump-end' | 'jump-none' | 'jump-both';

/** 关键帧到下一个关键帧之间的插值方式（对应 BAS set 语句的 timing-function） */
export type Easing =
  | { kind: 'linear' }
  | { kind: 'hold' }
  | { kind: 'bezier'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'steps'; n: number; pos: StepPos };

export type Vec2 = [number, number];
export type PropValue = number | string | Vec2;

export interface Keyframe {
  id: string;
  t: Ms;
  v: PropValue;
  /** 从本关键帧到下一关键帧这一段的插值 */
  ease: Easing;
}

export interface PropState {
  /** 未开启关键帧（码表关闭）时使用的静态值 */
  v: PropValue;
  /** 非 null 表示码表已开启；按时间升序且时间互不相同 */
  keys: Keyframe[] | null;
}

export type ButtonTarget =
  | { kind: 'seek'; time: Ms }
  | { kind: 'av'; bvid: string; av: number | null; page: number; time: Ms }
  | { kind: 'bangumi'; seasonId: number; episodeId: number; time: Ms };

export interface Layer {
  id: string;
  /** BAS 对象名：字母开头，只含字母数字下划线 */
  name: string;
  /** 备注，仅编辑器内显示，可写中文 */
  note: string;
  type: LayerType;
  parentId: string | null;
  inPoint: Ms;
  outPoint: Ms;
  /** 关闭后不预览、不导出（相当于 AE 的眼睛开关） */
  enabled: boolean;
  locked: boolean;
  /** 空对象：内容为空格的文本，用作父级 */
  isNull: boolean;
  props: Record<string, PropState>;
  target?: ButtonTarget;
}

export interface CompSettings {
  /** 画面比例参考尺寸（只用于比例，BAS 坐标全部按百分比输出） */
  width: number;
  height: number;
  /** 时间轴（视频）长度 */
  duration: Ms;
  fps: number;
  background: string;
}

/**
 * 一条 BAS 弹幕（B 站里发送的一条），自带出现时间和自己的代码。
 * 图层的入出点与关键帧时间都相对 start（0 = 这条弹幕出现的那一刻）。
 */
export interface Danmaku {
  id: string;
  name: string;
  /** 出现时间：视频时间，毫秒（B 站 BAS 发送页面的「弹幕出现时间」） */
  start: Ms;
  /** 关闭后不预览、不导出 */
  enabled: boolean;
  locked: boolean;
  /** 下标 0 是最上层（与 AE 时间轴一致） */
  layers: Layer[];
}

export interface ExportSettings {
  /** 多行缩进的易读格式；关闭则为紧凑格式 */
  pretty: boolean;
  /** 在代码中写入图层注释 */
  comments: boolean;
  /** 省略与引擎默认值相同的属性 */
  omitDefaults: boolean;
  /** 无法精确表达的缓动区间按此步长烘焙成线性小段 */
  bakeStep: Ms;
  /** 单条弹幕大小提醒阈值（KB） */
  sizeLimitKB: number;
}

export interface Project {
  format: 'bas-studio-project';
  version: 2;
  name: string;
  comp: CompSettings;
  export: ExportSettings;
  /** 参考视频（时间轴时间 = 视频时间） */
  video: { fileName: string | null };
  /** 一条条弹幕。显示层次由出现时间决定：出现时间靠后的整条显示在之前的上面 */
  danmakus: Danmaku[];
}
