/**
 * 工程 → BAS 代码。
 *
 * 引擎语义要点（据官方 bas.js 实测）：
 * 1. 一条 set 链（set … then set …）里每段都是一个 CSS 动画，后一段的起始值 = 前一段的终值（累积）。
 * 2. 并联的多条 set 链中，同类属性（x y rotateX rotateY rotateZ scale 视为同一类）时间重叠时，
 *    先出现的那条整条被丢弃。所以：同类属性必须放进同一条链。
 * 3. content / fontSize / 按钮 text 这类"可变不可渐变"属性，是按"该对象第 k 个动画结束"切换到第 k 段的值，
 *    只有单链时动画结束顺序才等于时间顺序。所以：图层有这类属性变化时整层只用一条链。
 * 4. 一段只有一个 timing-function。多个属性在同一段里缓动不同、或关键帧不对齐导致曲线被切开且无法精确表达时，
 *    把该区间烘焙成若干线性小段。
 * 5. 没有"出现时间"属性：入点之前用 alpha=0（文本、图形）或移出画面（按钮：透明的按钮仍可点击）隐藏，
 *    到入点再显示。
 * 6. 不写 duration：对象在它的 set / then set 链持续期间一直显示，全部链结束时消失；
 *    写了 duration 反而会在动画进行中把它截掉。出点 = 用"保持"段把最长的链补到出点。
 * 7. zIndex 虽然文档写"不可变"，引擎其实把 set 里的 zIndex 写进 CSS 关键帧：带时长的段里按整数逐级变化。
 *    编辑器按定格处理，关键帧处和 alpha 跳变一样用 step-end / 0s 段瞬间切换（不走第 3 点的脚本切换）。
 * 8. BAS 已停止维护，引擎的 bug 不会被修，生成代码时直接绕开（bas.js 本身不改，B 站上跑的就是它）：
 *    描边颜色 0 会被当成"没写描边"→ 纯黑写成 0x000001；按钮 seek 的 time=0 会被当成没写 → 写 1ms；
 *    只写 bvid 的跳转会被当成 seek（引擎只认 av / page）→ 用 bvid 时总是写上 page。
 */
import { HOLD, LINEAR, bezierExtrema, easingEquals, easingToCss, evalEasing, normalizeEasing, subEasing } from '../model/easing';
import { interpolate, valueAt } from '../model/evaluate';
import { PROPS, type PropSpec } from '../model/props';
import type { Danmaku, Easing, Layer, PropState, PropValue, Project } from '../model/types';
import { byteLength, fmtProp, fmtString, fmtTime } from './format';

export interface Diagnostic {
  level: 'error' | 'warn' | 'info';
  message: string;
  layerId?: string;
}

export interface CompileStats {
  bytes: number;
  defs: number;
  chains: number;
  segments: number;
  baked: number;
}

export interface CompileResult {
  code: string;
  diagnostics: Diagnostic[];
  stats: CompileStats;
  /** 实际输出的图层 id */
  emitted: string[];
}

export interface CompileOptions {
  pretty: boolean;
  comments: boolean;
  omitDefaults: boolean;
  bakeStep: number;
  /** 文件头注释里写的工具名，测试时可关掉 */
  header?: boolean;
}

/** 入点之前把按钮移出画面用的 y（百分比） */
export const OFFSCREEN_Y = -10000;

// ---------------------------------------------------------------------------
// 轨道：关键帧 → 分段（piece）。steps 缓动展开成若干定格段，便于统一处理
// ---------------------------------------------------------------------------

interface Piece {
  t0: number;
  t1: number;
  v0: PropValue;
  v1: PropValue;
  ease: Easing; // linear | bezier | hold
}

interface Track {
  spec: PropSpec;
  first: PropValue;
  last: PropValue;
  pieces: Piece[];
}

function lit(spec: PropSpec, v: PropValue): string {
  return fmtProp(spec, v)
    .map((x) => x[1])
    .join(' ');
}

function sameLit(spec: PropSpec, a: PropValue, b: PropValue) {
  return lit(spec, a) === lit(spec, b);
}

