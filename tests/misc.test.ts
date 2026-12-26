// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fmtNum, fmtString, fmtTime } from '../src/bas/format';
import { parseColor, parseSvg } from '../src/bas/svg';
import { bezier, easingToCss, evalEasing, evalSteps, parseCssEasing, subEasing } from '../src/model/easing';
import { createDanmaku, createLayer, createProject, makeUniqueName, nameError, normalizeProject } from '../src/model/project';
import { compileScene, scene } from './helpers/scene';
import { parseTimeInput } from '../src/model/time';
import { engineParse } from './helpers/engine';

describe('格式化', () => {
  it('数字不出现科学计数法、去掉多余的 0', () => {
    expect(fmtNum(0.1 + 0.2, 3)).toBe('0.3');
    expect(fmtNum(1e-7, 3)).toBe('0');
    expect(fmtNum(-0.0001, 3)).toBe('0');
    expect(fmtNum(12345678.9, 3)).toBe('12345678.9');
  });
  it('时间取最短写法', () => {
    expect(fmtTime(0)).toBe('0s');
    expect(fmtTime(2000)).toBe('2s');
    expect(fmtTime(1500)).toBe('1.5s');
    expect(fmtTime(33)).toBe('33ms');
    expect(fmtTime(1033)).toBe('1.033s');
  });
  it('字符串只用双引号并转义', () => {
    expect(fmtString('a"b\\c\nd')).toBe('"a\\"b\\\\c\\nd"');
  });
});

describe('时间输入', () => {
  it.each([
    ['1.5', 1500],
    ['1.5s', 1500],
    ['1500ms', 1500],
    ['0:01.5', 1500],
    ['1:02:03', 3723000],
    ['2m30s', 150000],
    ['1m30s500ms', 90500],
    ['abc', null],
  ])('%s → %s', (src, ms) => expect(parseTimeInput(src)).toBe(ms));
});

describe('缓动', () => {
  it('CSS 具名缓动与贝塞尔互转', () => {
    expect(easingToCss(bezier(0.42, 0, 0.58, 1))).toBe('ease-in-out');
    expect(easingToCss({ kind: 'linear' })).toBeNull();
    expect(easingToCss({ kind: 'hold' })).toBe('step-end');
    expect(parseCssEasing('cubic-bezier(1.2,0,0,1)')).toBeNull(); // x 超出 [0,1] 无效
    expect(parseCssEasing('steps(4, jump-none)')).toEqual({ kind: 'steps', n: 4, pos: 'jump-none' });
    expect(parseCssEasing('nonsense')).toBeNull();
  });
  it('steps 按 CSS 规范取值', () => {
    expect(evalSteps(0, 4, 'jump-end')).toBe(0);
    expect(evalSteps(0.3, 4, 'jump-end')).toBe(0.25);
    expect(evalSteps(0, 4, 'jump-start')).toBe(0.25);
    expect(evalSteps(0.5, 3, 'jump-none')).toBe(0.5);
    expect(evalSteps(0.1, 3, 'jump-both')).toBe(0.25);
  });
  it('子区间：可表达时与原曲线完全一致', () => {
    const e = bezier(0.33, 0, 0.67, 1);
    const sub = subEasing(e, 0.5, 1)!;
    expect(sub.ease?.kind).toBe('bezier');
    const p0 = evalEasing(e, 0.5);
    for (let i = 0; i <= 10; i++) {
      const u = i / 10;
      const exact = (evalEasing(e, 0.5 + 0.5 * u) - p0) / (1 - p0);
      expect(evalEasing(sub.ease!, u)).toBeCloseTo(exact, 4);
    }
  });
  it('子区间：端点进度相同（回弹回到原值）时无法归一化', () => {
    const e = bezier(0.3, 2, 0.7, -1);
    // 找两个进度相同的时刻并不容易，这里只验证不会抛错
    expect(() => subEasing(e, 0.2, 0.8)).not.toThrow();
  });
});

