import { evalEasing } from './easing';
import type { PropSpec } from './props';
import type { Keyframe, Ms, PropState, PropValue, Vec2 } from './types';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function lerp(a: number, b: number, p: number) {
  return a + (b - a) * p;
}

/** 按 CSS 的方式在 sRGB 里逐通道插值（超出范围截断） */
export function lerpColor(a: number, b: number, p: number): number {
  const ch = (c: number, s: number) => (c >> s) & 0xff;
  let out = 0;
  for (const s of [16, 8, 0]) {
    const v = clamp(Math.round(lerp(ch(a, s), ch(b, s), p)), 0, 255);
    out |= v << s;
  }
  return out >>> 0;
}

export function interpolate(spec: PropSpec, a: PropValue, b: PropValue, p: number): PropValue {
  if (spec.anim !== 'tween') return p >= 1 ? b : a;
  switch (spec.kind) {
    case 'color':
      return lerpColor(a as number, b as number, p);
    case 'vec2':
    case 'vec2percent': {
      const va = a as Vec2;
      const vb = b as Vec2;
      return [lerp(va[0], vb[0], p), lerp(va[1], vb[1], p)];
    }
    case 'number':
    case 'percent':
      return lerp(a as number, b as number, p);
    default:
      return p >= 1 ? b : a;
  }
}

/** 关键帧按时间排序后，找出 t 所在的段 */
export function findSegment(keys: Keyframe[], t: Ms): number {
  // 返回 i 使 keys[i].t <= t < keys[i+1].t；t 在首帧之前返回 -1，末帧及之后返回 keys.length-1
  let lo = 0;
  let hi = keys.length - 1;
  if (t < keys[0].t) return -1;
  if (t >= keys[hi].t) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (keys[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** 属性在时间 t 的取值（关键帧之间按缓动插值，之外保持首/末帧） */
export function valueAt(state: PropState, spec: PropSpec, t: Ms): PropValue {
  const keys = state.keys;
  if (!keys || keys.length === 0) return state.v;
  if (keys.length === 1) return keys[0].v;
  const i = findSegment(keys, t);
  if (i < 0) return keys[0].v;
  if (i >= keys.length - 1) return keys[keys.length - 1].v;
  const k0 = keys[i];
  const k1 = keys[i + 1];
  if (spec.anim !== 'tween' || k0.ease.kind === 'hold') return k0.v;
  const u = (t - k0.t) / (k1.t - k0.t);
  return interpolate(spec, k0.v, k1.v, evalEasing(k0.ease, u));
}

export function isAnimated(state: PropState | undefined): boolean {
  return !!state && !!state.keys && state.keys.length > 0;
}

export function sameValue(a: PropValue, b: PropValue, eps = 1e-9): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps;
  }
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < eps;
  return a === b;
}
