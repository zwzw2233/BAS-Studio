// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { LINEAR } from '../src/model/easing';
import { createDanmaku, createLayer, createProject, uid } from '../src/model/project';
import { parseKeyTimeInput, parseMsInput } from '../src/model/time';
import type { Layer, PropValue } from '../src/model/types';
import {
  addDanmaku,
  addLayer,
  allKeyRefs,
  deleteDanmakus,
  keyTiming,
  moveKeyframes,
  renameLayer,
  selectDanmaku,
  setDanmakuStart,
  setInOutAbs,
  setProp,
  setTime,
  toggleStopwatch,
} from '../src/store/actions';
import { getState, redo, replaceProject, undo } from '../src/store/store';

const kf = (t: number, v: PropValue) => ({ id: uid('K'), t, v, ease: LINEAR });
const dmByName = (n: string) => getState().project.danmakus.find((d) => d.name === n)!;

function textLayer(name: string): Layer {
  const l = createLayer('text', [], 2000, { props: { content: name } });
  l.name = name;
  l.outPoint = 2000;
  l.props.position.keys = [kf(0, [10, 10]), kf(500, [20, 20])];
  return l;
}

describe('出现时间输入', () => {
  it('纯数字按毫秒，也接受 1:23.456 / 83.5s', () => {
    expect(parseMsInput('83456')).toBe(83456);
    expect(parseMsInput(' 1500.4 ')).toBe(1500);
    expect(parseMsInput('1:23.456')).toBe(83456);
    expect(parseMsInput('83.5s')).toBe(83500);
    expect(parseMsInput('83456ms')).toBe(83456);
    expect(parseMsInput('-5')).toBeNull();
    expect(parseMsInput('abc')).toBeNull();
    expect(parseMsInput('')).toBeNull();
  });
});

describe('关键帧调时', () => {
  beforeEach(() => {
    const project = createProject('调时');
    project.comp.fps = 48;
    const second = textLayer('second');
    second.props.position.keys = [kf(150, [20, 30]), kf(850, [70, 50])];
    project.danmakus = [createDanmaku('A', 1000, [textLayer('first')]), createDanmaku('B', 2000, [second])];
    replaceProject(project);
  });

  it('识别视频时间和带符号的毫秒偏移', () => {
    expect(parseKeyTimeInput('17225', 1000)).toBe(17225);
    expect(parseKeyTimeInput('0:17.225', 1000)).toBe(17225);
    expect(parseKeyTimeInput('17.225s', 1000)).toBe(17225);
    expect(parseKeyTimeInput('+80', 1000)).toBe(1080);
    expect(parseKeyTimeInput('-40ms', 1000)).toBe(960);
    expect(parseKeyTimeInput('+0.5s', 1000)).toBe(1500);
    expect(parseKeyTimeInput('+-10', 1000)).toBeNull();
    expect(parseKeyTimeInput('abc', 1000)).toBeNull();
  });

  it('跨弹幕多选取最早的绝对时间为起点，整体移动只需一次撤销', () => {
    const refs = allKeyRefs().reverse();
    const original = getState().project;
    expect(keyTiming(original, refs)?.start).toBe(1000);
    moveKeyframes(refs, { time: 1375 });
    expect(dmByName('A').layers[0].props.position.keys!.map((key) => key.t)).toEqual([375, 875]);
    expect(dmByName('B').layers[0].props.position.keys!.map((key) => key.t)).toEqual([525, 1225]);
    expect(dmByName('B').layers[0].outPoint).toBe(2000);
    undo();
    expect(getState().project).toBe(original);
    redo();
    expect(keyTiming(getState().project, refs)?.start).toBe(1375);
  });

  it('用最早的局部时间和最晚的视频时间限制整组移动', () => {
    const refs = allKeyRefs().slice(1);
    moveKeyframes(refs, { time: 0 });
    expect(dmByName('A').layers[0].props.position.keys![1].t).toBe(350);
    expect(dmByName('B').layers[0].props.position.keys!.map((key) => key.t)).toEqual([0, 700]);
    moveKeyframes(refs, { time: 9999 });
    expect(dmByName('B').layers[0].props.position.keys!.map((key) => key.t)).toEqual([7300, 8000]);
    expect(keyTiming(getState().project, refs)?.maxDelta).toBe(0);
  });

  it('48fps 连移 48 帧恰好一秒，保留原来的毫秒偏移和关键帧值', () => {
    const refs = allKeyRefs().slice(2);
    for (let step = 0; step < 48; step++) moveKeyframes(refs, { frames: 1 });
    expect(dmByName('B').layers[0].props.position.keys!.map((key) => key.t)).toEqual([1150, 1850]);
    moveKeyframes(refs, { frames: -10 });
    moveKeyframes(refs, { frames: 10 });
    expect(dmByName('B').layers[0].props.position.keys![0]).toMatchObject({ t: 1150, v: [20, 30], ease: LINEAR });
  });

  it('同属性冲突时整组不动，未选的关键帧不会被覆盖', () => {
    const original = getState().project;
    const refs = allKeyRefs();
    moveKeyframes([refs[0], refs[2]], { time: 1500 });
    expect(getState().project).toBe(original);
    expect(getState().past).toHaveLength(0);
    moveKeyframes(refs, { time: 1500 });
    expect(dmByName('A').layers[0].props.position.keys!.map((key) => key.t)).toEqual([500, 1000]);
  });

  it('跳过锁定的弹幕和图层，全部锁定时不产生撤销记录', () => {
    const project = structuredClone(getState().project);
    project.danmakus[0].locked = true;
    project.danmakus[1].layers.push({ ...textLayer('locked'), locked: true });
    replaceProject(project);
    const refs = allKeyRefs();
    expect(keyTiming(project, refs)?.start).toBe(2150);
    moveKeyframes([refs[0], refs[4]], { time: 9000 });
    expect(getState().past).toHaveLength(0);
    moveKeyframes(refs, { time: 2600 });
    expect(dmByName('A').layers[0].props.position.keys![0].t).toBe(0);
    expect(dmByName('B').layers[0].props.position.keys![0].t).toBe(600);
    expect(dmByName('B').layers[1].props.position.keys![0].t).toBe(0);
  });
});

