import { describe, expect, it } from 'vitest';
import { OFFSCREEN_Y } from '../src/bas/compile';
import { HOLD, LINEAR, bezier } from '../src/model/easing';
import { valueAt } from '../src/model/evaluate';
import { createLayer, uid } from '../src/model/project';
import { PROPS } from '../src/model/props';
import type { Easing, Layer, PropValue, Vec2 } from '../src/model/types';
import { compileScene, scene, type Scene } from './helpers/scene';
import { engineEncode, engineParse, simulate } from './helpers/engine';

const kf = (t: number, v: PropValue, ease: Easing = LINEAR) => ({ id: uid('K'), t, v, ease });

interface Tol {
  pos: number;
  scale: number;
  rot: number;
  alpha: number;
  color: number;
}
const STRICT: Tol = { pos: 2e-3, scale: 5e-4, rot: 0.011, alpha: 2e-3, color: 1 };
const BAKED: Tol = { pos: 0.5, scale: 0.01, rot: 1, alpha: 0.02, color: 4 };

function channelDiff(a: number, b: number) {
  return Math.max(...[16, 8, 0].map((s) => Math.abs(((a >> s) & 255) - ((b >> s) & 255))));
}

function sampleTimes(layer: Layer): number[] {
  const set = new Set<number>();
  const end = layer.outPoint + 200;
  for (let t = 1; t < end; t += 23) set.add(t);
  const pts = [layer.inPoint, layer.outPoint];
  for (const st of Object.values(layer.props)) for (const k of st.keys ?? []) pts.push(k.t);
  for (const p of pts) for (const d of [-1, 0, 1]) if (p + d > 0) set.add(p + d);
  return [...set].sort((a, b) => a - b);
}

/** 编译 → 引擎解析 → 模拟，与编辑器模型逐点比对 */
function check(p: Scene, tol: Tol = STRICT) {
  const res = compileScene(p);
  const parsed = engineParse(res.code);
  if (!parsed.ok) throw new Error(parsed.error + '\n' + res.code);
  const dm = parsed.dm;
  for (const layer of p.layers) {
    if (!res.emitted.includes(layer.id)) continue;
    // 并联冲突会让引擎丢掉整组动画：段数必须一个不少（不写 duration，所以没有额外的 duration 段）
    let items = 0;
    for (const s of dm.sets) {
      for (const it of s.items ?? [s]) if (it.targetName === layer.name) items++;
    }
    expect(dm.def2set[layer.name].length, `segments of ${layer.name}\n${res.code}`).toBe(items);
    expect(res.code, '不应再写 duration').not.toMatch(/duration\s*=/);
    for (const t of sampleTimes(layer)) {
      const s = simulate(dm, layer.name, t);
      const at = `${layer.name} @${t}ms\n${res.code}`;
      if (t >= layer.outPoint) {
        expect(s.present, at).toBe(false);
        continue;
      }
      expect(s.present, at).toBe(true);
      const before = t < layer.inPoint;
      for (const spec of PROPS[layer.type]) {
        if (!spec.anim) continue;
        const m = valueAt(layer.props[spec.id], spec, t);
        switch (spec.id) {
          case 'position': {
            const v = m as Vec2;
            if (before && layer.type === 'button') {
              expect(s.y, at).toBeCloseTo(OFFSCREEN_Y, 3);
            } else if (!before) {
              expect(Math.abs(s.x - v[0]), `x ${at}`).toBeLessThanOrEqual(tol.pos);
              expect(Math.abs(s.y - v[1]), `y ${at}`).toBeLessThanOrEqual(tol.pos);
            }
            break;
          }
          case 'alpha':
            // 文本、图形入点前用 alpha=0 隐藏；按钮是移出画面
            if (before && layer.type !== 'button') expect(s.alpha, at).toBe(0);
            else if (!before) expect(Math.abs(s.alpha - (m as number)), `alpha ${at}`).toBeLessThanOrEqual(tol.alpha);
            break;
          case 'scale':
            if (!before) expect(Math.abs(s.scale - (m as number)), `scale ${at}`).toBeLessThanOrEqual(tol.scale);
            break;
          case 'rotateX':
          case 'rotateY':
          case 'rotateZ':
            if (!before) expect(Math.abs(s[spec.id] - (m as number)), `${spec.id} ${at}`).toBeLessThanOrEqual(tol.rot);
            break;
          case 'color':
            if (!before) expect(channelDiff(s.color, m as number), `color ${at}`).toBeLessThanOrEqual(tol.color);
            break;
          case 'content':
            if (!before) expect(s.content, `content ${at}`).toBe(engineEncode(m as string));
            break;
          case 'text':
            if (!before) expect(s.text, `text ${at}`).toBe(engineEncode(m as string));
            break;
          case 'fontSize':
            if (!before) expect(s.fontSize, `fontSize ${at}`).toBeCloseTo(m as number, 3);
            break;
          case 'zIndex':
            // 引擎按整数插值：编辑器里的定格必须原样出现，不能在段内逐级变化
            if (!before) expect(s.zIndex, `zIndex ${at}`).toBe(m as number);
            break;
        }
      }
    }
  }
  return res;
}

