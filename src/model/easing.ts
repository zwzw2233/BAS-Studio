import type { Easing, StepPos } from './types';

export const LINEAR: Easing = { kind: 'linear' };
export const HOLD: Easing = { kind: 'hold' };

export const bezier = (x1: number, y1: number, x2: number, y2: number): Easing => ({
  kind: 'bezier',
  x1,
  y1,
  x2,
  y2,
});

/** CSS 具名缓动对应的贝塞尔参数 */
export const CSS_NAMED: Record<string, [number, number, number, number]> = {
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

export interface EasingPreset {
  id: string;
  label: string;
  ease: Easing;
}

/** 编辑器里提供的预设（AE 的"缓动"= 33% 影响的贝塞尔） */
export const EASING_PRESETS: EasingPreset[] = [
  { id: 'linear', label: '线性', ease: LINEAR },
  { id: 'easy', label: '缓入缓出（AE 缓动）', ease: bezier(0.33, 0, 0.67, 1) },
  { id: 'ease-in', label: '缓入 ease-in', ease: bezier(0.42, 0, 1, 1) },
  { id: 'ease-out', label: '缓出 ease-out', ease: bezier(0, 0, 0.58, 1) },
  { id: 'ease-in-out', label: '缓入缓出 ease-in-out', ease: bezier(0.42, 0, 0.58, 1) },
  { id: 'ease', label: 'CSS ease', ease: bezier(0.25, 0.1, 0.25, 1) },
  { id: 'strong', label: '强缓入缓出', ease: bezier(0.7, 0, 0.3, 1) },
  { id: 'back-out', label: '回弹（出）', ease: bezier(0.34, 1.56, 0.64, 1) },
  { id: 'back-in', label: '回拉（入）', ease: bezier(0.36, 0, 0.66, -0.56) },
  { id: 'hold', label: '定格', ease: HOLD },
];

export function easingEquals(a: Easing, b: Easing, eps = 1e-9): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'bezier' && b.kind === 'bezier') {
    return (
      Math.abs(a.x1 - b.x1) < eps &&
      Math.abs(a.y1 - b.y1) < eps &&
      Math.abs(a.x2 - b.x2) < eps &&
      Math.abs(a.y2 - b.y2) < eps
    );
  }
  if (a.kind === 'steps' && b.kind === 'steps') return a.n === b.n && a.pos === b.pos;
  return true;
}

/** 贝塞尔是否等价于线性 */
function bezierIsLinear(e: Extract<Easing, { kind: 'bezier' }>, eps = 1e-9) {
  return Math.abs(e.x1 - e.y1) < eps && Math.abs(e.x2 - e.y2) < eps;
}

export function normalizeEasing(e: Easing): Easing {
  if (e.kind === 'bezier' && bezierIsLinear(e)) return LINEAR;
  return e;
}

// ---------------------------------------------------------------------------
// 求值
// ---------------------------------------------------------------------------

function bz(t: number, p1: number, p2: number) {
  // 三次贝塞尔（端点 0 与 1）
  const mt = 1 - t;
  return 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t;
}
function bzd(t: number, p1: number, p2: number) {
  const mt = 1 - t;
  return 3 * mt * mt * p1 + 6 * mt * t * (p2 - p1) + 3 * t * t * (1 - p2);
}

/** 求贝塞尔曲线参数 s 使 x(s) = x */
export function solveBezierX(x: number, x1: number, x2: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let t = x;
  for (let i = 0; i < 8; i++) {
    const err = bz(t, x1, x2) - x;
    if (Math.abs(err) < 1e-12) return t;
    const d = bzd(t, x1, x2);
    if (Math.abs(d) < 1e-9) break;
    t -= err / d;
  }
  let lo = 0;
  let hi = 1;
  t = x;
  for (let i = 0; i < 60; i++) {
    const v = bz(t, x1, x2);
    if (Math.abs(v - x) < 1e-12) break;
    if (v < x) lo = t;
    else hi = t;
    t = (lo + hi) / 2;
  }
  return t;
}

/**
 * 贝塞尔缓动的进度极值点（回弹曲线的波峰/波谷），返回所在的局部时间 u（0..1）。
 * 烘焙时把它们加入采样点，折线就不会削掉峰值。
 */
