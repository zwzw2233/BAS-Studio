/**
 * 在 jsdom 中加载官方 bas.js，用引擎自己的解析器与 pretreatDanmaku 解释代码，
 * 再按 CSS 动画规则（fill-mode: forwards、列表靠后者优先、0% 关键帧缺省取底层值）
 * 推算任意时刻的属性值。这样测试比对的是"引擎会怎么理解这段代码"。
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { evalEasing, parseCssEasing } from '../../src/model/easing';
import { lerpColor } from '../../src/model/evaluate';

const vendorDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../vendor');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

let bas: Any = null;

function engine(): Any {
  if (bas) return bas;
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="c"></div></body></html>', {
    runScripts: 'outside-only',
  });
  const w = dom.window as Any;
  w.Worker = function () {};
  w.console.warn = () => {};
  w.console.log = () => {};
  w.console.error = () => {};
  w.eval(readFileSync(resolve(vendorDir, 'jquery.min.js'), 'utf8'));
  w.eval(readFileSync(resolve(vendorDir, 'bas.js'), 'utf8'));
  bas = new w.BasDanmaku({ container: w.document.getElementById('c'), timeSyncFunc: () => 0 });
  bas.workerDisabled = true;
  return bas;
}

export interface EngineDm {
  defs: Any[];
  sets: Any[];
  def2set: Record<string, Any[]>;
  duration: number;
}

export function engineParse(code: string): { ok: true; dm: EngineDm } | { ok: false; error: string } {
  const b = engine();
  let out: Any = null;
  b.parse({
    danmaku: { text: code },
    success: (d: Any) => (out = { ok: true, dm: d }),
    error: (e: string) => (out = { ok: false, error: e }),
  });
  if (!out) return { ok: false, error: 'no result' };
  if (!out.ok) return out;
  const dm = out.dm;
  dm.dmid = 't1';
  dm.stime = 0;
  b.pretreatDanmaku(dm);
  return { ok: true, dm };
}

const num = (v: Any): number => (v && typeof v === 'object' && 'value' in v ? Number(v.value) : Number(v));

const TKEYS = ['x', 'y', 'rotateX', 'rotateY', 'rotateZ', 'scale'] as const;

function progress(seg: Any, t: number): number {
  if (seg.duration === 0) return 1;
  const u = Math.min(1, Math.max(0, (t - seg.delay) / seg.duration));
  const e = parseCssEasing(seg.easing) ?? parseCssEasing('ease')!;
  return evalEasing(e, u);
}

export interface SimState {
  present: boolean;
  x: number;
  y: number;
  rotateX: number;
  rotateY: number;
  rotateZ: number;
  scale: number;
  alpha: number;
  color: number;
  /** CSS 里 z-index 按整数插值（四舍五入） */
  zIndex: number;
  content: string;
  fontSize: number;
  text: string;
}

/** 推算对象 name 在 tMs 时刻的状态（单位与代码一致：x/y/fontSize 为百分比数值） */
export function simulate(dm: EngineDm, name: string, tMs: number): SimState {
  const def = dm.defs.find((d: Any) => d.name === name);
  if (!def) throw new Error('no def ' + name);
  const segs: Any[] = dm.def2set[name];
  const t = tMs / 1000;
  const A = def.attrs;

  const durSeg = segs.find((s) => String(s.name).endsWith('-duration'));
  const maxEnd = Math.max(...segs.map((s) => s.delay + s.duration));
  const removeAt = durSeg ? durSeg.delay + durSeg.duration : maxEnd;

  // transform
  const tr: Record<string, number> = {};
  for (const k of TKEYS) tr[k] = num(A[k] ?? (k === 'scale' ? 1 : 0));
  const isText = def.type === 'DefText';
  for (const seg of segs) {
    if (t < seg.delay - 1e-9) continue;
    const r = seg.valueStart;
    const a = seg.valueEnd;
    const hasT = (o: Any) => o && TKEYS.some((k) => o[k] !== undefined);
    if (!(hasT(r) || hasT(a))) continue;
    const L = (k: string) =>
      a && a[k] !== undefined ? a[k] : r && r[k] !== undefined ? r[k] : A[k] ? A[k] : 0;
    const Bf = (k: string) => (r && r[k] !== undefined ? r[k] : A[k] !== undefined ? A[k] : 0);
    const p = progress(seg, t);
    for (const k of TKEYS) {
      if (!isText && k !== 'x' && k !== 'y') continue;
      tr[k] = num(Bf(k)) + (num(L(k)) - num(Bf(k))) * p;
    }
  }

  // opacity / color：缺 0% 关键帧时取底层值
  const prop = (key: string, base: number, mix: (s: number, e: number, p: number) => number) => {
    let v = base;
    for (const seg of segs) {
      if (t < seg.delay - 1e-9) continue;
      const r = seg.valueStart;
      const a = seg.valueEnd;
      const h0 = r && r[key] !== undefined;
      const h1 = a && a[key] !== undefined;
      if (!h0 && !h1) continue;
      const s = h0 ? num(r[key]) : v;
      const e = h1 ? num(a[key]) : v;
      v = mix(s, e, progress(seg, t));
    }
    return v;
  };
  const alpha = prop('alpha', num(A.alpha ?? 1), (s, e, p) => s + (e - s) * p);
  const color = prop('color', num(A.color ?? 0xffffff), (s, e, p) => lerpColor(s, e, p));
  const zIndex = Math.round(prop('zIndex', num(A.zIndex ?? 0), (s, e, p) => s + (e - s) * p));

  // content / fontSize / text：第 k 个动画结束时套用第 k 段的终值（引擎 transience 逻辑）
  const ended = segs.filter((s) => s.delay + s.duration <= t + 1e-9).length;
  let content = A.content;
  let text = A.text;
  let fontSize = num(A.fontSize);
  for (let k = 0; k <= ended && k < segs.length; k++) {
    const v = segs[k]?.valueEnd;
    if (!v) continue;
    if (v.content) content = v.content;
    if (v.text) text = v.text;
    if (v.fontSize) fontSize = num(v.fontSize);
  }

  // 子级画在父级的 DOM 里面：父级被移除时子级也一起消失
  let present = t < removeAt - 1e-9;
  const parentName = A.parent ? String(A.parent) : null;
  if (present && parentName && parentName !== name && dm.defs.some((d: Any) => d.name === parentName)) {
    present = simulate(dm, parentName, tMs).present;
  }

  return {
    present,
    x: tr.x,
    y: tr.y,
    rotateX: tr.rotateX,
    rotateY: tr.rotateY,
    rotateZ: tr.rotateZ,
    scale: tr.scale,
    alpha,
    color,
    zIndex,
    content,
    fontSize,
    text,
  };
}

/** 与引擎相同的 content 转义（htmlEncode(s, false, true)） */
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