describe('一条条弹幕', () => {
  beforeEach(() => {
    const p = createProject('t');
    p.comp.duration = 10000;
    p.danmakus = [createDanmaku('A', 1000, [textLayer('a')])];
    replaceProject(p);
  });

  it('按出现时间新建弹幕：插在正确位置、时间轴放得下、成为当前弹幕', () => {
    const src = textLayer('b');
    const id = addDanmaku({ name: 'B', start: 14000, layers: [src] });
    const p = getState().project;
    expect(p.danmakus.map((d) => d.name)).toEqual(['A', 'B']);
    expect(dmByName('B').start).toBe(14000);
    // 图层时间相对弹幕，不随出现时间改变
    expect(dmByName('B').layers[0].inPoint).toBe(0);
    // 克隆后加入：新 id，原对象不被修改
    expect(dmByName('B').layers[0].id).not.toBe(src.id);
    expect(p.comp.duration).toBeGreaterThanOrEqual(16000);
    expect(getState().selDanmaku).toBe(id);
    addDanmaku({ name: 'C', start: 500 });
    expect(getState().project.danmakus.map((d) => d.name)).toEqual(['C', 'A', 'B']);
  });

  it('不同弹幕里的图层可以同名，同一条里不行', () => {
    addDanmaku({ name: 'B', start: 3000, layers: [textLayer('a')] });
    expect(dmByName('B').layers[0].name).toBe('a');
    const id = dmByName('B').layers[0].id;
    addLayer('text');
    const other = dmByName('B').layers.find((l) => l.id !== id)!;
    expect(renameLayer(other.id, 'a')).toBe('名称重复');
  });

  it('关键帧按所在弹幕的相对时间记录；改出现时间整条一起移动', () => {
    const a = dmByName('A').layers[0];
    setTime(1700); // 相对 A 是 700ms
    setProp(a.id, 'position', [50, 50]);
    expect(dmByName('A').layers[0].props.position.keys!.map((k) => k.t)).toEqual([0, 500, 700]);
    toggleStopwatch(a.id, 'alpha');
    expect(dmByName('A').layers[0].props.alpha.keys![0].t).toBe(700);
    setInOutAbs(a.id, 1200, 2500); // 视频时间 → 相对 200 / 1500
    expect([dmByName('A').layers[0].inPoint, dmByName('A').layers[0].outPoint]).toEqual([200, 1500]);
    setDanmakuStart(dmByName('A').id, 5000);
    expect(dmByName('A').start).toBe(5000);
    expect(dmByName('A').layers[0].inPoint).toBe(200);
  });

  it('新建图层放进当前弹幕，入点在时间指针处', () => {
    selectDanmaku(dmByName('A').id);
    setTime(1800);
    const id = addLayer('text');
    const l = dmByName('A').layers.find((x) => x.id === id)!;
    expect(l.inPoint).toBe(800);
    expect(getState().selDanmaku).toBe(dmByName('A').id);
  });

  it('没有弹幕时添加图层会在时间指针处建一条', () => {
    replaceProject(createProject('empty'));
    setTime(3000);
    addLayer('text');
    const p = getState().project;
    expect(p.danmakus).toHaveLength(1);
    expect(p.danmakus[0].start).toBe(3000);
    expect(p.danmakus[0].layers[0].inPoint).toBe(0);
  });

  it('删除弹幕可以撤销', () => {
    const before = getState().project;
    deleteDanmakus([dmByName('A').id]);
    expect(getState().project.danmakus).toHaveLength(0);
    undo();
    expect(getState().project).toBe(before);
  });
});
