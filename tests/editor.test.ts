// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectionText, defaultStyle, detectSource, parseBatch } from '../src/bas/batch';
import { compileDanmaku } from '../src/bas/compile';
import { parseBas } from '../src/bas/engine';
import { LINEAR } from '../src/model/easing';
import { makeMotion, motions, type Motion } from '../src/model/motion';
import { createDanmaku, createDemoProject, createLayer, createProject, danmakuLength, normalizeProject, uid } from '../src/model/project';
import { findMatches, replaceText } from '../src/model/search';
import { parseLrc, parseSrt } from '../src/model/subtitles';
import { addLayer, deleteDanmakus, deleteLayers, moveLayersBy, removeKeys, renameLayer, setDanmakuStart, setInOut, setProp, setTime, updateLayer } from '../src/store/actions';
import { exportEntries } from '../src/store/compiled';
import { AUTOSAVE_KEY, createDraft, readPref, writePref } from '../src/store/drafts';
import { importDanmakus } from '../src/store/import';
import { clearRange, markRange, selectionRange } from '../src/store/navigation';
import { getState, redo, replaceProject, setState, undo } from '../src/store/store';

const comp = createProject().comp;
const text = (value: string) => createLayer('text', [], 2000, { props: { content: value } });

describe('定时文本与多弹幕', () => {
  it('识别分段 TXT、代码、带元数据的 LRC 和 SRT', () => {
    expect(detectSource('\uFEFF // ===== A · 出现时间 1ms（0:00.001）=====\r\n')).toBe('collection');
    expect(detectSource('def text a { content = "[00:00] A" }')).toBe('bas');
    expect(detectSource('[ar:Test]\r\n[00:01.1]A')).toBe('lrc');
    expect(detectSource('1\r\n00:00:01,000 --> 00:00:02,000\r\nB')).toBe('srt');
  });

  it('LRC 处理多时间戳、同时间双语、空行、毫秒、分行和偏移', () => {
    const lines = '\uFEFF[ar:Test]\r\n[00:01.25][01:01.256]A\r\n[00:01.25]B\r\n[00:04.5]\r\n[offset:+100]';
    expect(parseLrc(lines, 200, 2500)).toEqual([
      { start: 1350, end: 4600, text: 'A\nB' },
      { start: 61356, end: 63856, text: 'A' },
    ]);
  });

  it('提取逐字标签中的纯文字并按时间排序', () => {
    expect(parseLrc('[00:04.5]B\n[00:01.00]<00:01.00>A<00:02.00>1')).toEqual([
      { start: 1000, end: 4500, text: 'A1' },
      { start: 4500, end: 7500, text: 'B' },
    ]);
  });

  it('SRT 跨小时，保留多行与时间，支持逗号和点小数', () => {
    expect(parseSrt('1\r\n01:00:00,200 --> 01:00:02.25\r\n<i>A</i>\r\nB\r\n \r\n02:00.040 --> 02:02.50\nC', -30)).toEqual([
      { start: 120010, end: 122470, text: 'C' },
      { start: 3600170, end: 3602220, text: 'A\nB' },
    ]);
  });

  it('拒绝缺时间、倒置区间、越界或混入坏行的批次', () => {
    expect(() => parseLrc('[00:60.00]A')).toThrow();
    expect(() => parseLrc('[00:01]A\nB')).toThrow(/第 2 行/);
    expect(() => parseLrc('[00:01]A', -2000)).toThrow();
    expect(() => parseSrt('00:01,000 --> 00:00,100\nX')).toThrow();
    expect(() => parseSrt('1\n00:01,000 --> 00:01,100\nX\n2\n00:02,000 --> 00:02,100\nY')).toThrow();
    expect(() => parseBatch('lrc', '[00:01]A', comp, 0, { ...defaultStyle, fontSize: 0 })).toThrow();
  });

  it('SRT 重叠时提示，保持图层字号、位置和颜色', () => {
    const { items, warnings } = parseBatch('srt', '00:01,000 --> 00:04,000\nA\n\n00:03,000 --> 00:04,100\nB', comp,
      20, { ...defaultStyle, fontSize: 4, color: 0xabcdef, y: 15 });
    expect(warnings).toHaveLength(1);
    expect(items.map((d) => [d.start, danmakuLength(d)])).toEqual([[1020, 3000], [3020, 1100]]);
    expect(items[0].layers[0].props).toMatchObject({ position: { v: [50, 15] }, color: { v: 0xabcdef }, fontSize: { v: 4 } });
  });

  it('同名对象跨弹幕可分段往返，隐藏和空弹幕不写入，时间稳定排序', () => {
    const p = createProject();
    p.danmakus = [
      createDanmaku('B · 末尾', 20100, [text('B')]),
      { ...createDanmaku('隐藏', 540, [text('Hidden')]), enabled: false },
      createDanmaku('A', 1250, [text('A')]),
      createDanmaku('C', 1250, [text('C')]),
      createDanmaku('空', 10),
    ];
    const entries = exportEntries(p);
    expect(entries[0].empty).toBe(true);
    const output = collectionText(entries.filter((e) => !e.problem));
    expect(output).not.toContain('Hidden');
    const { items } = parseBatch('collection', '\uFEFF' + output.replace(/\n/g, '\r\n'), comp, -50);
    expect(items.map((d) => [d.name, d.start, d.layers[0].name, d.layers[0].props.content.v])).toEqual([
      ['A', 1200, 'text1', 'A'], ['C', 1200, 'text1', 'C'], ['B · 末尾', 20050, 'text1', 'B'],
    ]);
    expect(new Set(items.map((d) => d.layers[0].id)).size).toBe(3);
  });

  it('多条 BAS 有错误时指明对应条目，不进行部分导入', () => {
    const src = collectionText(exportEntries(createDemoProject()));
    const broken = src + '\n// ===== C · 出现时间 2200ms（0:02.200）=====\ndef text invalid {';
    expect(() => parseBatch('collection', broken, comp)).toThrow(/第 3 条/);
    expect(() => parseBatch('collection', src, comp, -600)).toThrow(/出现时间/);
  });

  it('追加弹幕自动延长合成时间，整批可一步撤销和重做', () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const p = createProject();
    replaceProject(p);
    const { items } = parseBatch('lrc', '[00:03.01]A\n[00:12.00]B', p.comp);
    importDanmakus(items, false);
    expect(getState().project.comp.duration).toBe(15000);
    expect(getState().time).toBe(3010);
    expect(getState().past).toHaveLength(1);
    undo();
    expect(getState().project).toEqual(p);
    redo();
    expect(getState().project.danmakus).toHaveLength(2);
    vi.unstubAllGlobals();
  });
});

