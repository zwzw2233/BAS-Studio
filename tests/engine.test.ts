// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  BasSolvedStageRenderer,
  PreviewEngine,
  createCssPreview,
  engineAvailable,
  enginePre,
  parseBas,
  pretreat,
} from '../src/bas/engine';
import { evaluateBasAtTime, evaluateCssEasing } from '../src/bas/bas-engine/evaluator';
import { delayedPaths, labels } from './helpers/samples';

describe('内置自研 BAS 渲染引擎（与 bas-editor 同源）', () => {
  it('不依赖外部 window.BasDanmaku / jQuery，开箱可用', () => {
    expect(engineAvailable()).toBe(true);
    expect((window as unknown as Record<string, unknown>).BasDanmaku).toBeUndefined();
    expect((window as unknown as Record<string, unknown>).jQuery).toBeUndefined();
  });

  it('CSS 缓动求值精确（含无效缓动回退到 ease）', () => {
    expect(evaluateCssEasing('linear', 0.4)).toBeCloseTo(0.4, 5);
    expect(evaluateCssEasing('ease-out', 0.5)).toBeGreaterThan(0.6);
    expect(evaluateCssEasing('cubic-bezier(0.22,1,0.36,1)', 0.5)).toBeGreaterThan(0.8);
    expect(evaluateCssEasing('steps(4,end)', 0.3)).toBeCloseTo(0.25, 5);
    expect(evaluateCssEasing('steps(4,start)', 0.1)).toBeCloseTo(0.25, 5);
    expect(evaluateCssEasing('invalid', 0.5)).toBeCloseTo(evaluateCssEasing('ease', 0.5), 5);
  });

  it('精确时间求解器：延迟 0s 出现、位置插值、瞬时内容切换与生命周期', () => {
    const code = `
def text delayed {
    content = "3"
    x = 50%
    y = 60%
    alpha = 0
    zIndex = 3
    duration = 5s
}
set delayed {} 1s
then set delayed { alpha = 1 content = "2" } 0s
then set delayed { y = 40% } 1s, "linear"
then set delayed { content = "GO!" } 1s
`;
    const r = parseBas(code);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const dm = pretreat(r.dm);

    const f05 = evaluateBasAtTime(dm, 0.5, 800, 450).byName.get('delayed')!;
    expect(f05.alive).toBe(true);
    expect(f05.alpha).toBeCloseTo(0, 5);
    expect(f05.yPx).toBeCloseTo(270, 2);
    expect(f05.content).toBe('3');

    const f15 = evaluateBasAtTime(dm, 1.5, 800, 450).byName.get('delayed')!;
    expect(f15.alive).toBe(true);
    expect(f15.alpha).toBeCloseTo(1, 5);
    expect(f15.yPx).toBeCloseTo(225, 2);
    expect(f15.content).toBe('2');

    const f25 = evaluateBasAtTime(dm, 2.5, 800, 450).byName.get('delayed')!;
    expect(f25.alive).toBe(true);
    expect(f25.yPx).toBeCloseTo(180, 2);
    expect(f25.content).toBe('GO!');

    expect(evaluateBasAtTime(dm, 5.0, 800, 450).byName.get('delayed')).toBeUndefined();
  });

  it('solver 与 css 两种渲染模式均产出兼容的 .bas-danmaku DOM 与 data-dmid', () => {
    const parsed = parseBas(labels);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const pre = enginePre(parsed.dm);

    const solverHost = document.createElement('div');
    Object.defineProperty(solverHost, 'clientWidth', { value: 800 });
    Object.defineProperty(solverHost, 'clientHeight', { value: 450 });
    const preview = new PreviewEngine(solverHost, 'solver');
    preview.setDanmakus([{ pre, stime: 0 }]);
    preview.seek(1500);

    const wrap = solverHost.querySelector(`[data-dmid="${pre.dmid}"]`);
    expect(wrap).toBeTruthy();
    const l1 = wrap?.querySelector('.bas-danmaku-item--label1') as HTMLElement | null;
    expect(l1?.style.zIndex).toBe('6');
    expect(l1?.style.opacity).toBe('1');
    preview.destroy();

    const cssHost = document.createElement('div');
    const css = createCssPreview(cssHost, delayedPaths, 'css1');
    css.seek(0.45);
    expect(cssHost.querySelector('[data-dmid="css1"] .bas-danmaku-item--p4')).toBeTruthy();
    css.destroy();
  });

  it('BasSolvedStageRenderer 直接渲染多条弹幕并保持后出现的在上层', () => {
    const r1 = parseBas('def text a { content = "先" color = 0xff0000 }');
    const r2 = parseBas('def text a { content = "后" color = 0x0000ff }');
    expect(r1.ok && r2.ok).toBe(true);
    if (!r1.ok || !r2.ok) return;
    const dm1 = { ...enginePre(r1.dm), stime: 1 };
    const dm2 = { ...enginePre(r2.dm), stime: 2 };

    const host = document.createElement('div');
    const renderer = new BasSolvedStageRenderer({ container: host });
    renderer.renderFrame([dm1, dm2], 2.5, 800, 450);

    const wraps = [...host.querySelectorAll('[data-dmid]')];
    expect(wraps).toHaveLength(2);
    expect((wraps[0].querySelector('.bas-danmaku-item') as HTMLElement).style.color).toMatch(/255, 0, 0|#ff0000/);
    expect((wraps[1].querySelector('.bas-danmaku-item') as HTMLElement).style.color).toMatch(/0, 0, 255|#0000ff/);
    renderer.destroy();
  });
});