/** content / fontSize / 按钮 text：引擎用脚本在"下一段开始时"切换（见文件头第 3 点）。zIndex 不算（第 7 点） */
function scriptStep(spec: PropSpec): boolean {
  return spec.anim === 'step' && !spec.cssStep;
}

/**
 * 引擎切换 content / text / fontSize 时用的是 `valueEnd.content && …`，
 * 空字符串和 0 会被忽略（切不过去）。改成视觉上等价的值：空格、0.001%。
 */
function stepSafe(spec: PropSpec, v: PropValue): PropValue {
  if (spec.anim !== 'step') return v;
  if ((spec.id === 'content' || spec.id === 'text') && v === '') return ' ';
  if (spec.id === 'fontSize' && !(Number(v) > 0)) return 0.001;
  return v;
}

function toTrack(spec: PropSpec, st: PropState | undefined): Track | null {
  const raw = st?.keys;
  if (!raw || raw.length < 2) return null;
  const keys = spec.anim === 'step' ? raw.map((k) => ({ ...k, v: stepSafe(spec, k.v) })) : raw;
  if (keys.every((k) => sameLit(spec, k.v, keys[0].v))) return null;
  const pieces: Piece[] = [];
  for (let i = 0; i + 1 < keys.length; i++) {
    const k0 = keys[i];
    const k1 = keys[i + 1];
    if (k1.t <= k0.t) continue;
    const ease = spec.anim === 'step' ? HOLD : normalizeEasing(k0.ease);
    if (ease.kind === 'steps') {
      const n = Math.max(1, Math.round(ease.n));
      const D = k1.t - k0.t;
      const vals: PropValue[] = [];
      const bounds: number[] = [];
      for (let j = 0; j <= n; j++) bounds.push(Math.round(k0.t + (D * j) / n));
      for (let j = 0; j < n; j++) {
        const mid = (j + 0.5) / n;
        vals.push(interpolate(spec, k0.v, k1.v, evalEasing(ease, mid)));
      }
      for (let j = 0; j < n; j++) {
        if (bounds[j + 1] <= bounds[j]) continue;
        pieces.push({
          t0: bounds[j],
          t1: bounds[j + 1],
          v0: vals[j],
          v1: j + 1 < n ? vals[j + 1] : k1.v,
          ease: HOLD,
        });
      }
    } else {
      pieces.push({ t0: k0.t, t1: k1.t, v0: k0.v, v1: k1.v, ease });
    }
  }
  if (!pieces.length) return null;
  return { spec, first: keys[0].v, last: keys[keys.length - 1].v, pieces };
}

function evalPiece(spec: PropSpec, p: Piece, t: number): PropValue {
  if (p.ease.kind === 'hold') return t >= p.t1 ? p.v1 : p.v0;
  const u = (t - p.t0) / (p.t1 - p.t0);
  return interpolate(spec, p.v0, p.v1, evalEasing(p.ease, u));
}

/** t 时刻（含）之后的值 */
function rightVal(tr: Track, t: number): PropValue {
  const ps = tr.pieces;
  if (t < ps[0].t0) return tr.first;
  let i = ps.length - 1;
  while (i > 0 && ps[i].t0 > t) i--;
  const p = ps[i];
  if (t >= p.t1) return tr.last;
  return evalPiece(tr.spec, p, t);
}

/** t 时刻之前一瞬的值（左极限） */
function leftVal(tr: Track, t: number): PropValue {
  const ps = tr.pieces;
  if (t <= ps[0].t0) return tr.first;
  let i = ps.length - 1;
  while (i > 0 && ps[i].t0 >= t) i--;
  const p = ps[i];
  if (t > p.t1) return tr.last;
  if (t === p.t1) return p.ease.kind === 'hold' ? p.v0 : p.v1;
  return evalPiece(tr.spec, p, t);
}

function pieceCovering(tr: Track, a: number, b: number): Piece | null {
  for (const p of tr.pieces) if (p.t0 <= a && b <= p.t1 && p.t1 > p.t0) return p;
  return null;
}

// ---------------------------------------------------------------------------
// 链构建
// ---------------------------------------------------------------------------

interface Segment {
  dur: number;
  attrs: [string, string][];
  ease: string | null;
}

