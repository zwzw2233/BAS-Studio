/**
 * BAS 代码 → 图层与关键帧。
 *
 * 不自己解释语法：先用内置 BAS 引擎解析并预处理（得到每个对象的动画段 def2set），
 * 再按 CSS 动画的实际规则求每个属性随时间的取值：
 * - 动画列表里靠后的、已经开始的那个说了算；结束后保持终值（fill-mode: forwards）
 * - 缺少 0% 关键帧时从当时的底层值开始
 * - content / fontSize / 按钮 text 在"第 k 个动画结束"时换成第 k 段的值（引擎的 transience 逻辑）
 * - zIndex 和 alpha 一样写在 CSS 关键帧里，但浏览器按整数插值，带时长的段里是逐级跳变
 * 然后把这些分段函数还原成关键帧。模板、let、匿名实例等写法由引擎展开，自然支持。
 */
import { HOLD, LINEAR, evalEasing, normalizeEasing, parseCssEasing, subEasing } from '../model/easing';
import { sameValue } from '../model/evaluate';
import { createLayer, makeUniqueName, uid } from '../model/project';
import type { ButtonTarget, Easing, Keyframe, Layer, LayerType, PropValue } from '../model/types';
import { OFFSCREEN_Y } from './compile';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export interface ImportOptions {
  /** 像素单位换算成百分比时假定的播放器尺寸 */
  width: number;
  height: number;
}

export interface ImportOutcome {
  layers: Layer[];
  warnings: string[];
  endTime: number;
}

const TYPE: Record<string, LayerType> = { DefText: 'text', DefPath: 'path', DefButton: 'button' };
const TKEYS = ['x', 'y', 'rotateX', 'rotateY', 'rotateZ', 'scale'];

