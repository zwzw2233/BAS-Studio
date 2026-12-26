/**
 * 随机工程 → 编译 → 官方引擎解析/预处理 → 逐时刻比对模型。
 * 固定随机种子，失败时可以复现。
 */
import { describe, expect, it } from 'vitest';
import { OFFSCREEN_Y } from '../src/bas/compile';
import { importFromDm } from '../src/bas/import';
import { valueAt } from '../src/model/evaluate';
import { createLayer, uid } from '../src/model/project';
import { compileScene, scene, type Scene } from './helpers/scene';
import { PROPS } from '../src/model/props';
import type { Easing, Keyframe, Layer, PropValue, Vec2 } from '../src/model/types';
import { engineEncode, engineParse, simulate } from './helpers/engine';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomProject(seed: number): Scene {
  const r = rng(seed);
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const easings: Easing[] = [
    { kind: 'linear' },
    { kind: 'linear' },
    { kind: 'hold' },
    { kind: 'bezier', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
    { kind: 'bezier', x1: 0.33, y1: 0, x2: 0.67, y2: 1 },
    { kind: 'bezier', x1: 0.34, y1: 1.56, x2: 0.64, y2: 1 },
    { kind: 'steps', n: int(2, 5), pos: pick(['jump-start', 'jump-end', 'jump-none', 'jump-both'] as const) },
  ];
  const p = scene();
  const n = int(1, 4);
  for (let i = 0; i < n; i++) {
    const type = pick(['text', 'text', 'text', 'path', 'button'] as const);
    const l = createLayer(type, p.layers, 8000);
    l.name = `L${i}`;
    l.inPoint = r() < 0.5 ? 0 : int(1, 40) * 50;
    l.outPoint = l.inPoint + int(4, 120) * 50;
    for (const spec of PROPS[type]) {
      if (!spec.anim || r() < 0.45) continue;
      const k = int(2, 5);
      const times = new Set<number>();
      while (times.size < k) times.add(int(0, 160) * 50 + (r() < 0.2 ? int(1, 49) : 0));
      const keys: Keyframe[] = [...times]
        .sort((a, b) => a - b)
        .map((t) => {
          let v: PropValue;
          switch (spec.kind) {
            case 'vec2percent':
              v = [int(-20, 120), int(-20, 120)] as Vec2;
              break;
            case 'color':
              v = int(0, 0xffffff);
              break;
            case 'percent':
              v = int(2, 12);
              break;
            case 'text':
            case 'string':
              v = pick(['A', 'B', 'C D', '你好', 'x"y', '']);
              break;
            default:
              v = spec.id === 'alpha' ? int(0, 10) / 10 : spec.id === 'scale' ? int(2, 30) / 10 : int(-360, 360);
          }
          return { id: uid('K'), t, v, ease: pick(easings) };
        });
      l.props[spec.id].keys = keys;
    }
    p.layers.push(l);
  }
  // 随机父子（只挂到文本上）
  for (const l of p.layers) {
    const cands = p.layers.filter((x) => x !== l && x.type === 'text' && !x.parentId);
    if (cands.length && r() < 0.25 && !p.layers.some((x) => x.parentId === l.id)) l.parentId = pick(cands).id;
  }
  return p;
}

function check(p: Scene, seed: number) {
  const res = compileScene(p, { bakeStep: 20 });
  const parsed = engineParse(res.code);
  if (!parsed.ok) throw new Error(`seed ${seed}: ${parsed.error}\n${res.code}`);
  const dm = parsed.dm;
  const issues: string[] = [];
  // 子级画在父级里面：实际显示到自己和所有祖先出点中最早的那个
  const byId = new Map((p.layers as Layer[]).map((l) => [l.id, l]));
  const effOut = (l: Layer): number => {
    const par = l.parentId ? byId.get(l.parentId) : undefined;
    return par && par.type === 'text' ? Math.min(l.outPoint, effOut(par)) : l.outPoint;
  };
  for (const l of p.layers as Layer[]) {
    if (!res.emitted.includes(l.id)) continue;
    let items = 0;
    for (const s of dm.sets) for (const it of s.items ?? [s]) if (it.targetName === l.name) items++;
    if (dm.def2set[l.name].length !== items) issues.push(`${l.name}: 引擎丢弃了冲突的动画组`);
    const out = effOut(l);
    for (let t = 1; t < l.outPoint + 150; t += 13) {
      const s = simulate(dm, l.name, t);
      if (s.present !== t < out) issues.push(`${l.name}@${t}: present ${s.present}`);
      if (!s.present) continue;
      const before = t < l.inPoint;
      const v = (id: string) => valueAt(l.props[id], PROPS[l.type].find((x) => x.id === id)!, t);
      // 跳变时刻附近（定格/步进/内容切换）允许 1 帧的边界差异：只在离任何关键帧 >= 3ms 的时刻比较
      const nearKey = Object.values(l.props).some((st) => st.keys?.some((k) => Math.abs(k.t - t) < 3));
      const nearStep = Object.values(l.props).some((st) =>
        st.keys?.some((k, i) => k.ease.kind === 'steps' && st.keys![i + 1] && t >= k.t && t <= st.keys![i + 1].t),
      );
      if (nearKey) continue;
      // 烘焙段的误差与局部运动速度成正比：容差 = 固定值 + 前后 10ms 内变化量的一半
      const vAt = (id: string, tt: number) => valueAt(l.props[id], PROPS[l.type].find((x) => x.id === id)!, tt);
      const local = (id: string, i = -1) => {
        const pick = (x: PropValue) => (i < 0 ? (x as number) : (x as Vec2)[i]);
        return Math.abs(pick(vAt(id, t + 10)) - pick(vAt(id, t - 10))) / 2;
      };
      if (l.type !== 'button' || !before) {
        // 文本、图形入点前 alpha=0；按钮入点前移出画面（alpha 不变）
        const a = before ? 0 : (v('alpha') as number);
        if (Math.abs(s.alpha - a) > 0.02 + (before ? 0 : local('alpha')) && !nearStep) issues.push(`${l.name}@${t}: alpha ${s.alpha} vs ${a}`);
      }
      // zIndex：定格，引擎按整数插值也不能在段内逐级变化
      if (!before && s.zIndex !== v('zIndex')) issues.push(`${l.name}@${t}: zIndex ${s.zIndex} vs ${v('zIndex')}`);
      if (l.type === 'text') {
        if (before) continue;
        // 空文字在 BAS 里切不过去，编译器会换成空格（视觉等价）
        if (s.content !== engineEncode(String(v('content')) || ' ') && !(v('content') === '' && s.content === '')) issues.push(`${l.name}@${t}: content ${s.content} vs ${v('content')}`);
        if (Math.abs(s.fontSize - (v('fontSize') as number)) > 1e-3) issues.push(`${l.name}@${t}: fontSize`);
        if (nearStep) continue;
        if (Math.abs(s.scale - (v('scale') as number)) > 0.03 + local('scale')) issues.push(`${l.name}@${t}: scale ${s.scale} vs ${v('scale')}`);
        if (Math.abs(s.rotateZ - (v('rotateZ') as number)) > 1.5 + local('rotateZ')) issues.push(`${l.name}@${t}: rotZ ${s.rotateZ} vs ${v('rotateZ')}`);
      } else if (before) {
        if (l.type === 'button' && s.y > OFFSCREEN_Y / 2) issues.push(`${l.name}@${t}: 入点前没有移出画面`);
        continue;
      }
      if (l.type === 'button' && s.text !== engineEncode(String(v('text')) || ' ') && !(v('text') === '' && s.text === '')) issues.push(`${l.name}@${t}: text`);
      if (nearStep) continue;
      const pos = v('position') as Vec2;
      if (Math.abs(s.x - pos[0]) > 0.4 + local('position', 0) || Math.abs(s.y - pos[1]) > 0.4 + local('position', 1)) issues.push(`${l.name}@${t}: pos (${s.x},${s.y}) vs (${pos})`);
    }
  }
  return { issues, code: res.code };
}

/** 导入往返：code1 → 导入 → code2，两份代码在引擎语义下应当一致 */
function roundTrip(p: Scene, seed: number): string[] {
  const code1 = compileScene(p, { bakeStep: 20 }).code;
  const r1 = engineParse(code1);
  if (!r1.ok) return [`seed ${seed}: code1 解析失败 ${r1.error}`];
  const out = importFromDm(r1.dm, { width: 1920, height: 1080 });
  const p2 = scene();
  p2.layers = out.layers;
  const code2 = compileScene(p2, { bakeStep: 20 }).code;
  const r2 = engineParse(code2);
  if (!r2.ok) return [`seed ${seed}: code2 解析失败 ${r2.error}\n${code2}`];
  const issues: string[] = [];
  for (const l of out.layers) {
    const name = l.note || l.name;
    const segs = r1.dm.def2set[name] ?? [];
    const bounds = segs.flatMap((s: { delay: number; duration: number }) => [s.delay * 1000, (s.delay + s.duration) * 1000]);
    const end = Math.max(...bounds, 1000) + 100;
    for (let t = 1; t < end; t += 11) {
      if (bounds.some((b: number) => Math.abs(b - t) < 3)) continue;
      const a = simulate(r1.dm, name, t);
      const b = simulate(r2.dm, l.name, t);
      if (a.present !== b.present) issues.push(`${name}@${t}: present ${a.present}/${b.present}`);
      if (!a.present || !b.present) continue;
      if (Math.abs(a.alpha - b.alpha) > 0.02) issues.push(`${name}@${t}: alpha ${a.alpha}/${b.alpha}`);
      if (a.alpha === 0 && b.alpha === 0) continue;
      if (l.type === 'text') {
        if (a.content !== b.content && !(a.content === '&nbsp;' && b.content === '') && !(b.content === '&nbsp;' && a.content === ''))
          issues.push(`${name}@${t}: content ${a.content}/${b.content}`);
        if (Math.abs(a.scale - b.scale) > 0.02) issues.push(`${name}@${t}: scale ${a.scale}/${b.scale}`);
        if (Math.abs(a.rotateZ - b.rotateZ) > 1) issues.push(`${name}@${t}: rotZ ${a.rotateZ}/${b.rotateZ}`);
      } else if (a.y < OFFSCREEN_Y / 2 || b.y < OFFSCREEN_Y / 2) {
        if ((a.y < OFFSCREEN_Y / 2) !== (b.y < OFFSCREEN_Y / 2)) issues.push(`${name}@${t}: 隐藏状态不同`);
        continue;
      }
      if (Math.abs(a.x - b.x) > 0.3 || Math.abs(a.y - b.y) > 0.3) issues.push(`${name}@${t}: pos (${a.x},${a.y})/(${b.x},${b.y})`);
      if (a.zIndex !== b.zIndex) issues.push(`${name}@${t}: zIndex ${a.zIndex}/${b.zIndex}`);
    }
  }
  return issues.length ? [`seed ${seed}: ${issues.slice(0, 4).join(' | ')}\n--- code1 ---\n${code1}\n--- code2 ---\n${code2}`] : [];
}

describe('随机工程导入往返（固定种子）', () => {
  const N = Number(process.env.FUZZ_N ?? 200) / 2;
  it(`${N} 个随机工程：编译 → 导入 → 再编译，引擎里的表现不变`, () => {
    const failures: string[] = [];
    for (let seed = 1001; seed <= 1000 + N; seed++) {
      failures.push(...roundTrip(randomProject(seed), seed));
      if (failures.length >= 2) break;
    }
    expect(failures, failures.join('\n\n')).toEqual([]);
    // 默认数量也要 4s 左右，加大 FUZZ_N 时更久：不用默认的 5s 超时
  }, 600_000);
});

describe('随机工程（固定种子）', () => {
  // FUZZ_N 环境变量可以加大数量做一次深度检查
  const N = Number(process.env.FUZZ_N ?? 200);
  it(`${N} 个随机工程：引擎解析成功、不丢动画组、各时刻取值与模型一致`, () => {
    const failures: string[] = [];
    for (let seed = 1; seed <= N; seed++) {
      const { issues, code } = check(randomProject(seed), seed);
      if (issues.length) failures.push(`seed ${seed}: ${issues.slice(0, 4).join(' | ')}\n${code}`);
      if (failures.length >= 3) break;
    }
    expect(failures, failures.join('\n\n')).toEqual([]);
  }, 600_000);
});