interface Curve {
  tr: Track;
  piece: Piece;
}

interface ChainInput {
  tracks: Track[];
  /** 入点显示用的属性（文本：alpha；图形/按钮：位置）以及入点时的真实值 */
  reveal: { spec: PropSpec; value: PropValue } | null;
  tin: number;
  tout: number;
  bakeStep: number;
  /** def 里写下的初始状态（属性名 → 字面量） */
  initial: Map<string, string>;
}

function sharedEasing(curves: Curve[], a: number, b: number): Easing | undefined {
  const full = curves.every((c) => c.piece.t0 === a && c.piece.t1 === b);
  const e0 = curves[0].piece.ease;
  if (full && curves.every((c) => easingEquals(c.piece.ease, e0))) return e0;
  if (curves.every((c) => c.piece.ease.kind === 'linear')) return LINEAR;
  const subs = curves.map((c) => {
    const D = c.piece.t1 - c.piece.t0;
    return subEasing(c.piece.ease, (a - c.piece.t0) / D, (b - c.piece.t0) / D);
  });
  if (subs.some((s) => s === null)) return undefined;
  const ref = subs[0]!;
  for (const s of subs) {
    for (let k = 1; k < 16; k++) {
      const u = k / 16;
      if (Math.abs(s!.fn(u) - ref.fn(u)) > 1e-3) return undefined;
    }
  }
  return subs.find((s) => s!.ease)?.ease ?? undefined;
}

function buildChain(inp: ChainInput): { segs: Segment[]; baked: number } {
  const { tracks, reveal, tin, tout } = inp;
  const cur = new Map(inp.initial);
  const segs: Segment[] = [];
  let pendingStep: [string, string][] = [];
  let baked = 0;

  const diff = (values: [PropSpec, PropValue][]): [string, string][] => {
    const out: [string, string][] = [];
    for (const [spec, v] of values) {
      for (const [k, l] of fmtProp(spec, v)) if (cur.get(k) !== l) out.push([k, l]);
    }
    return out;
  };
  const push = (dur: number, attrs: [string, string][], ease: string | null) => {
    if (pendingStep.length) {
      attrs = [...pendingStep, ...attrs];
      pendingStep = [];
    }
    for (const [k, l] of attrs) cur.set(k, l);
    segs.push({ dur, attrs, ease });
  };

  // 入点之前：等待，到入点瞬间显示（step-end：保持原值直到段末跳变）
  if (tin > 0) {
    const r = reveal ? diff([[reveal.spec, reveal.value]]) : [];
    push(tin, r, r.length ? 'step-end' : null);
  }

  // 断点：入点、各段端点、链结束（不超过出点）
  const bp = new Set<number>([tin]);
  let maxEnd = tin;
  for (const tr of tracks) {
    for (const p of tr.pieces) {
      for (const t of [p.t0, p.t1]) if (t > tin && t < tout) bp.add(t);
      maxEnd = Math.max(maxEnd, p.t1);
    }
  }
  if (maxEnd > tin) bp.add(Math.min(maxEnd, tout));
  const B = [...bp].sort((x, y) => x - y);

  for (let j = 0; j + 1 < B.length; j++) {
    const a = B[j];
    const b = B[j + 1];
    const curves: Curve[] = [];
    for (const tr of tracks) {
      const p = pieceCovering(tr, a, b);
      if (!p || p.ease.kind === 'hold' || sameLit(tr.spec, p.v0, p.v1)) continue;
      curves.push({ tr, piece: p });
    }
    const jumpTween: [PropSpec, PropValue][] = [];
    const jumpStep: [PropSpec, PropValue][] = [];
    if (b < tout) {
      for (const tr of tracks) {
        const R = rightVal(tr, b);
        if (!sameLit(tr.spec, leftVal(tr, b), R)) (scriptStep(tr.spec) ? jumpStep : jumpTween).push([tr.spec, R]);
      }
    }

    if (curves.length === 0) {
      const jt = diff(jumpTween);
      push(b - a, jt, jt.length ? 'step-end' : null);
    } else {
      const ease = sharedEasing(curves, a, b);
      if (ease) {
        push(b - a, diff(curves.map((c) => [c.tr.spec, leftVal(c.tr, b)])), easingToCss(ease));
      } else {
        // 均匀采样 + 各曲线的极值点（回弹的波峰波谷），连成线性小段
        const n = Math.max(1, Math.ceil((b - a) / Math.max(1, inp.bakeStep)));
        const ts = new Set<number>();
        for (let i = 1; i < n; i++) ts.add(Math.round(a + ((b - a) * i) / n));
        for (const c of curves) {
          const D = c.piece.t1 - c.piece.t0;
          for (const u of bezierExtrema(c.piece.ease)) {
            const t = Math.round(c.piece.t0 + u * D);
            if (t > a && t < b) ts.add(t);
          }
        }
        const samples = [...ts].filter((t) => t > a && t < b).sort((x, y) => x - y);
        samples.push(b);
        let prev = a;
        for (const t of samples) {
          if (t <= prev) continue;
          const vals = curves.map((c): [PropSpec, PropValue] => [c.tr.spec, t === b ? leftVal(c.tr, b) : rightVal(c.tr, t)]);
          push(t - prev, diff(vals), null);
          baked++;
          prev = t;
        }
      }
      const jt = diff(jumpTween);
      if (jt.length) push(0, jt, null);
    }
    // content 等属性在"下一段开始时"生效，所以挂到下一段上
    const js = diff(jumpStep);
    if (js.length) pendingStep.push(...js);
  }
  if (pendingStep.length) push(0, [], null);

  // 合并连续的空段、去掉末尾空段
  const merged: Segment[] = [];
  for (const s of segs) {
    const last = merged[merged.length - 1];
    if (last && !last.attrs.length && !s.attrs.length) last.dur += s.dur;
    else merged.push({ ...s, ease: s.attrs.length ? s.ease : null });
  }
  while (merged.length && !merged[merged.length - 1].attrs.length) merged.pop();
  return { segs: merged, baked };
}

