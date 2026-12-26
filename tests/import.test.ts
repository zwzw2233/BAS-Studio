import { delayedPaths, labels } from './helpers/samples';
import { describe, expect, it } from 'vitest';

import { decodeHtml, importFromDm } from '../src/bas/import';
import { LINEAR, bezier } from '../src/model/easing';
import { createLayer, uid } from '../src/model/project';
import { compileScene, scene } from './helpers/scene';
import type { Easing, PropValue } from '../src/model/types';
import { engineParse, simulate, type EngineDm } from './helpers/engine';

const kf = (t: number, v: PropValue, ease: Easing = LINEAR) => ({ id: uid('K'), t, v, ease });

function parse(code: string): EngineDm {
  const r = engineParse(code);
  if (!r.ok) throw new Error(r.error + '\n' + code);
  return r.dm;
}

/** 原代码与"导入再导出"的代码，在引擎语义下逐时刻比对 */
function roundTrip(code: string, tol = { pos: 0.05, alpha: 0.01, rot: 0.2, scale: 0.002, color: 2 }) {
  const dm1 = parse(code);
  const out = importFromDm(dm1, { width: 1920, height: 1080 });
  const p = scene();
  p.layers = out.layers;
  const code2 = compileScene(p).code;
  const dm2 = parse(code2);
  const end = Math.max(out.endTime, 1000) + 300;
  for (const l of out.layers) {
    const orig = l.note || l.name;
    for (let t = 1; t < end; t += 17) {
      const a = simulate(dm1, orig, t);
      const b = simulate(dm2, l.name, t);
      const at = `${orig} @${t}ms\n--- 原代码 ---\n${code}\n--- 导入后再导出 ---\n${code2}`;
      expect(b.present, 'present ' + at).toBe(a.present);
      if (!a.present) continue;
      expect(Math.abs(a.alpha - b.alpha), 'alpha ' + at).toBeLessThanOrEqual(tol.alpha);
      // 引擎里透明度为 0 时其它属性看不见，不必比较
      if (a.alpha === 0 && b.alpha === 0) continue;
      if (l.type === 'button' && a.y < -1000) {
        expect(b.y, 'hidden ' + at).toBeLessThan(-1000);
        continue;
      }
      expect(Math.abs(a.x - b.x), 'x ' + at).toBeLessThanOrEqual(tol.pos);
      expect(Math.abs(a.y - b.y), 'y ' + at).toBeLessThanOrEqual(tol.pos);
      expect(b.zIndex, 'zIndex ' + at).toBe(a.zIndex);
      if (l.type === 'text') {
        expect(Math.abs(a.scale - b.scale), 'scale ' + at).toBeLessThanOrEqual(tol.scale);
        for (const k of ['rotateX', 'rotateY', 'rotateZ'] as const) expect(Math.abs(a[k] - b[k]), k + ' ' + at).toBeLessThanOrEqual(tol.rot);
        const ch = (c: number, s: number) => (c >> s) & 255;
        for (const s of [16, 8, 0]) expect(Math.abs(ch(a.color, s) - ch(b.color, s)), 'color ' + at).toBeLessThanOrEqual(tol.color);
        expect(b.content, 'content ' + at).toBe(a.content);
        expect(Math.abs(a.fontSize - b.fontSize), 'fontSize ' + at).toBeLessThanOrEqual(0.01);
      } else if (l.type === 'button') {
        expect(b.text, 'text ' + at).toBe(a.text);
      }
    }
  }
  return { out, code2 };
}

