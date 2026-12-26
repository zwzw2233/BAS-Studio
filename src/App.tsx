import { useEffect, useRef, useState } from 'react';
import { bezier } from './model/easing';
import { valueAt } from './model/evaluate';
import { allLayers, locateLayer } from './model/project';
import { getSpec } from './model/props';
import type { Vec2 } from './model/types';
import {
  activeDanmaku,
  deleteDanmakus,
  deleteLayers,
  duplicateDanmaku,
  duplicateLayers,
  gotoNextKey,
  gotoPrevKey,
  moveKeyframes,
  moveLayersBy,
  removeKeys,
  setInOutAbs,
  setKeysEase,
  setPropMany,
  setTime,
  shiftLayers,
  stepFrames,
  topmostSelected,
} from './store/actions';
import { copySelection, pasteClipboard } from './store/clipboard';
import { useProblemCount } from './store/compiled';
import { togglePlay } from './store/playback';
import { endMerge, flushAutosave, getState, redo, setState, toast, undo, useStudio } from './store/store';
import { CodePanel, copyCode } from './ui/CodePanel';
import { CompDialog, HelpDialog, ImportDialog } from './ui/Dialogs';
import { Icon } from './ui/icons';
import { Inspector, importSvgFile } from './ui/Inspector';
import { Timeline } from './ui/Timeline';
import { Toolbar, openProjectFile, pickProjectFile, saveProjectFile } from './ui/Toolbar';
import { Viewer } from './ui/Viewer';
import { newGesture } from './ui/widgets';

/** 正在输入文字：这时快捷键不生效（复选框、滑块、下拉框不算） */
function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (t.isContentEditable || t.tagName === 'TEXTAREA') return true;
  if (t.tagName === 'INPUT') return /^(text|search|url|tel|email|password|number|)$/.test((t as HTMLInputElement).type);
  return false;
}