describe('图层查找与替换', () => {
  it('区分中文备注和正文，定位文字关键帧相对弹幕的时间', () => {
    const p = createProject();
    const l = text('A');
    l.note = '自定义';
    l.props.content.keys = [{ id: uid('K'), t: 340, v: 'B', ease: LINEAR }];
    p.danmakus = [createDanmaku('C', 1200, [l])];
    expect(findMatches(p, '自定义')[0].field).toBeUndefined();
    expect(findMatches(p, 'b')[0]).toMatchObject({ at: 1540, field: 'content', text: 'B' });
    expect(replaceText(p, 'b', 'X')).toBe(1);
    expect(l.props.content.keys[0].v).toBe('X');
    expect(l.props.content.v).toBe('A');
  });

  it('查找替换按字面处理正则字符、美元符号和按钮，跳过锁定层与空对象', () => {
    const p = createProject();
    const a = text('[a.] [A.]');
    const b = createLayer('button', [], 2000, { props: { text: '[a.]' } });
    const c = { ...text('[a.]'), locked: true };
    const d = { ...text('[a.]'), isNull: true };
    p.danmakus = [createDanmaku('C', 0, [a, b, c, d]), { ...createDanmaku('D', 200, [text('[a.]')]), locked: true }];
    expect(replaceText(p, '[a.]', '$&')).toBe(2);
    expect(a.props.content.v).toBe('$& $&');
    expect(b.props.text.v).toBe('$&');
    expect(c.props.content.v).toBe('[a.]');
    expect(d.props.content.v).toBe('[a.]');
    expect(replaceText(p, '', 'x')).toBe(0);
  });
});

describe('快捷动效和预览', () => {
  for (const kind of Object.keys(motions) as Motion[]) {
    it(kind + ' 按图层入出点写普通关键帧，并能被 BAS 引擎解析', () => {
      const layer = text('X');
      layer.inPoint = 120;
      const result = makeMotion(layer, kind, 'both', 400)!;
      expect(result.keys.map((k) => k.t)).toEqual([120, 520, 1600, 2000]);
      expect(result.keys[1].v).toEqual(layer.props[result.prop].v);
      layer.props[result.prop].keys = result.keys;
      const dm = createDanmaku('A', 2000, [layer]);
      const output = compileDanmaku(createProject(), dm);
      expect(parseBas(output.code).ok).toBe(true);
      expect(normalizeProject({ ...createProject(), danmakus: [dm] }).danmakus[0].layers[0]).toEqual(layer);
    });
  }

  it('短片段无重复帧，冲突、锁定和不支持的属性跳过', () => {
    const l = text('X');
    l.outPoint = 200;
    expect(makeMotion(l, 'rise', 'both', 400)?.keys.map((k) => k.t)).toEqual([0, 100, 200]);
    l.props.alpha.keys = makeMotion(l, 'fade', 'in', 50)!.keys;
    expect(makeMotion(l, 'fade', 'in', 50)).toBeNull();
    expect(makeMotion(l, 'fade', 'out', 50)?.keys.map((k) => k.t)).toEqual([0, 50, 150, 200]);
    l.locked = true;
    expect(makeMotion(l, 'pop', 'in', 50)).toBeNull();
    expect(makeMotion(createLayer('path', [], 500), 'pop', 'in', 50)).toBeNull();
  });

  it('预览选区取跨弹幕图层总范围，标记可清除，切换工程重置', () => {
    const p = createProject();
    const a = text('A');
    a.inPoint = 50;
    const b = text('B');
    p.danmakus = [createDanmaku('A', 310, [a]), createDanmaku('B', 4000, [b])];
    replaceProject(p);
    expect(selectionRange()).toEqual({ start: 310, end: 2310 });
    setState({ selLayers: [a.id, b.id] });
    expect(selectionRange()).toEqual({ start: 360, end: 6000 });
    setTime(1500);
    markRange('start');
    setTime(3000);
    markRange('end');
    expect(getState().range).toEqual({ start: 1500, end: 3000 });
    markRange('start');
    expect(getState().range?.start).toBe(1500);
    clearRange();
    expect(getState().range).toBeNull();
    markRange('end');
    replaceProject(createProject());
    expect(getState().range).toBeNull();
  });

  it('从空工程直接创建图层只需一次撤销', () => {
    replaceProject(createProject());
    addLayer('text');
    expect(getState().project.danmakus[0].layers.length).toBe(1);
    undo();
    expect(getState().project.danmakus).toHaveLength(0);
  });
});

