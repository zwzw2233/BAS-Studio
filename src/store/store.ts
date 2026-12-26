import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import { createDemoProject, normalizeProject } from '../model/project';
import type { Project } from '../model/types';

export interface KeyRef {
  layerId: string;
  propId: string;
  keyId: string;
}

export type DialogKind = 'import' | 'comp' | 'help' | 'svg' | null;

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
  showGrid: boolean;
  showSafe: boolean;
}

const AUTOSAVE_KEY = 'bas-studio-public:autosave';
const PREFS_KEY = 'bas-studio-public:prefs';

function loadInitialProject(): Project {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (raw) return normalizeProject(JSON.parse(raw));
  } catch {
    /* 自动保存损坏时回到示例工程 */
  }
  return createDemoProject();
}

interface Prefs {
  pxPerSec?: number;
  snap?: boolean;
  loop?: boolean;
  showGrid?: boolean;
  showSafe?: boolean;
}
function loadPrefs(): Prefs {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') as Prefs;
  } catch {
    return {};
  }
}

const prefs = loadPrefs();

const initialProject = loadInitialProject();

export const useStudio = create<StudioState>()(() => ({
  project: initialProject,
  past: [],
  future: [],
  mergeKey: null,
  time: 0,
  playing: false,
  loop: prefs.loop ?? true,
  snap: prefs.snap ?? true,
  selDanmaku: initialProject.danmakus[0]?.id ?? null,
  selLayers: [],
  selKeys: [],
  expanded: Object.fromEntries(initialProject.danmakus.filter((d) => d.layers.length <= 8).map((d) => [d.id, true])),
  hoverLayer: null,
  pxPerSec: prefs.pxPerSec ?? 120,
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

export function undo() {
  const s = getState();
  const prev = s.past[s.past.length - 1];
  if (!prev) return;
  setState({ project: prev, past: s.past.slice(0, -1), future: [s.project, ...s.future], mergeKey: null });
  sanitizeSelection();
}

export function redo() {
  const s = getState();
  const next = s.future[0];
  if (!next) return;
  setState({ project: next, past: [...s.past, s.project], future: s.future.slice(1), mergeKey: null });
  sanitizeSelection();
}

export function replaceProject(p: Project, keepHistory = false, at?: { time?: number; selDanmaku?: string | null }) {
  const s = getState();
  const time = at?.time ?? 0;
  setState({
    project: p,
    past: keepHistory ? [...s.past, s.project] : [],
    future: [],
    mergeKey: null,
    selDanmaku: at?.selDanmaku ?? p.danmakus[0]?.id ?? null,
    selLayers: [],
    selKeys: [],
    time,
    viewStart: Math.max(0, time - 1000),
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
useStudio.subscribe((s, prev) => {
  if (s.project !== prev.project) {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(getState().project));
      } catch {
        /* 空间不足等情况忽略，用户仍可手动保存工程文件 */
      }
    }, 600);
  }
  if (
    s.pxPerSec !== prev.pxPerSec ||
    s.snap !== prev.snap ||
    s.loop !== prev.loop ||
    s.showGrid !== prev.showGrid ||
    s.showSafe !== prev.showSafe
  ) {
    const p: Prefs = { pxPerSec: s.pxPerSec, snap: s.snap, loop: s.loop, showGrid: s.showGrid, showSafe: s.showSafe };
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    } catch {
      /* 忽略 */
    }
  }
});

export function flushAutosave() {
  window.clearTimeout(saveTimer);
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(getState().project));
  } catch {
    /* 忽略 */
  }
}