// ---------------------------------------------------------------------------
// 工程编译
// ---------------------------------------------------------------------------

interface LayerOut {
  layer: Layer;
  lines: string[];
  chains: number;
  segments: number;
  baked: number;
}

function revealSpecOf(layer: Layer): PropSpec {
  // 按钮透明了也能点，所以按钮靠移出画面隐藏；文本和图形用 alpha
  const id = layer.type === 'button' ? 'position' : 'alpha';
  return PROPS[layer.type].find((s) => s.id === id)!;
}

function shouldOmit(spec: PropSpec, key: string, l: string, opts: CompileOptions, layer: Layer): boolean {
  if ((spec.id === 'width' || spec.id === 'height') && Number(l.replace('%', '')) <= 0) return true;
  if ((spec.id === 'viewBox' || spec.id === 'fontFamily') && l === '""') return true;
  // 字号 0 = 不写，用引擎默认的 25px
  if (spec.id === 'fontSize' && !(Number(l.replace('%', '')) > 0)) return true;
  if (!opts.omitDefaults) return false;
  // 描边宽度为 0 时，描边颜色/透明度没有意义
  if ((spec.id === 'borderColor' || spec.id === 'borderAlpha') && !(Number(layer.props.borderWidth?.v) > 0)) return true;
  if (spec.id === 'strokeColor' && !(Number(layer.props.strokeWidth?.v) > 0)) return true;
  if (spec.engineDef === undefined) return false;
  const def = fmtProp(spec, spec.engineDef).find((x) => x[0] === key);
  return !!def && def[1] === l;
}

function compileTarget(layer: Layer): string | null {
  const t = layer.target;
  if (!t) return null;
  switch (t.kind) {
    case 'seek':
      // 引擎把 time=0 当成没写，点了没反应（见文件头第 8 点）：跳到开头写 1ms
      return `seek { time = ${fmtTime(Math.max(1, Math.round(t.time)))} }`;
    case 'av': {
      const parts: string[] = [];
      if (t.bvid) parts.push(`bvid = ${fmtString(t.bvid)}`);
      else if (t.av) parts.push(`av = ${Math.round(t.av)}`);
      // 只写 bvid 会被引擎当成 seek（见文件头第 8 点），所以用 bvid 时总是写上 page
      if (t.bvid || (t.page && t.page > 1)) parts.push(`page = ${Math.max(1, Math.round(t.page || 1))}`);
      if (t.time > 0) parts.push(`time = ${fmtTime(t.time)}`);
      return `av { ${parts.join(' ')} }`;
    }
    case 'bangumi': {
      const parts = [`seasonId = ${Math.round(t.seasonId) || 0}`, `episodeId = ${Math.round(t.episodeId) || 0}`];
      if (t.time > 0) parts.push(`time = ${fmtTime(t.time)}`);
      return `bangumi { ${parts.join(' ')} }`;
    }
  }
}