describe('草稿保护', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem(AUTOSAVE_KEY);
  });

  it('保留无法解析的原始草稿，只有显式选择原版本才能覆盖', () => {
    localStorage.setItem(AUTOSAVE_KEY, '{');
    const draft = createDraft();
    expect(draft.status).toBe('corrupt');
    expect(draft.write(createProject())).toBe('corrupt');
    expect(localStorage.getItem(AUTOSAVE_KEY)).toBe('{');
    expect(draft.write(createProject(), '{')).toBe('saved');
    expect(createDraft().initial?.format).toBe('bas-studio-project');
  });

  it('第二个标签页不能覆盖较新的自动保存，冲突确认期间再变动仍拒绝写入', () => {
    const first = createDraft();
    const second = createDraft();
    expect(first.write(createProject('A'))).toBe('saved');
    expect(second.changed()).toBe(true);
    const version = localStorage.getItem(AUTOSAVE_KEY);
    expect(second.write(createProject('B'))).toBe('conflict');
    first.write(createProject('C'));
    expect(second.write(createProject('B'), version)).toBe('conflict');
    expect(createDraft().initial?.name).toBe('C');
  });

  it('浏览器禁用存储时不阻断编辑', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error(); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error(); });
    expect(readPref('demo')).toBeNull();
    expect(() => writePref('demo', '1')).not.toThrow();
    expect(createDraft().write(createProject())).toBe('blocked');
  });
});

describe('锁定与旧工程校验', () => {
  it('锁定层禁止删除、属性、重命名、调时和关键帧编辑，解锁后恢复', () => {
    const p = createDemoProject();
    const d = p.danmakus[0];
    const a = d.layers[0];
    const keyId = a.props.alpha.keys![0].id;
    a.locked = true;
    d.layers.push(text('B'));
    replaceProject(p);
    deleteDanmakus([d.id]);
    deleteLayers([a.id]);
    setProp(a.id, 'content', 'X');
    setInOut(a.id, 55, null);
    moveLayersBy([a.id], 1);
    expect(renameLayer(a.id, 'changed')).toMatch(/解锁/);
    removeKeys([{ layerId: a.id, propId: 'alpha', keyId }]);
    expect(getState().project).toBe(p);
    updateLayer(a.id, { locked: false });
    setProp(a.id, 'content', 'X');
    expect(getState().project.danmakus[0].layers[0].props.content.v).toBe('X');
  });

  it('整条锁定后禁止插层、改出现时间和子级编辑', () => {
    const p = createDemoProject();
    const d = p.danmakus[0];
    d.locked = true;
    replaceProject(p);
    expect(addLayer('text')).toBe('');
    setDanmakuStart(d.id, 200);
    deleteLayers([d.layers[0].id]);
    setProp(d.layers[0].id, 'position', [10, 20]);
    expect(getState().project).toBe(p);
  });

  it('结构异常的工程或不合法草稿不会被静默转换为空工程', () => {
    const p = createDemoProject();
    expect(() => normalizeProject({ ...p, danmakus: 'error' })).toThrow();
    expect(() => normalizeProject({ ...p, comp: { width: 0 } })).toThrow();
    expect(() => normalizeProject({ ...p, version: 3 })).toThrow();
    p.danmakus[0].layers[0].props.position.v = 'oops';
    expect(() => normalizeProject(p)).toThrow(/position/);
  });

  it('导入拼接工程时修复重复的弹幕、图层和关键帧标识', () => {
    const p = createDemoProject();
    p.danmakus = [p.danmakus[0], structuredClone(p.danmakus[0])];
    const [a, b] = normalizeProject(p).danmakus;
    expect(a.id).not.toBe(b.id);
    expect(a.layers[0].id).not.toBe(b.layers[0].id);
    expect(a.layers[0].props.position.keys![0].id).not.toBe(b.layers[0].props.position.keys![0].id);
  });
});