function textLayer(p: Scene, name: string, props: Record<string, PropValue> = {}) {
  const l = createLayer('text', p.layers, p.comp.duration, { props });
  l.name = name;
  p.layers.push(l);
  return l;
}

describe('编译 × 官方引擎', () => {
  it('对齐的关键帧：位置缓动 + 不对齐的透明度 + 颜色（并联分组，精确无烘焙）', () => {
    const p = scene();
    const a = textLayer(p, 'a');
    a.outPoint = 4000;
    a.props.position.keys = [kf(0, [10, 20], bezier(0.42, 0, 0.58, 1)), kf(1500, [80, 60], bezier(0.33, 0, 0.67, 1)), kf(3000, [50, 50])];
    a.props.scale.keys = [kf(0, 1, bezier(0.42, 0, 0.58, 1)), kf(1500, 2, bezier(0.33, 0, 0.67, 1)), kf(3000, 1.5)];
    a.props.alpha.keys = [kf(200, 0), kf(700, 1, bezier(0.25, 0.1, 0.25, 1)), kf(3500, 0.2)];
    a.props.color.keys = [kf(1000, 0xff0000), kf(2600, 0x0000ff)];
    const res = check(p);
    expect(res.stats.baked).toBe(0);
    expect(res.stats.chains).toBe(3);
  });

  it('入点 > 0：入点前透明，到入点显示', () => {
    const p = scene();
    const a = textLayer(p, 'a', { content: 'hi' });
    a.inPoint = 1200;
    a.outPoint = 3000;
    a.props.position.keys = [kf(0, [0, 0]), kf(2000, [100, 50])];
    const b = textLayer(p, 'b');
    b.inPoint = 500;
    b.outPoint = 2500;
    b.props.alpha.v = 0.6;
    const c = textLayer(p, 'c');
    c.inPoint = 800;
    c.outPoint = 2000;
    c.props.alpha.keys = [kf(800, 0), kf(1400, 1)];
    check(p);
  });

  it('文本内容 / 字号切换 + 位置动画：单链且 content 时刻正确', () => {
    const p = scene();
    const a = textLayer(p, 'a', { content: '3' });
    a.inPoint = 300;
    a.outPoint = 5000;
    a.props.content.keys = [kf(0, '3'), kf(1000, '2'), kf(2000, '1'), kf(3000, 'GO! <b> "q" a/b')];
    a.props.fontSize.keys = [kf(0, 5), kf(3000, 9)];
    a.props.position.keys = [kf(0, [50, 50], bezier(0.42, 0, 0.58, 1)), kf(1500, [60, 40]), kf(4000, [30, 30])];
    a.props.alpha.keys = [kf(2500, 1), kf(4500, 0)];
    const res = check(p);
    expect(res.stats.chains).toBe(1);
  });

  it('zIndex 关键帧：在关键帧处立即切换；不强制整层单链；入点前的变化并进初始值', () => {
    const p = scene();
    const a = textLayer(p, 'a');
    a.outPoint = 4000;
    a.props.zIndex.keys = [kf(0, 2, HOLD), kf(1000, 10, HOLD), kf(2500, -3, HOLD)];
    a.props.position.keys = [kf(0, [10, 20]), kf(3000, [80, 60])];
    const b = textLayer(p, 'b', { content: 'x' });
    b.inPoint = 1500;
    b.outPoint = 3500;
    b.props.zIndex.keys = [kf(0, 5, HOLD), kf(1200, 7, HOLD), kf(2000, 1, HOLD)];
    b.props.content.keys = [kf(1500, 'x'), kf(2200, 'y')];
    const res = check(p);
    // a：位置一条链 + zIndex 一条链；b 有文字切换，整层一条链
    expect(res.stats.chains).toBe(3);
    expect(res.code).toMatch(/def text b \{[^}]*zIndex = 7/);
    // 跳到负值、在 0s 段里切换也要能被引擎解析
    expect(res.code).toMatch(/zIndex = -3/);
  });

  it('不对齐且缓动不同：烘焙后误差在容许范围内', () => {
    const p = scene();
    const a = textLayer(p, 'a');
    a.outPoint = 3000;
    a.props.position.keys = [kf(0, [10, 10], bezier(0.42, 0, 0.58, 1)), kf(2000, [90, 80])];
    a.props.rotateZ.keys = [kf(0, 0), kf(1000, 180, bezier(0.7, 0, 0.3, 1)), kf(2500, 90)];
    const res = check(p, BAKED);
    expect(res.stats.baked).toBeGreaterThan(0);
  });

  it('曲线被切开但可精确表达（单属性子贝塞尔）', () => {
    const p = scene();
    const a = textLayer(p, 'a');
    a.outPoint = 3000;
    a.props.position.keys = [kf(0, [10, 10], bezier(0.33, 0, 0.67, 1)), kf(2000, [90, 80])];
    a.props.scale.keys = [kf(0, 1), kf(800, 1.5)];
    const res = check(p, BAKED);
    // [0,800] 两种缓动混合需要烘焙；[800,2000] 只剩位置，用子曲线精确表达
    const tail = res.code.split('\n').filter((l) => l.includes('cubic-bezier'));
    expect(tail.length).toBeGreaterThan(0);
  });

  it('定格关键帧与 steps 缓动', () => {
    const p = scene();
    const a = textLayer(p, 'a');
    a.outPoint = 4000;
    a.props.position.keys = [kf(0, [10, 10], HOLD), kf(1000, [50, 50], { kind: 'steps', n: 4, pos: 'jump-end' }), kf(2000, [90, 90])];
    a.props.rotateZ.keys = [kf(500, 0), kf(1500, 90)];
    a.props.alpha.keys = [kf(0, 1, HOLD), kf(3000, 0.3)];
    check(p, BAKED);
  });

  it('关键帧超出出点：在出点截断', () => {
    const p = scene();
    const a = textLayer(p, 'a');
    a.outPoint = 1500;
    a.props.position.keys = [kf(0, [0, 0], bezier(0.42, 0, 0.58, 1)), kf(3000, [90, 90])];
    a.props.alpha.keys = [kf(0, 1), kf(4000, 0)];
    check(p, BAKED);
  });

  it('图形入点前透明、按钮入点前移出画面，按钮文字切换', () => {
    const p = scene();
    const s = createLayer('path', p.layers, 5000);
    s.name = 'shape';
    s.inPoint = 700;
    s.outPoint = 4000;
    s.props.position.keys = [kf(0, [10, 10], bezier(0.33, 0, 0.67, 1)), kf(2500, [70, 40])];
    p.layers.push(s);
    const b = createLayer('button', p.layers, 5000);
    b.name = 'btn';
    b.inPoint = 1000;
    b.outPoint = 4500;
    b.props.text.keys = [kf(1000, '点我'), kf(2500, '再点')];
    b.target = { kind: 'av', bvid: 'BV1i7411M7N9', av: null, page: 2, time: 20500 };
    p.layers.push(b);
    const res = check(p);
    expect(res.code).toContain('bvid = "BV1i7411M7N9"');
    const parsed = engineParse(res.code);
    if (!parsed.ok) throw new Error(parsed.error);
    const btn = parsed.dm.defs.find((d) => d.name === 'btn');
    expect(btn.attrs.target).toMatchObject({ objType: 'av', bvid: 'BV1i7411M7N9', page: 2, time: 20500 });
  });

  it('父子级与紧凑输出：两种格式引擎理解一致', () => {
    const p = scene();
    const parent = createLayer('text', p.layers, 5000, { isNull: true });
    parent.name = 'grp';
    parent.props.position.keys = [kf(0, [20, 20]), kf(2000, [60, 50])];
    parent.props.rotateZ.keys = [kf(0, 0), kf(2000, 360)];
    p.layers.push(parent);
    const child = textLayer(p, 'kid', { content: '子' });
    child.parentId = parent.id;
    child.inPoint = 400;
    child.outPoint = 4000;
    child.props.position.keys = [kf(400, [0, 0]), kf(1600, [100, 100])];
    check(p);
    p.export.pretty = false;
    const res = check(p);
    expect(res.code).toContain('parent="grp"');
  });

  it('入点之前的关键帧不影响结果；没有动画只有入出点', () => {
    const p = scene();
    const a = textLayer(p, 'a');
    a.inPoint = 2000;
    a.outPoint = 2600;
    const b = textLayer(p, 'b');
    b.inPoint = 1000;
    b.outPoint = 3000;
    b.props.scale.keys = [kf(0, 3), kf(500, 1), kf(2000, 2)];
    check(p);
  });

  it('隐藏的父级会连带子级不输出，并给出提示', () => {
    const p = scene();
    const parent = textLayer(p, 'pa');
    parent.enabled = false;
    const child = textLayer(p, 'ch');
    child.parentId = parent.id;
    const res = compileScene(p);
    expect(res.emitted).toEqual([]);
    expect(res.diagnostics.some((d) => d.layerId === child.id && d.level === 'warn')).toBe(true);
  });

  it('输出能被引擎解析：特殊字符、默认值省略', () => {
    const p = scene();
    textLayer(p, 'q', { content: '行1\n"引号" \\ 反斜杠 \t', fontFamily: '微软雅黑' });
    const res = compileScene(p, { header: true, title: '名字\n换行' });
    const parsed = engineParse(res.code);
    expect(parsed.ok, res.code).toBe(true);
    if (parsed.ok) {
      expect(parsed.dm.defs[0].attrs.content).toBe(engineEncode('行1\n"引号" \\ 反斜杠 \t'));
    }
    expect(res.code).not.toContain('bold');
    // 引擎能正确处理 \\，不再提示
    expect(res.diagnostics.some((d) => d.message.includes('反斜杠'))).toBe(false);
  });

  it('绕开引擎 bug：只写 bvid 时补 page、seek 0 写成 1ms、黑色描边写成 0x000001', () => {
    const p = scene();
    const bv = createLayer('button', p.layers, 5000);
    bv.name = 'bv';
    bv.target = { kind: 'av', bvid: 'BV1i7411M7N9', av: null, page: 1, time: 0 };
    p.layers.push(bv);
    const av = createLayer('button', p.layers, 5000);
    av.name = 'av1';
    av.target = { kind: 'av', bvid: '', av: 170001, page: 1, time: 0 };
    p.layers.push(av);
    // 新建按钮默认就是 seek 到 0
    const sk = createLayer('button', p.layers, 5000);
    sk.name = 'sk';
    p.layers.push(sk);
    textLayer(p, 'black', { strokeWidth: 2, strokeColor: 0 });
    textLayer(p, 'red', { strokeWidth: 2, strokeColor: 0xff0000 });
    const res = compileScene(p);
    const parsed = engineParse(res.code);
    if (!parsed.ok) throw new Error(parsed.error + '\n' + res.code);
    const def = (n: string) => parsed.dm.defs.find((d) => d.name === n);
    expect(res.code).toContain('page = 1');
    expect(def('bv').attrs.target).toMatchObject({ objType: 'av', bvid: 'BV1i7411M7N9', page: 1 });
    expect(def('av1').attrs.target).toMatchObject({ objType: 'av', av: 170001 });
    expect(res.code).toContain('seek { time = 1ms }');
    expect(def('sk').attrs.target).toMatchObject({ objType: 'seek', time: 1 });
    // 引擎只在描边宽度和颜色都不为 0 时才画描边
    expect(res.code).toMatch(/def text black \{[^}]*strokeColor = 0x000001/);
    expect(def('black').attrs.strokeColor).toBe(1);
    expect(def('red').attrs.strokeColor).toBe(0xff0000);
  });
});
