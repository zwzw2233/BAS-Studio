import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import { createDemoProject, locateLayer } from '../model/project';
import type { Project } from '../model/types';
import { createDraft, readPref, rememberProject, writePref, type SaveStatus } from './drafts';

export interface KeyRef {
  layerId: string;
  propId: string;
  keyId: string;
}

export type DialogKind = 'import' | 'comp' | 'help' | 'svg' | 'drafts' | 'queue' | 'find' | null;

export interface VideoState {
  url: string | null;
  name: string | null;
  duration: number;
  muted: boolean;
  volume: number;
}

export interface Toast {
  id: number;
  text: string;
  level: 'info' | 'ok' | 'warn' | 'error';
}

export interface StudioState {
  project: Project;
  past: Project[];
  future: Project[];
  mergeKey: string | null;

  /** 当前时间指针（毫秒） */
  time: number;
  playing: boolean;
  range: { start: number; end: number } | null;
  saveStatus: SaveStatus;
  /** 小屏的时间轴与右侧面板共用一个区域 */
  mobilePanel: 'timeline' | 'side';
  loop: boolean;
  snap: boolean;

  /** 当前弹幕：代码面板显示它、新建图层放进它 */
  selDanmaku: string | null;
  selLayers: string[];
  selKeys: KeyRef[];
  /** 时间轴里展开的弹幕 / 图层 */
  expanded: Record<string, boolean>;
  hoverLayer: string | null;

  /** 时间轴缩放：每秒多少像素；viewStart 为轨道区左边缘对应的时间 */
  pxPerSec: number;
  viewStart: number;

  video: VideoState;
  rightTab: 'props' | 'code';
  dialog: DialogKind;
  toast: Toast | null;
  largePreview: boolean;
  showGrid: boolean;
  showSafe: boolean;
}

const PREFS_KEY = 'bas-studio-public:prefs';
const CURSOR_KEY = 'bas-studio-public:cursor';