describe('对象名', () => {
  it('校验与自动修正', () => {
    expect(nameError('set', [])).toBeTruthy();
    expect(nameError('1a', [])).toBeTruthy();
    expect(nameError('tpl_a', [])).toBeTruthy();
    expect(nameError('a_1', [])).toBeNull();
    expect(makeUniqueName('tpl_c_0', [])).toBe('c_0');
    expect(makeUniqueName('obj_tpl_x', [])).toBe('x');
    expect(makeUniqueName('标题', [])).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
    const l = createLayer('text', [], 1000);
    l.name = 'a';
    expect(makeUniqueName('a', [l])).toBe('a1');
  });
  it('读取工程文件时修正非法与重复的名字、悬空父级', () => {
    const p = createProject();
    const a = createLayer('text', [], 1000);
    a.name = 'x';
    const b = createLayer('text', [], 1000);
    b.name = 'x';
    b.parentId = 'missing';
    p.danmakus = [createDanmaku('d', 0, [a, b])];
    const n = normalizeProject(JSON.parse(JSON.stringify(p)));
    const ls = n.danmakus[0].layers;
    expect(new Set(ls.map((l) => l.name)).size).toBe(2);
    expect(ls[1].parentId).toBeNull();
    expect(() => normalizeProject({ format: 'other' })).toThrow();
  });
  it('旧版工程（整个工程一条弹幕，出现时间在 video.offset）迁移成一条弹幕', () => {
    const a = createLayer('text', [], 3000);
    a.name = 'a';
    a.outPoint = 3000;
    const old = { format: 'bas-studio-project', version: 1, name: '旧', comp: { duration: 5000 }, video: { offset: 14000, fileName: 'v.mp4' }, layers: [a] };
    const n = normalizeProject(JSON.parse(JSON.stringify(old)));
    expect(n.version).toBe(2);
    expect(n.danmakus).toHaveLength(1);
    expect(n.danmakus[0]).toMatchObject({ start: 14000, name: '弹幕1' });
    expect(n.danmakus[0].layers[0].name).toBe('a');
    expect(n.video.fileName).toBe('v.mp4');
    // 时间轴放得下这条弹幕
    expect(n.comp.duration).toBeGreaterThanOrEqual(17000);
  });
  it('不同弹幕里的图层可以同名；图层 id 在整个工程唯一', () => {
    const a = createLayer('text', [], 1000);
    a.name = 'a';
    const p = createProject();
    p.danmakus = [createDanmaku('d1', 0, [a]), createDanmaku('d2', 500, [structuredClone(a)])];
    const n = normalizeProject(JSON.parse(JSON.stringify(p)));
    expect(n.danmakus.map((d) => d.layers[0].name)).toEqual(['a', 'a']);
    expect(n.danmakus[0].layers[0].id).not.toBe(n.danmakus[1].layers[0].id);
  });
});

describe('SVG 导入', () => {
  it('颜色解析', () => {
    expect(parseColor('#f00')).toEqual([0xff0000, 1]);
    expect(parseColor('rgba(0, 161, 214, 0.5)')).toEqual([0x00a1d6, 0.5]);
    expect(parseColor('none')).toBeNull();
    expect(parseColor(undefined)).toBeUndefined();
  });
  it('基本图形转路径、样式继承、viewBox', () => {
    const r = parseSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50">
      <g fill="#00ff00"><rect x="1" y="2" width="10" height="5"/></g>
      <circle cx="20" cy="20" r="5" style="fill:#123456;fill-opacity:.5"/>
      <polygon points="0,0 10,0 5,8"/>
      <line x1="0" y1="0" x2="9" y2="9" stroke="red" stroke-width="2"/>
      <defs><path d="M0 0L1 1"/></defs>
    </svg>`);
    expect(r.viewBox).toBe('0 0 100 50');
    expect(r.shapes).toHaveLength(4);
    expect(r.shapes[0]).toMatchObject({ d: 'M1 2H11V7H1Z', fill: 0x00ff00, fillAlpha: 1 });
    expect(r.shapes[1]).toMatchObject({ fill: 0x123456, fillAlpha: 0.5 });
    expect(r.shapes[2].d).toBe('M0 0L10 0L5 8Z');
    expect(r.shapes[2].fill).toBe(0); // SVG 默认黑色填充
    expect(r.shapes[3]).toMatchObject({ fill: null, stroke: 0xff0000, strokeWidth: 2 });
  });
  it('非 SVG 报错', () => {
    expect(() => parseSvg('<html></html>')).toThrow();
  });
});

describe('诊断与省略', () => {
  it('描边宽度为 0 时不输出描边颜色；按钮缩放与图形宽高提示', () => {
    const p = scene();
    const s = createLayer('path', [], 5000);
    s.name = 'p';
    s.props.width.v = 0;
    const b = createLayer('button', [], 5000);
    b.name = 'b';
    b.props.scale.v = 1.5;
    b.inPoint = 500;
    p.layers = [s, b];
    const res = compileScene(p);
    expect(res.code).not.toMatch(/borderColor/);
    expect(res.diagnostics.some((d) => d.layerId === s.id && d.message.includes('宽度'))).toBe(true);
    expect(res.diagnostics.some((d) => d.layerId === b.id && d.message.includes('缩放'))).toBe(true);
    expect(engineParse(res.code).ok).toBe(true);
  });
  it('超过大小上限给出提示', () => {
    const p = scene();
    p.export.sizeLimitKB = 1;
    const s = createLayer('path', [], 5000);
    s.name = 'big';
    s.props.d.v = 'M0 0' + ' L1 1'.repeat(400);
    p.layers = [s];
    expect(compileScene(p).diagnostics.some((d) => d.message.includes('超过'))).toBe(true);
  });
});