/** 下拉框、滑块、复选框自己会用到的按键 */
const CONTROL_KEYS = new Set([' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
function isControl(t: HTMLElement | null) {
  if (!t) return false;
  return t.tagName === 'SELECT' || (t.tagName === 'INPUT' && /^(range|checkbox|radio)$/.test((t as HTMLInputElement).type));
}

let nudgeTimer: number | undefined;

function onKey(e: KeyboardEvent) {
  const s = getState();
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key;

  // 这些在输入框里也生效
  if (ctrl && k.toLowerCase() === 's') {
    e.preventDefault();
    saveProjectFile();
    return;
  }
  if (ctrl && k.toLowerCase() === 'o') {
    e.preventDefault();
    pickProjectFile();
    return;
  }
  if (isTyping(e) || s.dialog) return;
  const target = e.target as HTMLElement | null;
  if (isControl(target) && !ctrl && CONTROL_KEYS.has(k)) return;
  const btn = target?.closest?.('button') as HTMLButtonElement | null;
  if (btn && (k === ' ' || k === 'Enter')) {
    // 键盘 Tab 过去的按钮：空格/回车交给按钮本身；鼠标点出来的焦点：让出焦点，按键照常当快捷键
    if (btn.matches(':focus-visible')) return;
    btn.blur();
  }

  if (ctrl && k.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
    return;
  }
  if (ctrl && k.toLowerCase() === 'y') {
    e.preventDefault();
    redo();
    return;
  }
  if (ctrl && e.shiftKey && k.toLowerCase() === 'c') {
    e.preventDefault();
    copyCode();
    return;
  }
  if (ctrl && !e.shiftKey && k.toLowerCase() === 'c') {
    // 选中了文字（例如代码面板）时走浏览器自带的复制
    if (String(window.getSelection() ?? '').length > 0) return;
    if (copySelection()) e.preventDefault();
    return;
  }
  if (ctrl && k.toLowerCase() === 'v') {
    if (pasteClipboard()) e.preventDefault();
    return;
  }
  if (ctrl && k.toLowerCase() === 'd') {
    e.preventDefault();
    if (s.selLayers.length) duplicateLayers(s.selLayers);
    else if (s.selDanmaku) duplicateDanmaku(s.selDanmaku);
    return;
  }
  if (ctrl && k.toLowerCase() === 'a') {
    // 全选当前弹幕里的图层
    e.preventDefault();
    const dm = activeDanmaku();
    if (dm) setState({ selLayers: dm.layers.map((l) => l.id), selKeys: [], expanded: { ...s.expanded, [dm.id]: true } });
    return;
  }
  if (ctrl && (k === ']' || k === '[')) {
    e.preventDefault();
    moveLayersBy(s.selLayers, k === ']' ? -1 : 1);
    return;
  }
  if (ctrl && (k === 'ArrowLeft' || k === 'ArrowRight')) {
    e.preventDefault();
    stepFrames((k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1));
    return;
  }
  if (ctrl) return;
  if (e.altKey && s.selKeys.length && (k === 'ArrowLeft' || k === 'ArrowRight')) {
    e.preventDefault();
    moveKeyframes(s.selKeys, { frames: (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1) });
    return;
  }

  switch (k) {
    case ' ':
      e.preventDefault();
      togglePlay();
      return;
    case 'Home':
      e.preventDefault();
      setTime(0);
      return;
    case 'End':
      e.preventDefault();
      setTime(s.project.comp.duration);
      return;
    case 'PageUp':
    case 'PageDown':
      e.preventDefault();
      stepFrames((k === 'PageUp' ? -1 : 1) * (e.shiftKey ? 10 : 1));
      return;
    case 'j':
    case 'J':
      gotoPrevKey();
      return;
    case 'k':
    case 'K':
      gotoNextKey();
      return;
    case 'Delete':
    case 'Backspace':
      e.preventDefault();
      if (s.selKeys.length) removeKeys(s.selKeys);
      else if (s.selLayers.length) deleteLayers(s.selLayers);
      else if (s.selDanmaku) {
        const dm = s.project.danmakus.find((d) => d.id === s.selDanmaku);
        deleteDanmakus([s.selDanmaku]);
        if (dm) toast(`已删除弹幕“${dm.name}”（Ctrl+Z 可撤销）`, 'info');
      }
      return;
    case 'Escape':
      setState({ selKeys: [], selLayers: s.selKeys.length ? s.selLayers : [] });
      return;
    case 'F9':
      e.preventDefault();
      setKeysEase(s.selKeys, bezier(0.33, 0, 0.67, 1));
      return;
    case 'u':
    case 'U': {
      // 展开/收起选中的图层；没选图层就展开/收起当前弹幕
      const ids = s.selLayers.length ? s.selLayers : s.selDanmaku ? [s.selDanmaku] : [];
      const exp = { ...s.expanded };
      const open = !ids.every((id) => exp[id]);
      for (const id of ids) exp[id] = open;
      setState({ expanded: exp });
      return;
    }
    case '[':
    case ']': {
      const ids = s.selLayers;
      if (!ids.length) return;
      const g = newGesture('bracket');
      if (e.altKey) {
        e.preventDefault();
        for (const id of ids) setInOutAbs(id, k === '[' ? s.time : null, k === ']' ? s.time : null, g);
      } else {
        // 平移图层，让入点/出点对齐时间指针（换算成相对所在弹幕的时间）
        const found = ids.map((id) => locateLayer(s.project, id)).filter((x): x is NonNullable<typeof x> => !!x);
        const base = new Map(found.map((r) => [r.layer.id, r.layer]));
        for (const r of found) shiftLayers([r.layer.id], s.time - r.dm.start - (k === '[' ? r.layer.inPoint : r.layer.outPoint), base, g);
      }
      endMerge();
      return;
    }
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown': {
      const ids = topmostSelected(s.selLayers, allLayers(s.project)).filter((id) => {
        const r = locateLayer(s.project, id);
        return r && !r.layer.locked && !r.dm.locked;
      });
      if (!ids.length) return;
      e.preventDefault();
      const d = e.shiftKey ? 1 : 0.1;
      const dx = k === 'ArrowLeft' ? -d : k === 'ArrowRight' ? d : 0;
      const dy = k === 'ArrowUp' ? -d : k === 'ArrowDown' ? d : 0;
      const updates = [];
      for (const id of ids) {
        const r = locateLayer(s.project, id)!;
        const l = r.layer;
        const v = valueAt(l.props.position, getSpec(l.type, 'position')!, Math.max(0, s.time - r.dm.start)) as Vec2;
        updates.push({ layerId: id, propId: 'position', value: [Math.round((v[0] + dx) * 1000) / 1000, Math.round((v[1] + dy) * 1000) / 1000] as Vec2 });
      }
      setPropMany(updates, 'nudge');
      window.clearTimeout(nudgeTimer);
      // 只结束微移自己的合并，不要打断别的正在进行的拖动
      nudgeTimer = window.setTimeout(() => getState().mergeKey === 'nudge' && endMerge(), 600);
      return;
    }
  }
  // Alt+[ 在部分键盘布局下 key 不是 '['，用 code 兜底
  if (e.altKey && (e.code === 'BracketLeft' || e.code === 'BracketRight') && s.selLayers.length) {
    e.preventDefault();
    const g = newGesture('bracket');
    for (const id of s.selLayers) setInOutAbs(id, e.code === 'BracketLeft' ? s.time : null, e.code === 'BracketRight' ? s.time : null, g);
    endMerge();
  }
}

function Toasts() {
  const t = useStudio((s) => s.toast);
  useEffect(() => {
    if (!t) return;
    const h = window.setTimeout(() => setState({ toast: null }), t.level === 'error' || t.level === 'warn' ? 4500 : 2600);
    return () => window.clearTimeout(h);
  }, [t]);
  if (!t) return null;
  return (
    <div className={'toast ' + t.level} onClick={() => setState({ toast: null })}>
      {t.text}
    </div>
  );
}

function useSplit(key: string, init: number, min: number, max: number) {
  const [v, setV] = useState(() => {
    const s = Number(localStorage.getItem(key));
    return Number.isFinite(s) && s >= min && s <= max ? s : init;
  });
  useEffect(() => {
    localStorage.setItem(key, String(Math.round(v)));
  }, [key, v]);
  return [v, setV] as const;
}

export function App() {
  const dialog = useStudio((s) => s.dialog);
  const rightTab = useStudio((s) => s.rightTab);
  const { count: problems, error: hasError } = useProblemCount();
  const [tlH, setTlH] = useSplit('bas-studio-public:tl-h', 300, 140, 900);
  const [sideW, setSideW] = useSplit('bas-studio-public:side-w', 350, 260, 800);
  const [importText, setImportText] = useState<string | undefined>(undefined);
  const [importName, setImportName] = useState<string | undefined>(undefined);
  const dragDepth = useRef(0);
  const [dropHint, setDropHint] = useState(false);

  useEffect(() => {
    // 鼠标点按钮/复选框时不抢焦点，否则之后按空格会再次触发那个按钮
    const keepFocus = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (document.activeElement?.closest('.key-time')) return;
      if (t?.closest?.('button, input[type="checkbox"]')) e.preventDefault();
    };
    document.addEventListener('mousedown', keepFocus, true);
    window.addEventListener('keydown', onKey);
    const save = () => flushAutosave();
    window.addEventListener('beforeunload', save);
    return () => {
      document.removeEventListener('mousedown', keepFocus, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', save);
    };
  }, []);

  const splitDrag = (axis: 'h' | 'v') => (e: React.PointerEvent) => {
    const start = axis === 'h' ? e.clientY : e.clientX;
    const base = axis === 'h' ? tlH : sideW;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const d = (axis === 'h' ? ev.clientY : ev.clientX) - start;
      if (axis === 'h') setTlH(Math.min(900, Math.max(140, base - d)));
      else setSideW(Math.min(800, Math.max(260, base - d)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDropHint(false);
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    const name = f.name.toLowerCase();
    if (name.endsWith('.svg')) importSvgFile(f, undefined);
    else if (name.endsWith('.json')) openProjectFile(f);
    else if (name.endsWith('.txt') || name.endsWith('.bas')) {
      setImportText(await f.text());
      setImportName(f.name.replace(/\.(bas\.)?txt$/i, '').replace(/\.bas$/i, ''));
      setState({ dialog: 'import' });
    } else if (f.type.startsWith('video/') || f.type.startsWith('audio/')) {
      const old = getState().video.url;
      if (old) URL.revokeObjectURL(old);
      setState({ video: { ...getState().video, url: URL.createObjectURL(f), name: f.name, duration: 0 } });
      toast(`已载入参考视频 ${f.name}`, 'ok');
    } else toast('不支持的文件类型：' + f.name, 'warn');
  };

  return (
    <div
      className="app"
      style={{ ['--tl-h' as string]: tlH + 'px', ['--side-w' as string]: sideW + 'px' }}
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        dragDepth.current++;
        setDropHint(true);
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDropHint(false);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <Toolbar />
      <Viewer />
      <div className="splitter-v" onPointerDown={splitDrag('v')} />
      <div className="panel side">
        <div className="tabs">
          <button className={'tab' + (rightTab === 'props' ? ' active' : '')} onClick={() => setState({ rightTab: 'props' })}>
            属性
          </button>
          <button className={'tab' + (rightTab === 'code' ? ' active' : '')} onClick={() => setState({ rightTab: 'code' })}>
            <Icon name="code" size={12} /> 代码
            {problems > 0 && <span className={'badge' + (hasError ? ' err' : '')}>{problems}</span>}
          </button>
        </div>
        <div className="side-body">{rightTab === 'props' ? <Inspector /> : <CodePanel />}</div>
      </div>
      <div className="splitter-h" onPointerDown={splitDrag('h')} />
      <Timeline />
      {dialog === 'import' && <ImportDialog initial={importText} initialName={importName} />}
      {dialog === 'comp' && <CompDialog />}
      {dialog === 'help' && <HelpDialog />}
      <Toasts />
      {dropHint && (
        <div className="modal-back" style={{ pointerEvents: 'none' }}>
          <div className="modal" style={{ width: 420, padding: 24, textAlign: 'center' }}>
            松开以导入：SVG → 图形图层，.json → 工程，.txt → BAS 代码，视频/音频 → 参考视频
          </div>
        </div>
      )}
    </div>
  );
}
