/**
 * 官方 bas.js（window.BasDanmaku）的薄封装。
 * - 解析走同步路径（workerDisabled），这样能拿到错误信息并立即反馈
 * - 预览：整个工程作为一条 stime=0 的弹幕；暂停 + seek 即可显示任意时刻的画面
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

declare global {
  interface Window {
    BasDanmaku?: Any;
  }
}

export interface ParseError {
  message: string;
  line?: number;
  col?: number;
}

export type ParseResult = { ok: true; dm: Any } | { ok: false; error: ParseError };

function ctor(): Any {
  const C = window.BasDanmaku;
  if (!C) throw new Error('BAS 引擎（bas.js）未加载');
  return C;
}

export function engineAvailable(): boolean {
  return typeof window !== 'undefined' && !!window.BasDanmaku;
}

let parserInst: Any = null;
function parser(): Any {
  if (!parserInst) {
    const C = ctor();
    parserInst = new C({ container: document.createElement('div'), timeSyncFunc: () => 0 });
    parserInst.workerDisabled = true;
  }
  return parserInst;
}

export function describeParseError(raw: unknown): ParseError {
  const msg = String((raw as { message?: string })?.message ?? raw ?? '未知错误');
  let m = msg.match(/line:(\d+),col:(\d+)of([\s\S]*)$/);
  if (m) {
    const near = m[3].replace(/\s+/g, ' ').slice(0, 24);
    return { message: `第 ${m[1]} 行第 ${m[2]} 列附近有无法识别的字符：${near}`, line: +m[1], col: +m[2] };
  }
  m = msg.match(/Parse Error:(.*)@row:(\d+)col:(\d+)/);
  if (m) {
    const tok = m[1] === '<$>' ? '文件结尾' : `“${m[1]}”`;
    return { message: `第 ${m[2]} 行第 ${m[3]} 列附近语法错误（遇到 ${tok}）`, line: +m[2], col: +m[3] };
  }
  if (/obj_type|reading '|of null|of undefined/.test(msg)) {
    return { message: `引用了未定义的对象或模板（${msg}）。注意 set 必须写在对应 def 之后` };
  }
  return { message: msg };
}

/** 同步解析 BAS 代码（得到引擎内部的 defs / sets 结构） */
export function parseBas(code: string): ParseResult {
  const b = parser();
  let out: ParseResult | null = null;
  const warn = console.warn;
  const err = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    b.parse({
      danmaku: { text: code },
      success: (d: Any) => (out = { ok: true, dm: d }),
      error: (e: Any) => (out = { ok: false, error: describeParseError(e) }),
    });
  } catch (e) {
    out = { ok: false, error: describeParseError(e) };
  } finally {
    console.warn = warn;
    console.error = err;
  }
  return out ?? { ok: false, error: { message: '解析失败' } };
}

/** 对解析结果做引擎的预处理（得到每个对象的动画段 def2set 与总时长） */
export function pretreat(dm: Any): Any {
  const copy = { ...dm, dmid: 'pre', stime: 0 };
  parser().pretreatDanmaku(copy);
  return copy;
}

let preSeq = 0;
const preCache = new WeakMap<object, Any>();

/**
 * 解析结果 → 引擎可直接放进 dmList 的弹幕（带 dmid、def2set、duration）。
 * 按解析结果缓存：没改动的弹幕不用重复预处理。stime 由调用方设置。
 */
export function enginePre(parsedDm: Any): Any {
  let pre = preCache.get(parsedDm);
  if (!pre) {
    preSeq += 1;
    pre = { ...parsedDm, dmid: 'v' + preSeq, stime: 0 };
    parser().pretreatDanmaku(pre);
    preCache.set(parsedDm, pre);
  }
  return pre;
}

export class PreviewEngine {
  private bas: Any;
  private loaded = false;
  /** 当前时间（毫秒），供引擎的 timeSyncFunc 使用 */
  clock: () => number = () => 0;

  constructor(readonly container: HTMLElement) {
    const C = ctor();
    const bas = new C({ container, timeSyncFunc: () => this.clock() });
    bas.workerDisabled = true;
    bas.pause();
    // 给每条画出来的弹幕外层打上 data-dmid：不同弹幕里可以有同名对象，测量时按弹幕定位
    const orig = bas.drawDanmaku;
    bas.drawDanmaku = function (e: Any, t: Any) {
      if (e === undefined || Array.isArray(e)) return orig.call(this, e, t);
      const before = bas.wrap ? bas.wrap.lastElementChild : null;
      orig.call(this, e, t);
      const el = bas.wrap ? bas.wrap.lastElementChild : null;
      if (el && el !== before) el.setAttribute('data-dmid', e.dmid);
    };
    this.bas = bas;
  }

  /**
   * 载入多条弹幕。引擎只画当前时间正在显示的那些（stime < t < stime + duration），
   * 出现时间靠后的放在后面 = 画在上层（与 B 站一致）。
   */
  setDanmakus(list: { pre: Any; stime: number }[]) {
    const sorted = [...list].sort((a, b) => a.stime - b.stime);
    this.bas.dmList = sorted.map((x) => {
      x.pre.stime = x.stime;
      return x.pre;
    });
    this.bas.testDanmakus = [];
    this.loaded = sorted.length > 0;
    if (!this.loaded) this.bas.clear();
  }