function compileLayer(layer: Layer, parentName: string | null, opts: CompileOptions, diags: Diagnostic[]): LayerOut {
  const specs = PROPS[layer.type];
  const tin = Math.max(0, Math.round(layer.inPoint));
  const tout = Math.max(tin + 1, Math.round(layer.outPoint));
  const reveal = revealSpecOf(layer);

  const tracks: Track[] = [];
  for (const s of specs) {
    if (!s.anim) continue;
    const tr = toTrack(s, layer.props[s.id]);
    if (tr) tracks.push(tr);
  }
  const trackOf = (id: string) => tracks.find((t) => t.spec.id === id);
  const valueAtIn = (s: PropSpec): PropValue => {
    const tr = trackOf(s.id);
    if (tr) return rightVal(tr, tin);
    const st = layer.props[s.id];
    return st ? valueAt(st, s, tin) : s.def;
  };

  // ---- def ----
  const attrs: [string, string][] = [];
  const initial = new Map<string, string>();
  for (const s of specs) {
    let v = valueAtIn(s);
    if (tin > 0 && s === reveal) v = s.id === 'alpha' ? 0 : [(v as [number, number])[0], OFFSCREEN_Y];
    // 描边颜色为 0 时引擎不画描边（见文件头第 8 点）：纯黑写成 0x000001，看起来一样
    if (s.id === 'strokeColor' && (Number(v) & 0xffffff) === 0) v = 1;
    for (const [k, l] of fmtProp(s, v)) {
      initial.set(k, l);
      if (!shouldOmit(s, k, l, opts, layer)) attrs.push([k, l]);
    }
  }
  if (layer.type === 'path' && String(layer.props.viewBox.v).trim() && !(Number(layer.props.width.v) > 0) && !(Number(layer.props.height.v) > 0)) {
    diags.push({
      level: 'warn',
      layerId: layer.id,
      message: `图形“${layer.name}”没有设置宽度/高度，会按 viewBox 的像素尺寸显示，在不同大小的播放器里比例会变`,
    });
  }
  if (parentName) attrs.push(['parent', fmtString(parentName)]);
  if (layer.type === 'button') {
    const tg = compileTarget(layer);
    if (tg) attrs.push(['target', tg]);
  }

  // ---- set 链 ----
  // 有 content/fontSize/text 变化时整层单链（见文件头第 3 点），否则按并联分组各走一条链
  const hasStep = tracks.some((t) => scriptStep(t.spec));
  const revealCat = reveal.cat ?? reveal.id;
  const groups: { cat: string; tracks: Track[] }[] = [];
  if (hasStep) groups.push({ cat: '*', tracks });
  else {
    const byCat = new Map<string, Track[]>();
    for (const tr of tracks) {
      const c = tr.spec.cat ?? tr.spec.id;
      if (!byCat.has(c)) byCat.set(c, []);
      byCat.get(c)!.push(tr);
    }
    if (tin > 0 && !byCat.has(revealCat)) byCat.set(revealCat, []);
    for (const [cat, g] of byCat) groups.push({ cat, tracks: g });
  }

  const chains: Segment[][] = [];
  let baked = 0;
  for (const g of groups) {
    const includesReveal = g.cat === '*' || g.cat === revealCat;
    const res = buildChain({
      tracks: g.tracks,
      reveal: tin > 0 && includesReveal ? { spec: reveal, value: valueAtIn(reveal) } : null,
      tin,
      tout,
      bakeStep: opts.bakeStep,
      initial,
    });
    baked += res.baked;
    if (res.segs.length) chains.push(res.segs);
  }

  // ---- 生命周期（见文件头第 6 点）：把最长的链用空的"保持"段补到出点；一条链都没有就建一条 ----
  const chainLen = (segs: Segment[]) => segs.reduce((sum, x) => sum + x.dur, 0);
  if (!chains.length) chains.push([{ dur: tout, attrs: [], ease: null }]);
  else {
    let li = 0;
    for (let i = 1; i < chains.length; i++) if (chainLen(chains[i]) > chainLen(chains[li])) li = i;
    const rest = tout - chainLen(chains[li]);
    if (rest > 0) chains[li].push({ dur: rest, attrs: [], ease: null });
  }

  // ---- 输出文本 ----
  const n = layer.name;
  const lines: string[] = [];
  if (opts.pretty) {
    if (opts.comments) {
      const desc = [layer.isNull ? '空对象' : '', layer.note].filter(Boolean).join(' · ');
      lines.push(`// ${n}${desc ? '：' + desc.replace(/[\r\n]+/g, ' ') : ''}  [${fmtTime(tin)} → ${fmtTime(tout)}]`);
    }
    lines.push(`def ${layer.type} ${n} {`);
    for (const [k, l] of attrs) lines.push(`    ${k} = ${l}`);
    lines.push('}');
  } else {
    lines.push(`def ${layer.type} ${n}{${attrs.map(([k, l]) => `${k}=${l}`).join(' ')}}`);
  }
  let segCount = 0;
  for (const segs of chains) {
    segCount += segs.length;
    const parts = segs.map((s, i) => {
      const body = opts.pretty
        ? s.attrs.length
          ? `{ ${s.attrs.map(([k, l]) => `${k} = ${l}`).join(' ')} }`
          : '{}'
        : `{${s.attrs.map(([k, l]) => `${k}=${l}`).join(' ')}}`;
      const tail = fmtTime(s.dur) + (s.ease ? (opts.pretty ? `, "${s.ease}"` : `,"${s.ease}"`) : '');
      const head = i === 0 ? 'set' : 'then set';
      return opts.pretty ? `${head} ${n} ${body} ${tail}` : `${head} ${n}${body}${tail}`;
    });
    if (opts.pretty) lines.push(...parts);
    else lines.push(parts.join(' '));
  }
  if (layer.type === 'button' && Number(layer.props.scale.v) !== 1 && chains.length > 0) {
    // 引擎给按钮生成的动画关键帧只有 translate，动画一开始 scale 就丢了
    diags.push({
      level: 'warn',
      layerId: layer.id,
      message: `按钮“${n}”有位置动画或入点，引擎会在动画期间丢掉它的缩放（${layer.props.scale.v}），建议改用字号控制大小`,
    });
  }
  if (baked > 0) {
    diags.push({
      level: 'info',
      layerId: layer.id,
      message: `“${n}”有 ${baked} 段曲线无法用单个缓动精确表达（属性关键帧不对齐且缓动不同），已按 ${opts.bakeStep}ms 烘焙`,
    });
  }
  return { layer, lines, chains: chains.length, segments: segCount, baked };
}