interface Prefs {
  pxPerSec?: number;
  snap?: boolean;
  loop?: boolean;
  showGrid?: boolean;
  showSafe?: boolean;
}
function loadPrefs(): Prefs {
  try {
    const value = JSON.parse(readPref(PREFS_KEY) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

const prefs = loadPrefs();

const draft = createDraft();
const initialProject = draft.initial ?? createDemoProject();
export const DEMO_TIME = 1800;

function defaultExpansion(p: Project) {
  return Object.fromEntries(p.danmakus.filter((d, i) => d.layers.length <= 8 && (i === 0 || p.danmakus.length <= 20)).map((d) => [d.id, true]));
}

function loadCursor(p: Project) {
  const first = p.danmakus[0];
  try {
    const v = JSON.parse(readPref(CURSOR_KEY) || 'null');
    if (first && v?.first === first.id && Number.isFinite(v.time)) {
      const dm = p.danmakus.find((d) => d.id === v.dm) ?? first;
      const layer = v.layer && locateLayer(p, v.layer)?.dm.id === dm.id ? v.layer : null;
      return { time: Math.max(0, Math.min(p.comp.duration, v.time)), dm: dm.id, layer };
    }
  } catch {
    // 丢弃失效的位置，工程仍然照常加载。
  }
  const demo = p.name === '示例工程' && first?.layers[0]?.name === 'title' && first?.layers[0]?.props.content?.v === 'BAS Studio';
  const time = demo ? Math.min(DEMO_TIME, p.comp.duration) : (first?.start ?? 0);
  return { time, dm: first?.id ?? null, layer: null };
}

const cursor = loadCursor(initialProject);
const initialExpansion = defaultExpansion(initialProject);
if (cursor.layer && cursor.dm) initialExpansion[cursor.dm] = true;

export const useStudio = create<StudioState>()(() => ({
  project: initialProject,
  past: [],
  future: [],
  mergeKey: null,
  time: cursor.time,
  largePreview: false,
  saveStatus: draft.status,
  mobilePanel: 'timeline',
  range: null,
  playing: false,
  loop: prefs.loop ?? true,
  snap: prefs.snap ?? true,
  selDanmaku: cursor.dm,
  selLayers: cursor.layer ? [cursor.layer] : [],
  selKeys: [],
  expanded: initialExpansion,
  hoverLayer: null,
  pxPerSec: prefs.pxPerSec && prefs.pxPerSec > 0 && prefs.pxPerSec <= 3000 ? prefs.pxPerSec : 80,
  viewStart: 0,
  video: { url: null, name: null, duration: 0, muted: false, volume: 0.8 },
  rightTab: 'props',
  dialog: null,
  toast: null,
  showGrid: prefs.showGrid ?? false,
  showSafe: prefs.showSafe ?? false,
}));

export const getState = () => useStudio.getState();
export const setState = useStudio.setState;

// ---------------------------------------------------------------------------
// 修改工程 + 撤销/重做
// ---------------------------------------------------------------------------

export interface ApplyOpts {
  /** 相同 merge 键的连续修改合并为一步撤销（拖拽、连续输入） */
  merge?: string;
}

export function apply(recipe: (d: Draft<Project>) => void, opts: ApplyOpts = {}) {
  const s = getState();
  const next = produce(s.project, recipe);
  if (next === s.project) return;
  const merging = !!opts.merge && opts.merge === s.mergeKey;
  setState({
    project: next,
    past: merging ? s.past : [...s.past.slice(-199), s.project],
    future: [],
    mergeKey: opts.merge ?? null,
  });
  sanitizeSelection();
}

/** 结束当前的合并（例如松开鼠标），下一次修改重新记一步 */
export function endMerge() {
  if (getState().mergeKey) setState({ mergeKey: null });
}

/** 切换或撤销到另一个参考文件时，停止使用当前文件，避免跟着错误的音轨对时。 */
function referenceFor(project: Project): VideoState {
  const { video } = getState();
  if (!video.url || project.video.fileName === video.name) return video;
  URL.revokeObjectURL(video.url);
  return { ...video, url: null, name: null, duration: 0 };
}

export function undo() {
  const s = getState();
  const prev = s.past[s.past.length - 1];
  if (!prev) return;
  setState({ project: prev, video: referenceFor(prev), playing: false, past: s.past.slice(0, -1), future: [s.project, ...s.future], mergeKey: null });
  sanitizeSelection();
}

export function redo() {
  const s = getState();
  const next = s.future[0];
  if (!next) return;
  setState({ project: next, video: referenceFor(next), playing: false, past: [...s.past, s.project], future: s.future.slice(1), mergeKey: null });
  sanitizeSelection();
}

export function replaceProject(p: Project, keepHistory = false, at?: { time?: number; selDanmaku?: string | null }) {
  const s = getState();
  const time = Math.max(0, Math.min(p.comp.duration, at?.time ?? p.danmakus[0]?.start ?? 0));
  if (keepHistory && s.project !== p && s.saveStatus !== 'demo' && (s.project.danmakus.length || s.project.name !== '未命名工程')) {
    void rememberProject(s.project).catch(() => toast('无法备份上一个工程，仍可用撤销找回。请下载工程文件留存。', 'warn'));
  }
  setState({
    project: p,
    video: referenceFor(p),
    past: keepHistory ? [...s.past.slice(-199), s.project] : [],
    playing: false,
    largePreview: false,
    range: null,
    expanded: defaultExpansion(p),
    hoverLayer: null,
    mobilePanel: 'timeline',
    future: [],
    mergeKey: null,
    selDanmaku: at?.selDanmaku ?? p.danmakus[0]?.id ?? null,
    selLayers: [],
    selKeys: [],
    time,
    viewStart: time <= 2000 ? 0 : Math.max(0, time - 1000),
  });
}

/** 去掉指向已删除弹幕/图层/关键帧的选择 */
export function sanitizeSelection() {
  const s = getState();
  const layers = new Map(s.project.danmakus.flatMap((d) => d.layers.map((l) => [l.id, l] as const)));
  const selLayers = s.selLayers.filter((id) => layers.has(id));
  const selKeys = s.selKeys.filter((k) => {
    const l = layers.get(k.layerId);
    return !!l?.props[k.propId]?.keys?.some((x) => x.id === k.keyId);
  });
  const selDanmaku = s.selDanmaku && s.project.danmakus.some((d) => d.id === s.selDanmaku) ? s.selDanmaku : (s.project.danmakus[0]?.id ?? null);
  if (selLayers.length !== s.selLayers.length || selKeys.length !== s.selKeys.length || selDanmaku !== s.selDanmaku) {
    setState({ selLayers, selKeys, selDanmaku });
  }
}

export function toast(text: string, level: Toast['level'] = 'info') {
  setState({ toast: { id: Date.now() + Math.random(), text, level } });
}

// ---------------------------------------------------------------------------
// 自动保存 / 偏好
// ---------------------------------------------------------------------------

let saveTimer: number | undefined;
let dirty = false;

useStudio.subscribe((s, prev) => {
  if (s.project !== prev.project) {
    dirty = true;
    if (s.range && s.range.end > s.project.comp.duration) setState({ range: null });
    if (s.time > s.project.comp.duration) setState({ time: s.project.comp.duration });
    window.clearTimeout(saveTimer);
    if (s.saveStatus !== 'conflict' && s.saveStatus !== 'corrupt') {
      if (s.saveStatus !== 'blocked') setState({ saveStatus: 'pending' });
      saveTimer = window.setTimeout(() => flushAutosave(), 600);
    }
  }
  if (
    s.pxPerSec !== prev.pxPerSec ||
    s.snap !== prev.snap ||
    s.loop !== prev.loop ||
    s.showGrid !== prev.showGrid ||
    s.showSafe !== prev.showSafe
  ) {
    const p: Prefs = { pxPerSec: s.pxPerSec, snap: s.snap, loop: s.loop, showGrid: s.showGrid, showSafe: s.showSafe };
    writePref(PREFS_KEY, JSON.stringify(p));
  }
});

export function checkDraft() {
  if (draft.changed()) setState({ saveStatus: 'conflict' });
}

export function flushAutosave(overwrite?: string | null) {
  window.clearTimeout(saveTimer);
  if (dirty || overwrite !== undefined) {
    const saveStatus = draft.write(getState().project, overwrite);
    dirty = saveStatus !== 'saved';
    setState({ saveStatus });
  }
  const s = getState();
  if (s.saveStatus === 'saved' && !draft.changed()) {
    writePref(CURSOR_KEY, JSON.stringify({ first: s.project.danmakus[0]?.id, time: s.time, dm: s.selDanmaku, layer: s.selLayers[0] }));
  }
}

export function hasUnsavedWork() {
  return dirty;
}