describe('importFromDm', () => {
  it('HTML 反转义', () => {
    expect(decodeHtml('a&nbsp;&lt;b&gt;&amp;amp;<br>&quot;&#x27;&#x2f;')).toBe('a <b>&amp;\n"\'/');
  });

  it('本工具生成的代码：导入后结构还原（入点、缓动、父级）', () => {
    const p = scene();
    const a = createLayer('text', p.layers, 5000, { props: { content: '标题 A' } });
    a.name = 'title';
    a.inPoint = 800;
    a.outPoint = 4000;
    a.props.position.keys = [kf(800, [20, 30], bezier(0.33, 0, 0.67, 1)), kf(2000, [70, 40])];
    a.props.color.keys = [kf(1000, 0xff0000), kf(3000, 0x0000ff)];
    p.layers.push(a);
    // 入点处不透明度为 0 再淡入：不需要"跳变显示"，导入后以淡入关键帧表示（行为一致）
    const f = createLayer('text', p.layers, 5000, { props: { content: '淡入' } });
    f.name = 'fade';
    f.inPoint = 600;
    f.props.alpha.keys = [kf(600, 0), kf(1300, 1)];
    p.layers.push(f);
    const c = createLayer('text', p.layers, 5000, { props: { content: '子' } });
    c.name = 'kid';
    c.parentId = a.id;
    p.layers.unshift(c);
    const code = compileScene(p).code;
    const { out } = roundTrip(code);
    const t = out.layers.find((l) => l.name === 'title')!;
    expect(t.inPoint).toBe(800);
    expect(t.outPoint).toBe(4000);
    expect(t.props.position.keys?.length).toBe(2);
    expect(t.props.position.keys?.[0].ease).toMatchObject({ kind: 'bezier', x1: 0.33, x2: 0.67 });
    expect(out.layers.find((l) => l.name === 'kid')!.parentId).toBe(t.id);
    expect(out.layers[0].name).toBe('kid'); // 后定义 = 上层
  });

  it('content 倒计时与按钮', () => {
    const p = scene();
    const a = createLayer('text', p.layers, 5000, { props: { content: '3' } });
    a.name = 'cd';
    a.outPoint = 4000;
    a.props.content.keys = [kf(0, '3'), kf(1000, '2'), kf(2000, '1'), kf(3000, 'GO')];
    a.props.position.keys = [kf(0, [10, 10]), kf(3500, [80, 80])];
    p.layers.push(a);
    const b = createLayer('button', p.layers, 5000);
    b.name = 'bt';
    b.inPoint = 500;
    b.outPoint = 3000;
    b.props.text.keys = [kf(500, 'A'), kf(1500, 'B')];
    b.target = { kind: 'seek', time: 61000 };
    p.layers.push(b);
    const { out } = roundTrip(compileScene(p).code);
    expect(out.layers.find((l) => l.name === 'cd')!.props.content.keys?.map((k) => k.v)).toEqual(['3', '2', '1', 'GO']);
    expect(out.layers.find((l) => l.name === 'bt')!.target).toEqual({ kind: 'seek', time: 61000 });
    expect(out.layers.find((l) => l.name === 'bt')!.inPoint).toBe(500);
  });

  it('官方文档示例：串联、跨对象串联、并联', () => {
    roundTrip(`def text c {
    content = "bilibili"
    fontSize = 10%
    x = 0
    y = 0
}
set c {
    x = 70%
    y = 50%
} 3s
then set c {
    x = 0
    y = 80%
} 2s`);
    roundTrip(`def text t1 { content = "bilibili1" fontSize = 5% y = 80% }
def text t2 { content = "bilibili2" fontSize = 5% y = 80% }
set t1 { x = 40% } 1s
then set t2 { y = 20% } 1s
then set t1 { x = 0 } 1s
then set t2 { y = 80% } 1s`);
    roundTrip(`def text c { content = "bilibili" fontSize = 10% x = 0 y = 10% color = 0x80D8FF }
set c { x = 70% y = 60% } 5s, "ease-in-out"
set c { color = 0xFF9100 } 5s`);
  });

  it('官方文档示例：模板、let、匿名实例、文字切换', () => {
    const { out } = roundTrip(`// 定义一个模板 c
def text c(textColor = 0xff0000, alpha = 1) {
    content = "bilibili"
    fontSize = 10%
    x = 0
    y = 10%
    color = textColor
    alpha = alpha
}
let d = c ( 0xff0000, 0.5 )
let d1 = c ( textColor = 0x00ff00, alpha = 0.5 )
def text t(content = "20") { content = content fontSize = 5% }
set (t(content = "19")) { x = 100% } 1000ms
set (t(content = "18")) { y = 100% } 1000ms
def text w { content = "bilibili" fontSize = 10% x = 50% y = 50% anchorX = 0.5 anchorY = 0.5 }
set w {} 2s
then set w { content = "干杯" fontSize = 20% } 3s`);
    expect(out.layers.length).toBeGreaterThanOrEqual(5);
  });

  it('入点前隐藏 + 回弹缓动 + 定格', () => {
    roundTrip(`def text a { content = "A" x = 10% y = 20% fontSize = 4% alpha = 0 }
set a {} 1s then set a { alpha = 1 } 0s then set a { x = 50% } 1.5s, "cubic-bezier(0.34,1.56,0.64,1)" then set a {} 500ms then set a { rotateZ = 90 } 1s, "step-end" then set a {} 1s`);
  });

  it('像素单位按设定尺寸换算成百分比', () => {
    const dm = parse(`def text a { content = "A" x = 100 y = 216 fontSize = 48 alpha = 0 }
set a {} 1s then set a { alpha = 1 } 0s then set a { x = 960 } 1.5s, "cubic-bezier(0.34,1.56,0.64,1)"`);
    const out = importFromDm(dm, { width: 1920, height: 1080 });
    const a = out.layers[0];
    expect(out.warnings.some((w) => w.includes('像素'))).toBe(true);
    expect(a.inPoint).toBe(1000);
    expect(a.props.fontSize.v).toBeCloseTo(2.5, 6);
    const ks = a.props.position.keys!;
    expect(ks.map((k) => k.t)).toEqual([1000, 2500]);
    expect(ks[0].v).toEqual([100 / 19.2, 20]);
    expect(ks[1].v).toEqual([50, 20]);
    expect(ks[0].ease).toMatchObject({ kind: 'bezier', x1: 0.34, y1: 1.56, x2: 0.64, y2: 1 });
  });

  it('空父级下的图形按入点显示并报告无效缓动', () => {
    const { out, code2 } = roundTrip(delayedPaths);
    const by = (n: string) => out.layers.find((l) => l.name === n)!;
    // 原来丢掉的 alpha=0 与 set … { alpha = 1 } 0s：现在还原成入点
    expect(by('p4').inPoint).toBe(400);
    expect(by('p5').inPoint).toBe(400);
    expect(by('p6').inPoint).toBe(400);
    expect(by('p7').inPoint).toBe(400);
    expect(by('p2').inPoint).toBe(500);
    expect(by('p1').inPoint).toBe(0);
    expect(by('p3').inPoint).toBe(0);
    expect(code2).toMatch(/def path p4 \{[^}]*alpha = 0/);
    expect(code2).toMatch(/set p4 \{ alpha = 1 \} 0\.4s, "step-end"/);
    // 空父级：没写字号保持不写（引擎默认 25px），父级 0.8s 结束
    const p = by('p');
    expect(p.isNull).toBe(true);
    expect(p.props.fontSize.v).toBe(0);
    expect(p.outPoint).toBe(800);
    expect(code2).not.toMatch(/def text p \{[^}]*fontSize/);
    for (const n of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']) expect(by(n).parentId).toBe(p.id);
    // 只提醒真正的问题：无效缓动，不再把默认值当成像素单位
    expect(out.warnings.some((w) => w.includes('缓动'))).toBe(true);
    expect(out.warnings.some((w) => w.includes('像素'))).toBe(false);
  });

  it('将显示前设置的 zIndex 作为初始层级', () => {
    const { out, code2 } = roundTrip(labels);
    [3, 6, 2].forEach((z, i) => {
      const name = 'label' + i;
      const layer = out.layers.find((l) => l.name === name)!;
      expect(layer.inPoint).toBe(1000);
      expect(layer.props.zIndex.keys).toBeNull();
      expect(layer.props.zIndex.v).toBe(z);
      expect(code2).toMatch(new RegExp(`def text ${name} \\{[^}]*zIndex = ${z}`));
    });
  });

  it('zIndex：显示期间带时长的 set 在引擎里逐级变化，导入后逐级还原', () => {
    const code = `def text a { content = "A" fontSize = 5% zIndex = 2 }
def text b { content = "B" fontSize = 5% }
set a { zIndex = 10 } 2s then set a { zIndex = 0 } 0.5s, "ease-in" then set a {} 1s
set b { x = 50% } 1s
set b { zIndex = 3 } 0.4s`;
    const { out } = roundTrip(code);
    const a = out.layers.find((l) => l.name === 'a')!;
    // 2→10 共 9 级，再 10→0 共 10 级
    expect(a.props.zIndex.keys?.map((k) => k.v)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    expect(a.props.zIndex.keys?.every((k) => k.ease.kind === 'hold')).toBe(true);
    expect(out.layers.find((l) => l.name === 'b')!.props.zIndex.keys?.map((k) => k.v)).toEqual([0, 1, 2, 3]);
  });

  it('原代码里引擎不认的写法：按本意导入、给出提示，再导出时绕开', () => {
    const code = `def button a { text = "看视频" fontSize = 3% target = av { bvid = "BV1i7411M7N9" } }
def button b { text = "回开头" fontSize = 3% y = 10% target = seek { time = 0s } }
def button c { text = "番剧" fontSize = 3% y = 20% target = bangumi { seasonId = 1 episodeId = 2 } }
def text d { content = "描边" fontSize = 5% y = 30% strokeWidth = 2 strokeColor = 0x000000 }`;
    const dm = parse(code);
    const out = importFromDm(dm, { width: 1920, height: 1080 });
    const L = (n: string) => out.layers.find((l) => l.name === n)!;
    expect(L('a').target).toEqual({ kind: 'av', bvid: 'BV1i7411M7N9', av: null, page: 1, time: 0 });
    expect(L('b').target).toEqual({ kind: 'seek', time: 0 });
    expect(L('c').target).toEqual({ kind: 'bangumi', seasonId: 1, episodeId: 2, time: 0 });
    expect(L('d').props.strokeColor.v).toBe(0);
    expect(out.warnings.some((w) => w.includes('“a”') && w.includes('page'))).toBe(true);
    expect(out.warnings.some((w) => w.includes('“b”') && w.includes('1ms'))).toBe(true);
    expect(out.warnings.some((w) => w.includes('“d”') && w.includes('0x000001'))).toBe(true);
    expect(out.warnings.some((w) => w.includes('“c”'))).toBe(false);
    const p = scene();
    p.layers = out.layers;
    const dm2 = parse(compileScene(p).code);
    const def = (n: string) => dm2.defs.find((x) => x.name === n);
    expect(def('a').attrs.target).toMatchObject({ objType: 'av', bvid: 'BV1i7411M7N9', page: 1 });
    expect(def('b').attrs.target).toMatchObject({ objType: 'seek', time: 1 });
    expect(def('c').attrs.target).toMatchObject({ objType: 'bangumi', seasonId: 1, episodeId: 2 });
    expect(def('d').attrs.strokeColor).toBe(1);
  });

  it('列表靠后的并联动画会盖住先开始的（fill-forwards）', () => {
    roundTrip(`def text a { content = "A" fontSize = 5% }
set a {} 2s then set a { x = 50% } 1s
set a { y = 30% } 1s`);
  });
});