export function bezierExtrema(e: Easing): number[] {
  if (e.kind !== 'bezier') return [];
  const A = e.y1;
  const B = e.y2 - e.y1;
  const C = 1 - e.y2;
  const a2 = A - 2 * B + C;
  const a1 = 2 * (B - A);
  const a0 = A;
  const roots: number[] = [];
  if (Math.abs(a2) < 1e-12) {
    if (Math.abs(a1) > 1e-12) roots.push(-a0 / a1);
  } else {
    const disc = a1 * a1 - 4 * a2 * a0;
    if (disc >= 0) {
      const r = Math.sqrt(disc);
      roots.push((-a1 + r) / (2 * a2), (-a1 - r) / (2 * a2));
    }
  }
  return roots.filter((s) => s > 1e-6 && s < 1 - 1e-6).map((s) => bz(s, e.x1, e.x2));
}

export function evalBezier(u: number, x1: number, y1: number, x2: number, y2: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  return bz(solveBezierX(u, x1, x2), y1, y2);
}

/** 按 CSS 规范计算 steps() 的输出 */
export function evalSteps(u: number, n: number, pos: StepPos): number {
  let step = Math.floor(u * n);
  if (pos === 'jump-start' || pos === 'jump-both') step += 1;
  if (u >= 0 && step < 0) step = 0;
  const jumps = pos === 'jump-none' ? n - 1 : pos === 'jump-both' ? n + 1 : n;
  if (jumps <= 0) return u >= 1 ? 1 : 0;
  if (u <= 1 && step > jumps) step = jumps;
  return step / jumps;
}

/** 缓动函数：输入 0..1 的局部时间，输出进度（可超出 0..1） */
export function evalEasing(e: Easing, u: number): number {
  switch (e.kind) {
    case 'linear':
      return Math.min(1, Math.max(0, u));
    case 'hold':
      return u >= 1 ? 1 : 0;
    case 'bezier':
      return evalBezier(u, e.x1, e.y1, e.x2, e.y2);
    case 'steps':
      return evalSteps(Math.min(1, Math.max(0, u)), Math.max(1, Math.round(e.n)), e.pos);
  }
}

// ---------------------------------------------------------------------------
// CSS 序列化 / 解析
// ---------------------------------------------------------------------------

function num(v: number) {
  const r = Math.round(v * 1e4) / 1e4;
  return String(Object.is(r, -0) ? 0 : r);
}

/** 转成 BAS set 语句里的 timing-function 字符串；linear 返回 null（默认值，可省略） */
export function easingToCss(e: Easing): string | null {
  const n = normalizeEasing(e);
  switch (n.kind) {
    case 'linear':
      return null;
    case 'hold':
      return 'step-end';
    case 'bezier': {
      for (const [name, p] of Object.entries(CSS_NAMED)) {
        if (easingEquals(n, bezier(p[0], p[1], p[2], p[3]), 5e-5)) return name;
      }
      return `cubic-bezier(${num(n.x1)},${num(n.y1)},${num(n.x2)},${num(n.y2)})`;
    }
    case 'steps': {
      const pos = n.pos === 'jump-start' ? 'start' : n.pos === 'jump-end' ? 'end' : n.pos;
      return `steps(${Math.max(1, Math.round(n.n))},${pos})`;
    }
  }
}

/**
 * 解析 timing-function 字符串。无效值返回 null
 * （CSS 中无效值会让整条 animation-timing-function 失效并回落到 ease）。
 */
export function parseCssEasing(src: string | undefined | null): Easing | null {
  if (src == null) return LINEAR;
  const s = src.trim().toLowerCase();
  if (s === '' || s === 'linear') return LINEAR;
  if (s in CSS_NAMED) {
    const p = CSS_NAMED[s];
    return bezier(p[0], p[1], p[2], p[3]);
  }
  if (s === 'step-end') return HOLD;
  if (s === 'step-start') return { kind: 'steps', n: 1, pos: 'jump-start' };
  let m = s.match(/^cubic-bezier\(\s*([^,]+),([^,]+),([^,]+),([^)]+)\)$/);
  if (m) {
    const v = m.slice(1, 5).map((x) => Number(x.trim()));
    if (v.some((x) => !Number.isFinite(x))) return null;
    if (v[0] < 0 || v[0] > 1 || v[2] < 0 || v[2] > 1) return null;
    return normalizeEasing(bezier(v[0], v[1], v[2], v[3]));
  }
  m = s.match(/^steps\(\s*(\d+)\s*(?:,\s*([a-z-]+)\s*)?\)$/);
  if (m) {
    const n = Number(m[1]);
    const raw = m[2] ?? 'end';
    const pos: StepPos | null =
      raw === 'start' || raw === 'jump-start'
        ? 'jump-start'
        : raw === 'end' || raw === 'jump-end'
          ? 'jump-end'
          : raw === 'jump-none'
            ? 'jump-none'
            : raw === 'jump-both'
              ? 'jump-both'
              : null;
    if (!pos || n < 1 || (pos === 'jump-none' && n < 2)) return null;
    if (n === 1 && pos === 'jump-end') return HOLD;
    return { kind: 'steps', n, pos };
  }
  return null;
}