/** 计算每个图层实际生效的父级（剔除不存在、非文本、成环、被隐藏的父级） */
function resolveParents(layers: Layer[], diags: Diagnostic[]): Map<string, Layer | null> {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const out = new Map<string, Layer | null>();
  for (const l of layers) {
    if (!l.parentId) {
      out.set(l.id, null);
      continue;
    }
    const p = byId.get(l.parentId);
    if (!p) {
      out.set(l.id, null);
      continue;
    }
    if (p.type !== 'text') {
      diags.push({ level: 'error', layerId: l.id, message: `“${l.name}”的父级“${p.name}”不是文本图层，BAS 只支持文本作父级，已忽略父级` });
      out.set(l.id, null);
      continue;
    }
    // 成环检测
    let q: Layer | undefined = p;
    const seen = new Set([l.id]);
    let cyclic = false;
    while (q) {
      if (seen.has(q.id)) {
        cyclic = true;
        break;
      }
      seen.add(q.id);
      q = q.parentId ? byId.get(q.parentId) : undefined;
    }
    if (cyclic) {
      diags.push({ level: 'error', layerId: l.id, message: `“${l.name}”的父级关系成环，已忽略父级` });
      out.set(l.id, null);
      continue;
    }
    out.set(l.id, p);
  }
  return out;
}

