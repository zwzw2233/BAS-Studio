import { bezier, LINEAR } from './easing';
import { uid } from './project';
import { getSpec } from './props';
import type { Easing, Keyframe, Layer, PropValue, Vec2 } from './types';

export type Phase = 'in' | 'out' | 'both';
export const motions = {
  fade: { label: '淡化', prop: 'alpha' },
  rise: { label: '上浮', prop: 'position' },
  slide: { label: '右移', prop: 'position' },
  pop: { label: '弹性缩放', prop: 'scale' },
} as const;
export type Motion = keyof typeof motions;

function endpoint(kind: Motion, value: PropValue, exit: boolean): PropValue {
  const [x, y] = Array.isArray(value) ? value : [0, 0];
  switch (kind) {
    case 'fade': return 0;
    case 'rise': return [x, y + (exit ? -8 : 8)];
    case 'slide': return [x + (exit ? 12 : -12), y];
    case 'pop': return Number(value) * 0.65;
  }
}

function key(t: number, v: PropValue, ease: Easing = LINEAR): Keyframe {
  return { id: uid('K'), t, v: Array.isArray(v) ? [...v] as Vec2 : v, ease };
}

/** 只写入原动画两端的空白区间，不覆盖已有的帧或有插值的时间段。 */
export function makeMotion(layer: Layer, kind: Motion, phase: Phase, duration: number) {
  const prop = motions[kind].prop;
  const st = layer.props[prop];
  const start = layer.inPoint;
  const end = layer.outPoint;
  const max = Math.floor((end - start) / (phase === 'both' ? 2 : 1));
  const length = Math.min(Math.round(duration), max);
  if (layer.locked || !st || !Number.isFinite(length) || length < 1 || getSpec(layer.type, prop)?.anim !== 'tween') return null;
  const keys = [...(st.keys ?? [])];
  const first = keys[0];
  const last = keys[keys.length - 1];
  const enter = phase !== 'out';
  const exit = phase !== 'in';
  if (enter && first && first.t < start + length) return null;
  if (exit && last && last.t > end - length) return null;
  const easeIn = kind === 'pop' ? bezier(0.24, 1.58, 0.44, 1) : bezier(0.2, 0.6, 0.3, 1);
  const easeOut = kind === 'pop' ? bezier(0.56, 0, 0.76, -0.58) : bezier(0.7, 0, 0.8, 0.4);
  if (enter) {
    const v = first?.v ?? st.v;
    if (first?.t !== start + length) keys.unshift(key(start + length, v));
    keys.unshift(key(start, endpoint(kind, v, false), easeIn));
  }
  if (exit) {
    const v = last?.v ?? st.v;
    const tail = keys[keys.length - 1];
    if (tail?.t === end - length) keys[keys.length - 1] = { ...tail, ease: easeOut };
    else keys.push(key(end - length, v, easeOut));
    keys.push(key(end, endpoint(kind, v, true)));
  }
  return { prop, keys, length };
}