// ---------------------------------------------------------------------------
// 子区间：把缓动曲线截取 [u0,u1] 一段并归一化
// ---------------------------------------------------------------------------

type Pt = [number, number];
const lerpPt = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** de Casteljau：取参数区间 [s0,s1] 的子曲线控制点 */
function subCurve(p: Pt[], s0: number, s1: number): Pt[] {
  const split = (q: Pt[], s: number): [Pt[], Pt[]] => {
    const a = lerpPt(q[0], q[1], s);
    const b = lerpPt(q[1], q[2], s);
    const c = lerpPt(q[2], q[3], s);
    const d = lerpPt(a, b, s);
    const e = lerpPt(b, c, s);
    const f = lerpPt(d, e, s);
    return [
      [q[0], a, d, f],
      [f, e, c, q[3]],
    ];
  };
  const right = split(p, s0)[1];
  const s = s0 >= 1 ? 0 : (s1 - s0) / (1 - s0);
  return split(right, s)[0];
}

export interface SubEasing {
  /** 能精确表达时给出缓动，否则为 null */
  ease: Easing | null;
  /** 归一化后的进度函数（用于比较不同属性的曲线是否一致） */
  fn: (u: number) => number;
}

/**
 * 截取缓动在 [u0,u1] 内的部分并归一化到 0..1。
 * 端点进度相同（例如回弹曲线恰好回到原值）时无法归一化，返回 null。
 */
export function subEasing(e: Easing, u0: number, u1: number): SubEasing | null {
  if (u0 <= 1e-9 && u1 >= 1 - 1e-9) return { ease: e, fn: (u) => evalEasing(e, u) };
  const p0 = evalEasing(e, u0);
  const p1 = evalEasing(e, u1);
  if (Math.abs(p1 - p0) < 1e-9) return null;
  const fn = (u: number) => (evalEasing(e, u0 + (u1 - u0) * u) - p0) / (p1 - p0);
  const n = normalizeEasing(e);
  if (n.kind === 'linear') return { ease: LINEAR, fn };
  if (n.kind !== 'bezier') return { ease: null, fn };
  const s0 = solveBezierX(u0, n.x1, n.x2);
  const s1 = solveBezierX(u1, n.x1, n.x2);
  const c = subCurve(
    [
      [0, 0],
      [n.x1, n.y1],
      [n.x2, n.y2],
      [1, 1],
    ],
    s0,
    s1,
  );
  const dx = c[3][0] - c[0][0];
  const dy = c[3][1] - c[0][1];
  if (Math.abs(dx) < 1e-12 || Math.abs(dy) < 1e-12) return { ease: null, fn };
  const nx1 = (c[1][0] - c[0][0]) / dx;
  const ny1 = (c[1][1] - c[0][1]) / dy;
  const nx2 = (c[2][0] - c[0][0]) / dx;
  const ny2 = (c[2][1] - c[0][1]) / dy;
  const ok = nx1 >= -1e-9 && nx1 <= 1 + 1e-9 && nx2 >= -1e-9 && nx2 <= 1 + 1e-9;
  const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  return { ease: ok ? normalizeEasing(bezier(clamp01(nx1), ny1, clamp01(nx2), ny2)) : null, fn };
}

export function easingLabel(e: Easing): string {
  const n = normalizeEasing(e);
  for (const p of EASING_PRESETS) if (easingEquals(n, p.ease, 1e-4)) return p.label;
  if (n.kind === 'bezier') return `贝塞尔 ${easingToCss(n)}`;
  if (n.kind === 'steps') return `步进 ${easingToCss(n)}`;
  return n.kind;
}