export function decodeHtml(s: string): string {
  return String(s ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#x2f;/gi, '/')
    .replace(/&amp;/g, '&');
}

type V = number[];

/** 函数片段：[a,b] 上从 v0 到 v1 按 ease 变化 */
interface Piece {
  a: number;
  b: number;
  v0: V;
  v1: V;
  ease: Easing;
}

interface Anim {
  idx: number;
  s: number;
  e: number;
  ease: Easing;
  seg: Any;
}

const lerpV = (a: V, b: V, p: number): V => a.map((x, i) => x + (b[i] - x) * p);
const eqV = (eps: number) => (a: V, b: V) => a.every((x, i) => Math.abs(x - b[i]) < eps);

/**
 * 某属性随时间的分段函数。startOf/endOf 给出该段 0%/100% 关键帧的值，undefined 表示缺省（取底层值）。
 */
function propPieces(anims: Anim[], base: V, startOf: (a: Anim) => V | undefined, endOf: (a: Anim) => V | undefined, approx: { flag: boolean }): Piece[] {
  if (!anims.length) return [];
  const bps = [...new Set([0, ...anims.flatMap((a) => [a.s, a.e])])].sort((x, y) => x - y);
  const valueBelow = (t: number, below: number): V => {
    let v = base;
    for (const a of anims) {
      if (a.idx >= below) break;
      if (t < a.s) continue;
      const s = startOf(a) ?? v;
      const e = endOf(a) ?? v;
      const p = a.e > a.s ? evalEasing(a.ease, Math.min(1, (t - a.s) / (a.e - a.s))) : 1;
      v = lerpV(s, e, p);
    }
    return v;
  };
  const ends = new Map<Anim, [V, V]>();
  for (const a of anims) {
    const under = valueBelow(a.s, a.idx);
    ends.set(a, [startOf(a) ?? under, endOf(a) ?? under]);
  }
  const pieces: Piece[] = [];
  for (let i = 0; i < bps.length; i++) {
    const a = bps[i];
    const b = i + 1 < bps.length ? bps[i + 1] : a;
    let win: Anim | null = null;
    for (const an of anims) if (an.s <= a) win = an;
    if (!win) {
      pieces.push({ a, b, v0: base, v1: base, ease: LINEAR });
      continue;
    }
    const [s0, e0] = ends.get(win)!;
    if (a >= win.e) {
      pieces.push({ a, b, v0: e0, v1: e0, ease: LINEAR });
      continue;
    }
    const w = win;
    const D = w.e - w.s;
    const u0 = (a - w.s) / D;
    const u1 = (b - w.s) / D;
    const at = (u: number) => lerpV(s0, e0, evalEasing(w.ease, u));
    if (u0 <= 1e-9 && u1 >= 1 - 1e-9) {
      pieces.push({ a, b, v0: s0, v1: e0, ease: w.ease });
      continue;
    }
    const sub = subEasing(w.ease, u0, u1);
    if (sub?.ease) {
      pieces.push({ a, b, v0: at(u0), v1: at(u1), ease: sub.ease });
      continue;
    }
    approx.flag = true;
    const n = Math.max(1, Math.ceil((b - a) / 33));
    for (let k = 0; k < n; k++) {
      const ta = a + ((b - a) * k) / n;
      const tb = a + ((b - a) * (k + 1)) / n;
      pieces.push({ a: ta, b: tb, v0: at((ta - w.s) / D), v1: at((tb - w.s) / D), ease: LINEAR });
    }
  }
  return pieces;
}

/** 分段函数 → 关键帧：连续处共用关键帧；跳变用定格表示（曲线末端紧接跳变时提前 1ms） */
function piecesToKeys(pieces: Piece[], toValue: (v: V) => PropValue, eq: (a: V, b: V) => boolean): Keyframe[] {
  const ks: { t: number; v: V; ease: Easing }[] = [];
  const push = (t: number, v: V, ease: Easing) => {
    t = Math.round(t);
    const last = ks[ks.length - 1];
    if (last && last.t >= t) {
      last.v = v;
      last.ease = ease;
    } else ks.push({ t, v, ease });
  };
  let prevEnd: V | null = null;
  let prevCurve = false;
  for (const p of pieces) {
    const constant = eq(p.v0, p.v1);
    // 不携带信息的极短常量段（数值没变）直接跳过，免得冲掉"前一段是曲线"的状态
    if (constant && p.b - p.a < 0.5 && prevEnd && eq(prevEnd, p.v0)) continue;
    // 跳变：前一个关键帧改为定格。若前一段是曲线，曲线保持精确，跳变推迟 1ms
    // （同一时刻不能有两个关键帧，误差只落在这 1ms 里）
    let start = p.a;
    if (prevEnd && !eq(prevEnd, p.v0)) {
      const t = Math.round(p.a);
      const last = ks[ks.length - 1];
      if (last && last.t === t) {
        if (prevCurve) {
          last.ease = HOLD;
          start = t + 1;
        } else {
          ks.pop();
          if (ks.length) ks[ks.length - 1].ease = HOLD;
        }
      } else if (last) last.ease = HOLD;
    }
    push(start, p.v0, constant ? LINEAR : p.ease);
    if (p.b > start) push(p.b, p.v1, LINEAR);
    prevEnd = p.v1;
    prevCurve = !constant && p.ease.kind !== 'hold';
  }
  // 去冗余：前后值都相同的中间帧、开头/结尾重复的帧
  let out = ks.filter((k, i) => !(i > 0 && i < ks.length - 1 && eq(ks[i - 1].v, k.v) && eq(k.v, ks[i + 1].v)));
  while (out.length >= 2 && eq(out[0].v, out[1].v)) out = out.slice(1);
  while (out.length >= 2 && eq(out[out.length - 1].v, out[out.length - 2].v)) out = out.slice(0, -1);
  return out.map((k) => ({ id: uid('K'), t: k.t, v: toValue(k.v), ease: k.ease }));
}

export function importFromDm(dm: Any, opts: ImportOptions): ImportOutcome {
  const warnings = new Set<string>();
  const defs: Any[] = dm.defs ?? [];
  const layers: Layer[] = [];
  const byName = new Map<string, Layer>();
  const parentOf = new Map<Layer, string>();
  let endTime = 0;

  for (const def of defs) {
    const type = TYPE[def.type];
    if (!type) continue;
    const A = def.attrs ?? {};
    const name = makeUniqueName(def.name, layers);
    if (name !== def.name) warnings.add(`对象名“${def.name}”不能直接使用，已改为“${name}”`);
    const layer = createLayer(type, layers, 10000);
    layer.name = name;
    layer.note = name !== def.name ? def.name : '';
    const P = layer.props;

    let pxUsed = false;
    const pctOf = (v: Any, axis: 'w' | 'h'): number => {
      if (v && typeof v === 'object' && 'numType' in v) {
        if (v.numType === 'percent') return Number(v.value);
        // 0 在哪种单位下都是 0，不用提醒
        if (Number(v.value) !== 0) pxUsed = true;
        return (Number(v.value) / (axis === 'w' ? opts.width : opts.height)) * 100;
      }
      return Number(v) || 0;
    };
    // 没写字号时引擎用 25（像素）：保持"不写"，换算成百分比会在小画面里低于 12px，触发引擎的整体缩放
    const fontOf = (v: Any): number =>
      v === undefined || (v && typeof v === 'object' && v.numType === 'number' && Number(v.value) === 25) ? 0 : conv('fontSize', v);
    const plain = (v: Any, d = 0): number => {
      if (v && typeof v === 'object' && 'value' in v) return Number(v.value);
      const n = Number(v);
      return Number.isFinite(n) ? n : d;
    };
    const conv = (k: string, v: Any): number =>
      k === 'x' || k === 'fontSize' || k === 'width' ? pctOf(v, 'w') : k === 'y' || k === 'height' ? pctOf(v, 'h') : plain(v);

    // ---- 静态值（def 里的写法）----
    P.position.v = [conv('x', A.x ?? 0), conv('y', A.y ?? 0)];
    P.zIndex.v = plain(A.zIndex, 0);
    // 不透明度：文本、图形、按钮在引擎里都有效（图形/按钮作用在外层容器上）
    P.alpha.v = plain(A.alpha, 1);
    if (type === 'text') {
      P.anchor.v = [plain(A.anchorX, 0), plain(A.anchorY, 0)];
      P.scale.v = plain(A.scale, 1);
      P.rotateX.v = plain(A.rotateX, 0);
      P.rotateY.v = plain(A.rotateY, 0);
      P.rotateZ.v = plain(A.rotateZ, 0);
      P.content.v = decodeHtml(A.content ?? '');
      P.fontSize.v = fontOf(A.fontSize);
      P.color.v = plain(A.color, 0xffffff);
      P.fontFamily.v = A.fontFamily && A.fontFamily !== 'SimHei' ? decodeHtml(A.fontFamily) : '';
      P.bold.v = plain(A.bold, 1) ? 1 : 0;
      P.textShadow.v = plain(A.textShadow, 1) ? 1 : 0;
      P.strokeWidth.v = plain(A.strokeWidth, 0);
      P.strokeColor.v = plain(A.strokeColor, 0xffffff);
      if (Number(P.strokeWidth.v) > 0 && (Number(P.strokeColor.v) & 0xffffff) === 0) {
        warnings.add(`“${name}”的描边颜色写的是 0x000000，原代码里描边不会显示（引擎把 0 当成没写描边）；导出时会写成 0x000001，显示为黑色描边`);
      }
      layer.isNull = /^\s*$/.test(String(P.content.v));
    } else if (type === 'path') {
      P.d.v = decodeHtml(A.d ?? '');
      P.viewBox.v = A.viewBox ? decodeHtml(A.viewBox) : '';
      P.width.v = A.width !== undefined ? conv('width', A.width) : 0;
      P.height.v = A.height !== undefined ? conv('height', A.height) : 0;
      P.scale.v = plain(A.scale, 1);
      P.fillColor.v = plain(A.fillColor, 0xffffff);
      P.fillAlpha.v = plain(A.fillAlpha, 1);
      P.borderWidth.v = plain(A.borderWidth, 0);
      P.borderColor.v = plain(A.borderColor, 0);
      P.borderAlpha.v = plain(A.borderAlpha, 1);
      if (A.viewBox && A.width === undefined && A.height === undefined) {
        warnings.add(`图形“${name}”没写 width/height，原代码按 viewBox 的像素尺寸显示，已改为宽度 20%`);
        P.width.v = 20;
      }
    } else {
      P.text.v = decodeHtml(A.text ?? '');
      P.fontSize.v = fontOf(A.fontSize);
      P.scale.v = plain(A.scale, 1);
      P.textColor.v = plain(A.textColor, 0);
      P.textAlpha.v = plain(A.textAlpha, 1);
      P.fillColor.v = plain(A.fillColor, 0xffffff);
      P.fillAlpha.v = plain(A.fillAlpha, 1);
      P.fontFamily.v = A.fontFamily && A.fontFamily !== 'SimHei' ? decodeHtml(A.fontFamily) : '';
      const t = A.target;
      if (t && typeof t === 'object') {
        let target: ButtonTarget = { kind: 'seek', time: Number(t.time) || 0 };
        // 只写 bvid 没写 page 时引擎把它当成 seek，点了没反应：按作者本意导入成打开视频，导出时会补上 page
        const bvidOnly = t.objType === 'seek' && !!t.bvid;
        if (t.objType === 'av' || bvidOnly) {
          target = { kind: 'av', bvid: t.bvid ? String(t.bvid) : '', av: t.av ? Number(t.av) : null, page: Number(t.page) || 1, time: Number(t.time) || 0 };
          if (bvidOnly) warnings.add(`按钮“${name}”只写了 bvid 没写 page，原代码在 B 站上点了没反应；已按打开视频导入，导出时会补上 page = 1`);
        } else if (t.objType === 'seek' && !(Number(t.time) > 0)) {
          // 引擎把 time=0 当成没写
          warnings.add(`按钮“${name}”的跳转时间是 0（或没写），原代码在 B 站上点了没反应；导出时会写成 1ms（跳到开头）`);
        }
        if (t.objType === 'bangumi') {
          target = { kind: 'bangumi', seasonId: Number(t.seasonId) || 0, episodeId: Number(t.episodeId) || 0, time: Number(t.time) || 0 };
        }
        layer.target = target;
      }
    }

    // ---- 生命周期 ----
    const all: Any[] = dm.def2set?.[def.name] ?? [];
    const durSeg = all.find((s) => String(s.name).endsWith('-duration'));
    const maxEnd = all.length ? Math.max(...all.map((s) => (s.delay + s.duration) * 1000)) : 4000;
    const removeAt = Math.max(1, Math.round(durSeg ? (durSeg.delay + durSeg.duration) * 1000 : maxEnd));
    layer.inPoint = 0;
    layer.outPoint = removeAt;
    endTime = Math.max(endTime, removeAt);

    // ---- 可渐变属性 ----
    let anyInvalid = false;
    for (const s of all) if (parseCssEasing(s.easing) === null) anyInvalid = true;
    if (anyInvalid) warnings.add(`“${name}”里有无效的缓动写法；浏览器会让它的所有动画都变成 ease，已照此导入`);
    // 引擎里 delay/duration 是秒为单位的浮点数，(2.3 + 0.518) * 1000 会得到 2817.9999999999995，
    // 先取整到 1e-6ms，避免出现几乎为零长度的区间
    const ms = (sec: number) => Math.round(sec * 1e9) / 1e6;
    const anims: Anim[] = all
      .map((seg, idx) => ({
        idx,
        s: ms(seg.delay),
        e: ms(seg.delay + seg.duration),
        ease: anyInvalid ? parseCssEasing('ease')! : normalizeEasing(parseCssEasing(seg.easing) ?? LINEAR),
        seg,
      }))
      .filter((a) => a.seg.group !== -1);
    const approx = { flag: false };
    const has = (o: Any, k: string) => !!o && o[k] !== undefined;
    const setKeys = (id: string, pieces: Piece[], toValue: (v: V) => PropValue, eps: number) => {
      if (!pieces.length || !P[id]) return;
      const keys = piecesToKeys(pieces, toValue, eqV(eps));
      if (keys.length > 1) P[id].keys = keys;
      else if (keys.length === 1) P[id].v = keys[0].v;
    };

    // 变换：任一段含 transform 分量，0% 与 100% 关键帧就写出全部分量（见引擎 keyframesTemplate）
    const tAnims = anims.filter((a) => TKEYS.some((k) => has(a.seg.valueStart, k) || has(a.seg.valueEnd, k)));
    const tStart = (k: string, a: Anim) => conv(k, has(a.seg.valueStart, k) ? a.seg.valueStart[k] : (A[k] ?? (k === 'scale' ? 1 : 0)));
    const tEnd = (k: string, a: Anim) =>
      conv(k, has(a.seg.valueEnd, k) ? a.seg.valueEnd[k] : has(a.seg.valueStart, k) ? a.seg.valueStart[k] : A[k] ? A[k] : 0);
    setKeys(
      'position',
      propPieces(tAnims, [conv('x', A.x ?? 0), conv('y', A.y ?? 0)], (a) => [tStart('x', a), tStart('y', a)], (a) => [tEnd('x', a), tEnd('y', a)], approx),
      (v) => [v[0], v[1]],
      1e-4,
    );
    {
      const has0 = (a: Anim) => has(a.seg.valueStart, 'alpha');
      const has1 = (a: Anim) => has(a.seg.valueEnd, 'alpha');
      const alAnims = anims.filter((a) => has0(a) || has1(a));
      setKeys(
        'alpha',
        propPieces(alAnims, [plain(A.alpha, 1)], (a) => (has0(a) ? [plain(a.seg.valueStart.alpha)] : undefined), (a) => (has1(a) ? [plain(a.seg.valueEnd.alpha)] : undefined), approx),
        (v) => v[0],
        1e-5,
      );
    }
    {
      const zKeys = zIndexKeys(anims, plain(A.zIndex, 0), plain);
      if (zKeys.length > 1) P.zIndex.keys = zKeys;
      else if (zKeys.length === 1) P.zIndex.v = zKeys[0].v;
    }
    if (type === 'text') {
      for (const k of ['scale', 'rotateX', 'rotateY', 'rotateZ']) {
        setKeys(k, propPieces(tAnims, [plain(A[k], k === 'scale' ? 1 : 0)], (a) => [tStart(k, a)], (a) => [tEnd(k, a)], approx), (v) => v[0], 1e-5);
      }
      const opt = (k: string, conv1: (x: Any) => V) => ({
        anims: anims.filter((a) => has(a.seg.valueStart, k) || has(a.seg.valueEnd, k)),
        s: (a: Anim) => (has(a.seg.valueStart, k) ? conv1(a.seg.valueStart[k]) : undefined),
        e: (a: Anim) => (has(a.seg.valueEnd, k) ? conv1(a.seg.valueEnd[k]) : undefined),
      });
      const rgb = (c: number): V => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
      const pack = (v: V) => v.reduce((acc, x) => (acc << 8) | Math.max(0, Math.min(255, Math.round(x))), 0) >>> 0;
      const co = opt('color', (x) => rgb(plain(x)));
      setKeys('color', propPieces(co.anims, rgb(plain(A.color, 0xffffff)), co.s, co.e, approx), pack, 0.5);
    }

    // ---- content / fontSize / text：第 k 个动画结束时套用第 k 段的终值 ----
    const order = all.map((s, i) => ({ i, end: (s.delay + s.duration) * 1000 })).sort((a, b) => a.end - b.end || a.i - b.i);
    const stepProp = (id: string, key: string, convert: (v: Any) => PropValue) => {
      if (!P[id]) return;
      const keys: Keyframe[] = [];
      let cur: PropValue = P[id].v;
      const applyAt = (t: number, k: number) => {
        const raw = all[k]?.valueEnd?.[key];
        if (!raw) return;
        const nv = convert(raw);
        if (sameValue(nv, cur)) return;
        if (!keys.length) keys.push({ id: uid('K'), t: 0, v: cur, ease: HOLD });
        const last = keys[keys.length - 1];
        if (last.t === Math.round(t)) last.v = nv;
        else keys.push({ id: uid('K'), t: Math.round(t), v: nv, ease: HOLD });
        cur = nv;
      };
      applyAt(0, 0);
      order.forEach((o, n) => {
        if (o.end < removeAt) applyAt(o.end, n + 1);
      });
      if (keys.length > 1) P[id].keys = keys;
      else if (keys.length === 1) P[id].v = keys[0].v;
    };
    if (type === 'text') {
      stepProp('content', 'content', (v) => decodeHtml(v));
      stepProp('fontSize', 'fontSize', (v) => conv('fontSize', v));
    } else if (type === 'button') {
      stepProp('text', 'text', (v) => decodeHtml(v));
      stepProp('fontSize', 'fontSize', (v) => conv('fontSize', v));
    }

    if (pxUsed) warnings.add(`“${name}”用了像素单位（没写 %），已按 ${opts.width}×${opts.height} 换算成百分比；原代码在不同尺寸的播放器里会错位`);
    if (approx.flag) warnings.add(`“${name}”有部分动画无法逐段精确还原（并联动画互相覆盖等），已近似处理`);

    detectInPoint(layer);
    foldBeforeIn(layer, 'zIndex');
    layers.push(layer);
    byName.set(def.name, layer);
    if (A.parent) parentOf.set(layer, decodeHtml(A.parent));
  }

  for (const [l, pn] of parentOf) {
    const p = byName.get(pn);
    if (p && p.type === 'text') l.parentId = p.id;
    else warnings.add(`“${l.name}”的父级“${pn}”不存在或不是文本，已忽略`);
  }

  // 子级画在父级里面，父级消失时子级一起消失：出点不会晚于父级（画面不变，时间轴如实显示）
  const byId = new Map(layers.map((l) => [l.id, l]));
  const effectiveOut = (l: Layer, seen = new Set<string>()): number => {
    const p = l.parentId ? byId.get(l.parentId) : undefined;
    if (!p || seen.has(l.id)) return l.outPoint;
    seen.add(l.id);
    return Math.min(l.outPoint, effectiveOut(p, seen));
  };
  for (const l of layers) {
    const out = effectiveOut(l);
    if (out < l.outPoint) l.outPoint = Math.max(l.inPoint + 1, out);
  }
  endTime = Math.max(0, ...layers.map((l) => l.outPoint));

  // BAS 里后定义的在上层；时间轴上第一个是最上层
  layers.reverse();
  return { layers, warnings: [...warnings], endTime };
}

/**
 * zIndex 随时间的取值 → 定格关键帧。按 CSS 动画规则叠加（列表靠后、已开始的说了算，结束后保持终值，
 * 缺 0% 关键帧时取底层值），再四舍五入成整数：带时长的段里会逐级跳变，每变一级记一个定格关键帧（精确到 1ms）。
 */
function zIndexKeys(anims: Anim[], base: number, plain: (v: Any) => number): Keyframe[] {
  const zs = anims.filter((a) => (a.seg.valueStart && a.seg.valueStart.zIndex !== undefined) || (a.seg.valueEnd && a.seg.valueEnd.zIndex !== undefined));
  const startOf = (a: Anim) => (a.seg.valueStart && a.seg.valueStart.zIndex !== undefined ? plain(a.seg.valueStart.zIndex) : undefined);
  const endOf = (a: Anim) => (a.seg.valueEnd && a.seg.valueEnd.zIndex !== undefined ? plain(a.seg.valueEnd.zIndex) : undefined);
  const at = (t: number): number => {
    let v = base;
    for (const a of zs) {
      if (t < a.s - 1e-6) continue;
      const s = startOf(a) ?? v;
      const e = endOf(a) ?? v;
      v = s + (e - s) * (a.e > a.s ? evalEasing(a.ease, Math.min(1, (t - a.s) / (a.e - a.s))) : 1);
    }
    return Math.round(v);
  };
  // 取样时刻：各段端点；数值在变的段里，step-end 只在段末变（端点已含），steps(n) 只在 k/n 处变，
  // 其余曲线每 1ms 取一次（极长的段每 10ms）
  const times = new Set<number>([0]);
  for (const a of zs) {
    times.add(Math.round(a.s));
    times.add(Math.round(a.e));
    const v0 = startOf(a);
    const v1 = endOf(a);
    if (!(a.e > a.s) || (v0 !== undefined && v1 !== undefined && v0 === v1) || a.ease.kind === 'hold') continue;
    const D = a.e - a.s;
    if (a.ease.kind === 'steps') {
      const n = Math.max(1, Math.round(a.ease.n));
      for (let k = 0; k <= n; k++) times.add(Math.ceil(a.s + (D * k) / n - 1e-6));
      continue;
    }
    const step = D > 120000 ? 10 : 1;
    for (let t = Math.ceil(a.s); t < a.e; t += step) times.add(t);
  }
  const keys: Keyframe[] = [];
  let cur: number | null = null;
  for (const t of [...times].sort((x, y) => x - y)) {
    const v = at(t);
    if (v === cur) continue;
    keys.push({ id: uid('K'), t, v, ease: HOLD });
    cur = v;
  }
  return keys;
}

/** 入点之前（隐身阶段）的变化看不见：并成入点时的值，作为初始值（用于 zIndex） */
function foldBeforeIn(layer: Layer, id: string) {
  const st = layer.props[id];
  const keys = st?.keys;
  const tin = layer.inPoint;
  if (!keys || tin <= 0 || keys[0].t >= tin) return;
  let vin = keys[0].v;
  for (const k of keys) if (k.t <= tin) vin = k.v;
  const after = keys.filter((k) => k.t > tin);
  if (after.every((k) => sameValue(k.v, vin))) {
    st.v = vin;
    st.keys = null;
  } else st.keys = [{ id: uid('K'), t: tin, v: vin, ease: HOLD }, ...after];
}

/** 识别"先隐藏、到点显示"（alpha=0 / 移出画面，再定格跳变）并还原成入点 */
function detectInPoint(layer: Layer) {
  // 与编译器一致：文本、图形用 alpha 隐藏，按钮移出画面
  const id = layer.type === 'button' ? 'position' : 'alpha';
  const hidden = (v: PropValue) => (id === 'alpha' ? Math.abs(Number(v)) < 1e-9 : Array.isArray(v) && v[1] <= OFFSCREEN_Y / 2);
  const st = layer.props[id];
  const keys = st.keys;
  if (!keys || keys.length < 2) return;
  const [k0, k1] = keys;
  if (!hidden(k0.v) || k0.ease.kind !== 'hold' || hidden(k1.v) || k1.t <= 0) return;
  const tin = k1.t;
  layer.inPoint = tin;
  const rest = keys.slice(1);
  if (rest.length === 1 || rest.every((k) => sameValue(k.v, rest[0].v))) {
    st.v = rest[0].v;
    st.keys = null;
  } else st.keys = rest;
}