export interface CompileSettings extends CompileOptions {
  /** 写在代码第一行注释里的标题 */
  title?: string;
  sizeLimitKB: number;
}

export function exportOptions(project: Project): CompileSettings {
  return {
    pretty: project.export.pretty,
    comments: project.export.comments,
    omitDefaults: project.export.omitDefaults,
    bakeStep: Math.max(10, project.export.bakeStep || 50),
    header: true,
    sizeLimitKB: project.export.sizeLimitKB,
  };
}

/** 编译一组图层（一条弹幕）的代码 */
export function compileLayers(layers: Layer[], settings: CompileSettings): CompileResult {
  const opts: CompileSettings = { ...settings, bakeStep: Math.max(10, settings.bakeStep || 50) };
  const diags: Diagnostic[] = [];
  const parents = resolveParents(layers, diags);

  // 祖先全部启用才输出（父级隐藏时子级在引擎里也不会显示）
  const isShown = (l: Layer): boolean => {
    if (!l.enabled) return false;
    const p = parents.get(l.id);
    return p ? isShown(p) : true;
  };

  const outs: LayerOut[] = [];
  // 下标 0 是最上层，BAS 里后定义的在上层，所以倒序输出
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (!isShown(l)) {
      if (l.enabled) diags.push({ level: 'warn', layerId: l.id, message: `“${l.name}”的父级被隐藏，子级也不会显示` });
      continue;
    }
    const p = parents.get(l.id) ?? null;
    if (p) {
      const rx = l.props.rotateX;
      const ry = l.props.rotateY;
      const hasRot = [rx, ry].some((st) => st && (st.keys?.length || (typeof st.v === 'number' && st.v !== 0)));
      if (hasRot) diags.push({ level: 'info', layerId: l.id, message: `“${l.name}”作为子级时 rotateX/rotateY 没有透视效果` });
    }
    if (l.type === 'text') {
      const hasChildren = layers.some((c) => c.parentId === l.id && c.enabled);
      const ck = l.props.content?.keys;
      if (hasChildren && ck && ck.length > 1 && ck.some((k) => k.v !== ck[0].v)) {
        diags.push({ level: 'warn', layerId: l.id, message: `“${l.name}”有子级，切换它的文本内容会把子级一并清掉（引擎限制）` });
      }
    }
    outs.push(compileLayer(l, p ? p.name : null, opts, diags));
  }

  const blocks: string[] = [];
  if (opts.pretty && opts.comments && opts.header) {
    blocks.push(`// ${(opts.title ?? '').replace(/[\r\n]+/g, ' ')}${opts.title ? ' · ' : ''}BAS Studio 生成`);
  }
  for (const o of outs) blocks.push(o.lines.join('\n'));
  const code = blocks.join(opts.pretty ? '\n\n' : '\n') + '\n';

  const stats: CompileStats = {
    bytes: byteLength(code),
    defs: outs.length,
    chains: outs.reduce((sum, o) => sum + o.chains, 0),
    segments: outs.reduce((sum, o) => sum + o.segments, 0),
    baked: outs.reduce((sum, o) => sum + o.baked, 0),
  };
  if (stats.bytes > opts.sizeLimitKB * 1024) {
    diags.push({
      level: 'warn',
      message: `代码 ${(stats.bytes / 1024).toFixed(1)}KB，超过设置的单条上限 ${opts.sizeLimitKB}KB，需要拆成多条发送`,
    });
  }
  return { code, diagnostics: diags, stats, emitted: outs.map((o) => o.layer.id) };
}

/** 编译工程里的一条弹幕 */
export function compileDanmaku(project: Project, dm: Danmaku, override?: Partial<CompileSettings>): CompileResult {
  return compileLayers(dm.layers, {
    ...exportOptions(project),
    title: `${dm.name} · 出现时间 ${dm.start}ms`,
    ...override,
  });
}