  /** 跳到 ms 时刻（引擎只绘制 stime < t 的弹幕，所以加一点点偏移） */
  seek(ms: number) {
    if (!this.loaded) {
      this.bas.clear();
      return;
    }
    this.bas.seek(Math.max(0, ms) / 1000 + 0.0001);
  }

  play(ms: number) {
    this.bas.pauseTime = ms;
    this.seek(ms);
    this.bas.play();
  }

  pause() {
    if (!this.bas.paused) this.bas.pause();
  }

  get paused(): boolean {
    return !!this.bas.paused;
  }

  destroy() {
    try {
      this.bas.pause();
      this.bas.dmList = [];
      this.bas.clear();
      this.bas.wrap?.remove();
    } catch {
      /* 忽略 */
    }
  }
}

// ---------------------------------------------------------------------------
// 测量：在引擎生成的 DOM 里临时插入零尺寸标记点，读出经过全部变换后的屏幕坐标
// ---------------------------------------------------------------------------

export type Pt = [number, number];

export interface LayerGeom {
  /** 文字框/图形/按钮的四个角（顺时针：左上、右上、右下、左下），相对舞台左上角 */
  quad: [Pt, Pt, Pt, Pt];
  /** 定位点（锚点）位置 */
  anchor: Pt;
  /** 框的布局尺寸（未变换） */
  boxW: number;
  boxH: number;
}

const MARK = 'position:absolute;width:0;height:0;margin:0;padding:0;border:0;pointer-events:none;';

export interface MeasureTarget {
  /** 结果里用的键（图层 id） */
  key: string;
  /** 所在弹幕的 dmid（见 PreviewEngine 给外层打的 data-dmid） */
  dmid: string;
  /** BAS 对象名 */
  name: string;
}

export function measureLayers(stage: HTMLElement, targets: MeasureTarget[]): Map<string, LayerGeom> {
  const out = new Map<string, LayerGeom>();
  const base = stage.getBoundingClientRect();
  const jobs: { name: string; marks: HTMLElement[]; box: HTMLElement; drawn: SVGPathElement | null }[] = [];
  const wraps = new Map<string, HTMLElement | null>();
  for (const t of targets) {
    if (!wraps.has(t.dmid)) wraps.set(t.dmid, stage.querySelector<HTMLElement>(`[data-dmid="${t.dmid}"]`));
    const wrap = wraps.get(t.dmid);
    const el = wrap?.querySelector<HTMLElement>(`.bas-danmaku-item--${t.name}`);
    if (!el) continue;
    const name = t.key;
    const isButton = el.classList.contains('bas-danmaku-item-button');
    const box = isButton ? el : (el.querySelector<HTMLElement>(':scope > .bas-danmaku-item-inner') ?? el);
    const mk = (parent: HTMLElement, css: string) => {
      const m = document.createElement('i');
      m.style.cssText = MARK + css;
      m.dataset.bsMark = '1';
      parent.appendChild(m);
      return m;
    };
    const marks = [
      mk(box, 'left:0;top:0;'),
      mk(box, 'left:100%;top:0;'),
      mk(box, 'left:100%;top:100%;'),
      mk(box, 'left:0;top:100%;'),
      mk(el, 'left:0;top:0;'),
    ];
    // 没有 viewBox 的图形按原始坐标画、并且溢出可见，SVG 自身的框（默认 300×150）和画出来的笔画对不上：
    // 选框改用路径实际的外接矩形
    const svg = el.classList.contains('bas-danmaku-item-path') ? el.querySelector('svg') : null;
    const drawn = svg && !svg.hasAttribute('viewBox') ? svg.querySelector('path') : null;
    jobs.push({ name, marks, box, drawn });
  }
  for (const j of jobs) {
    const pts = j.marks.map((m): Pt => {
      const r = m.getBoundingClientRect();
      return [r.left - base.left, r.top - base.top];
    });
    let quad: [Pt, Pt, Pt, Pt] = [pts[0], pts[1], pts[2], pts[3]];
    if (j.drawn) {
      const r = j.drawn.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        const l = r.left - base.left;
        const t = r.top - base.top;
        quad = [
          [l, t],
          [l + r.width, t],
          [l + r.width, t + r.height],
          [l, t + r.height],
        ];
      }
    }
    out.set(j.name, {
      quad,
      anchor: pts[4],
      boxW: j.box.offsetWidth,
      boxH: j.box.offsetHeight,
    });
  }
  for (const j of jobs) for (const m of j.marks) m.remove();
  return out;
}

/** 与引擎相同的 content 转义（子级坐标系按转义后的字符串测量宽度） */
export function engineEncode(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2f;')
    .replace(/ /g, '&nbsp;')
    .replace(/\n/g, '<br>');
}

let measureCtx: CanvasRenderingContext2D | null = null;
/** 复刻引擎 defSize：父级文字框宽度 = canvas 测量的转义后文本宽度，高度 = 字号 */
export function engineTextBox(content: string, fontSizePx: number, bold: boolean, fontFamily: string): { w: number; h: number } {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return { w: fontSizePx, h: fontSizePx };
  const fam = (fontFamily || 'SimHei').replace(/[&<>"'/:;]/g, '');
  measureCtx.font = (bold ? 'bold ' : '') + ' ' + fontSizePx + 'px ' + fam;
  return { w: measureCtx.measureText(engineEncode(content)).width, h: fontSizePx };
}
