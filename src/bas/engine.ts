/**
 * 内置自研 BAS 渲染引擎封装（与 bas-editor 同源的纯 TypeScript 实现，不依赖外部 bas.js / jQuery）。
 * - 解析与预处理：bas-engine/parser + bas-engine/preprocess（纯同步、无 DOM 依赖）
 * - 预览渲染：默认使用确定性精确求解渲染器 BasSolvedStageRenderer（solver 模式），
 *   同时完整保留原生 CSS 动画引擎 BasDanmakuEngine（css 模式）
 */
import { BasDanmakuEngine } from './bas-engine/BasDanmakuEngine';
import { BasSolvedStageRenderer } from './bas-engine/BasSolvedRenderer';
import { parseBas as parseBasCore, type IDm } from './bas-engine/parser';
import prepareDanmaku from './bas-engine/preprocess';
import basUtils from './bas-engine/utils';

export { BasDanmakuEngine, BasSolvedStageRenderer, prepareDanmaku, basUtils };
export type { IDm };

export type RenderEngineMode = 'solver' | 'css';

export interface ParseError {
  message: string;
  line?: number;
  col?: number;
}

export type ParseResult = { ok: true; dm: IDm } | { ok: false; error: ParseError };

export function engineAvailable(): boolean {
  return true;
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
  const warn = console.warn;
  const err = console.error;
  const log = console.log;
  console.warn = () => {};
  console.error = () => {};
  console.log = () => {};
  try {
    const parsed = parseBasCore(code);
    const dm: IDm = {
      defs: parsed.defs,
      sets: parsed.sets,
      text: code,
      stime: 0,
    };
    return { ok: true, dm };
  } catch (e) {
    return { ok: false, error: describeParseError(e) };
  } finally {
    console.warn = warn;
    console.error = err;
    console.log = log;
  }
}

/** 对解析结果做引擎的预处理（得到每个对象的动画段 def2set 与总时长） */
export function pretreat(dm: IDm): IDm {
  const copy: IDm = { ...basUtils.deepClone(dm), dmid: 'pre', stime: 0 };
  prepareDanmaku(copy);
  return copy;
}

let preSeq = 0;
const preCache = new WeakMap<object, IDm>();

/**
 * 解析结果 → 引擎可直接放进弹幕列表的数据（带 dmid、def2set、duration）。
 * 按解析结果缓存：没改动的弹幕不用重复预处理。stime 由调用方在载入时设置。
 */
export function enginePre(parsedDm: IDm): IDm {
  let pre = preCache.get(parsedDm);
  if (!pre) {
    preSeq += 1;
    pre = { ...basUtils.deepClone(parsedDm), dmid: 'v' + preSeq, stime: 0 };
    prepareDanmaku(pre);
    preCache.set(parsedDm, pre);
  }
  return pre;
}

export class PreviewEngine {
  private solved: BasSolvedStageRenderer | null = null;
  private cssEngine: BasDanmakuEngine | null = null;
  private dms: IDm[] = [];
  private isPaused = true;
  readonly mode: RenderEngineMode;
  /** 当前时间（毫秒），供 CSS 引擎的 timeSyncFunc 使用 */
  clock: () => number = () => 0;

  constructor(
    readonly container: HTMLElement,
    mode: RenderEngineMode = 'solver',
  ) {
    this.mode = mode;
    if (mode === 'css') {
      const engine = new BasDanmakuEngine({
        container,
        timeSyncFunc: () => this.clock(),
      });
      engine.init();
      engine.pause();
      this.cssEngine = engine;
    } else {
      this.solved = new BasSolvedStageRenderer({ container });
    }
  }

  /**
   * 载入多条弹幕。引擎只画当前时间正在显示的那些（stime <= t < stime + duration），
   * 出现时间靠后的放在后面 = 画在上层（与 B 站一致）。
   */
  setDanmakus(list: { pre: IDm; stime: number }[]) {
    const sorted = [...list].sort((a, b) => a.stime - b.stime);
    this.dms = sorted.map((x) => ({ ...x.pre, stime: x.stime }));
    if (this.cssEngine) {
      this.cssEngine.setDanmakus(this.dms);
      if (!this.dms.length) this.cssEngine.clear();
    } else if (this.solved && !this.dms.length) {
      this.solved.clear();
    }
  }

  private stageSize(): { w: number; h: number } {
    return {
      w: this.container.clientWidth || this.container.offsetWidth || 1,
      h: this.container.clientHeight || this.container.offsetHeight || 1,
    };
  }

  /** 渲染指定 ms 时刻的画面 */
  renderAt(ms: number) {
    if (!this.dms.length) {
      this.solved?.clear();
      this.cssEngine?.clear();
      return;
    }
    if (this.solved) {
      const { w, h } = this.stageSize();
      this.solved.renderFrame(this.dms, Math.max(0, ms) / 1000, w, h);
    } else if (this.cssEngine) {
      this.cssEngine.seek(Math.max(0, ms) / 1000 + 0.0001);
    }
  }

  /** 跳到 ms 时刻 */
  seek(ms: number) {
    this.renderAt(ms);
  }

  play(ms: number) {
    this.isPaused = false;
    if (this.cssEngine) {
      this.cssEngine.seek(Math.max(0, ms) / 1000 + 0.0001);
      this.cssEngine.play();
    } else {
      this.renderAt(ms);
    }
  }

  pause() {
    this.isPaused = true;
    if (this.cssEngine && !this.cssEngine.isPaused()) {
      this.cssEngine.pause();
    }
  }

  get paused(): boolean {
    return this.cssEngine ? this.cssEngine.isPaused() : this.isPaused;
  }

  destroy() {
    try {
      this.isPaused = true;
      this.dms = [];
      this.solved?.destroy();
      this.solved = null;
      this.cssEngine?.destroy();
      this.cssEngine = null;
    } catch {
      /* 忽略 */
    }
  }
}

/** 创建原生 CSS @keyframes 模式预览实例（用于调试或与 solver 模式对照验证） */
export function createCssPreview(container: HTMLElement, code: string, dmid = 'raw'): BasDanmakuEngine {
  const engine = new BasDanmakuEngine({ container, timeSyncFunc: () => 0 });
  engine.init();
  engine.pause();
  engine.setDanmakus([{ dmid, stime: 0, text: code }]);
  return engine;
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
  /** 所在弹幕的 dmid（见渲染器给外层打的 data-dmid） */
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
  return basUtils.htmlEncode(s, false, true);
}

let measureCtx: CanvasRenderingContext2D | null = null;
/** 复刻引擎 defSize：父级文字框宽度 = canvas 测量的转义后文本宽度，高度 = 字号 */
export function engineTextBox(content: string, fontSizePx: number, bold: boolean, fontFamily: string): { w: number; h: number } {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return { w: fontSizePx, h: fontSizePx };
  const fam = basUtils.htmlEncode(fontFamily || 'SimHei', true, false);
  measureCtx.font = (bold ? 'bold ' : '') + ' ' + fontSizePx + 'px ' + fam;
  return { w: measureCtx.measureText(engineEncode(content)).width, h: fontSizePx };
}
