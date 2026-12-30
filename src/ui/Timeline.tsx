import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fmtNum } from '../bas/format';
import { EASING_PRESETS, easingLabel } from '../model/easing';
import { valueAt } from '../model/evaluate';
import { danmakuLength } from '../model/project';
import { PROPS, type PropSpec } from '../model/props';
import { formatTime, parseTimeInput } from '../model/time';
import type { Danmaku, Easing, Keyframe, Layer, PropValue, Vec2 } from '../model/types';
import {
  allKeyRefs,
  deleteDanmakus,
  deleteLayers,
  dragKeys,
  duplicateDanmaku,
  duplicateLayers,
  gotoNextKey,
  gotoPrevKey,
  keyTiming,
  moveKeyframes,
  moveLayer,
  moveLayersBy,
  removeKeys,
  renameLayer,
  selectDanmaku,
  selectKeys,
  selectLayer,
  setDanmakuStart,
  setInOut,
  setInOutAbs,
  setKeysEase,
  setParent,
  setTime,
  shiftLayers,
  snapTime,
  snapshotKeys,
  stepFrames,
  toggleKeyAtTime,
  toggleStopwatch,
  updateDanmaku,
  updateLayer,
  type KeySnapshot,
} from '../store/actions';
import { seekWhilePlaying, togglePlay } from '../store/playback';
import { clearRange, markRange, previewSelection, selectionRange } from '../store/navigation';
import { endMerge, getState, setState, toast, useStudio, type KeyRef } from '../store/store';
import { copyDanmakuCode } from './CodePanel';
import { Icon } from './icons';
import { positionForReparent } from './Viewer';
import { MsField, newGesture, useMenu, type MenuEntry } from './widgets';

export const LAYER_COLOR = (l: Layer) =>
  l.isNull ? 'var(--null-layer)' : l.type === 'text' ? 'var(--text-layer)' : l.type === 'path' ? 'var(--path-layer)' : 'var(--button-layer)';

const DM_COLORS = ['#ad99ff', '#48dabd', '#fa9e72', '#dd8bd5', '#6bbdf7', '#eec55b', '#f57e97', '#a0d36a'];
export const DANMAKU_COLOR = (i: number) => DM_COLORS[i % DM_COLORS.length];

/** 轨道区左侧留白，让 0 秒处的关键帧完整可见 */
export const LEFT_PAD = 10;

/** 显示用的属性值 */
export function fmtValue(spec: PropSpec, v: PropValue): string {
  switch (spec.kind) {
    case 'vec2percent':
      return `${fmtNum((v as Vec2)[0], 2)}%, ${fmtNum((v as Vec2)[1], 2)}%`;
    case 'vec2':
      return `${fmtNum((v as Vec2)[0], 3)}, ${fmtNum((v as Vec2)[1], 3)}`;
    case 'color':
      return '#' + ((v as number) & 0xffffff).toString(16).padStart(6, '0');
    case 'percent':
      return fmtNum(v as number, 2) + '%';
    case 'number':
      return fmtNum(v as number, spec.digits > 2 ? 3 : spec.digits) + (spec.unit && spec.unit !== 'px' ? spec.unit : '');
    default:
      return JSON.stringify(String(v)).slice(1, -1);
  }
}

function pickStep(pxPerSec: number): [number, number] {
  const steps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000];
  for (const s of steps) {
    if ((s * pxPerSec) / 1000 >= 72) {
      const minor = s / (String(s).startsWith('2') ? 4 : 5);
      return [s, minor];
    }
  }
  let major = 120000;
  while (major * pxPerSec / 1000 < 72) major *= 2;
  return [major, major / 6];
}

function tickLabel(ms: number, major: number) {
  const s = ms / 1000;
  if (major >= 1000) {
    const m = Math.floor(s / 60);
    const ss = Math.round(s % 60);
    return m ? `${m}:${String(ss).padStart(2, '0')}` : `${ss}s`;
  }
  return `${Number(s.toFixed(3))}s`;
}

// ---------------------------------------------------------------------------
// 顶部工具条
// ---------------------------------------------------------------------------

function TimeDisplay() {
  const time = useStudio((s) => s.time);
  const fps = useStudio((s) => s.project.comp.fps);
  const [edit, setEdit] = useState<string | null>(null);
  const commit = () => {
    if (edit !== null) {
      const v = parseTimeInput(edit);
      if (v !== null) setTime(v);
    }
    setEdit(null);
  };
  return (
    <>
      <span className="timecode" onClick={() => edit === null && setEdit(formatTime(time))} title="点击输入时间（视频时间）">
        {edit !== null ? (
          <input
            autoFocus
            value={edit}
            onChange={(e) => setEdit(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setEdit(null);
              e.stopPropagation();
            }}
          />
        ) : (
          formatTime(time)
        )}
      </span>
      <span className="frame-no">
        帧 {Math.round(time / (1000 / fps))} · {Math.round(time)}ms
      </span>
    </>
  );
}

function PlayButton() {
  const playing = useStudio((s) => s.playing);
  return (
    <button className="btn icon play-control" title="播放 / 暂停（空格）" onClick={togglePlay}>
      <Icon name={playing ? 'pause' : 'play'} />
    </button>
  );
}

function RangeControl({ onFit }: { onFit: () => void }) {
  const range = useStudio((s) => s.range);
  const { open, node } = useMenu();
  const span = range && formatTime(range.start) + ' – ' + formatTime(range.end);
  return (
    <>
      <button className={'btn small range-toggle' + (range ? ' on' : '')} aria-pressed={!!range}
        title={span ? '预览区间 ' + span : '设置预览区间（I / O），Shift+空格预览所选'}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          open(r.left, r.bottom + 4, [
            { heading: span || '设置预览区间' },
            { label: '预览选中的图层或弹幕', kbd: 'Shift+空格', disabled: !selectionRange(), onClick: previewSelection },
            { label: '放大所选片段', disabled: !selectionRange() && !range, onClick: onFit },
            { label: '指针处设为起点', kbd: 'I', onClick: () => markRange('start') },
            { label: '指针处设为终点', kbd: 'O', onClick: () => markRange('end') },
            { label: '清除区间', kbd: 'Alt+O', disabled: !range, onClick: clearRange },
          ]);
        }}>
        <Icon name="range" /><span>区间</span>
      </button>
      {node}
    </>
  );
}

function KeyTimeTools({ refs }: { refs: KeyRef[] }) {
  const project = useStudio((s) => s.project);
  const timing = keyTiming(project, refs);
  if (!timing) return <span className="muted">已锁定，解锁后可调整关键帧时间</span>;
  const { keys, start, minDelta, maxDelta } = timing;
  const group = keys.length > 1;
  return (
    <>
      <span className="key-time-label" title={group ? '以最早的可移动关键帧为起点，保持相对间隔' : '关键帧在视频中的时间'}>
        <Icon name="diamondFill" size={12} />
        {group ? '整组起点' : '关键帧'}
      </span>
      <MsField
        key={refs.map((ref) => ref.keyId).join('|')}
        value={start}
        width={76}
        relative
        title="关键帧时间，输入 +80 或 -40 可按毫秒平移"
        onCommit={(time) => moveKeyframes(refs, { time })}
      />
      <span>ms</span>
      <button className="btn small solid" disabled={minDelta === 0} title="提前一帧（Alt+←，按住 Shift 提前十帧）" onClick={(event) => moveKeyframes(refs, { frames: event.shiftKey ? -10 : -1 })}>
        −1帧
      </button>
      <button className="btn small solid" disabled={maxDelta === 0} title="延后一帧（Alt+→，按住 Shift 延后十帧）" onClick={(event) => moveKeyframes(refs, { frames: event.shiftKey ? 10 : 1 })}>
        +1帧
      </button>
      <button className="btn small solid" title={group ? '把整组起点移到时间指针' : '把关键帧移到时间指针'} onClick={() => moveKeyframes(refs, { time: getState().time })}>
        对齐指针
      </button>
    </>
  );
}

// ---------------------------------------------------------------------------
// 标尺
// ---------------------------------------------------------------------------

function Ruler({ width }: { width: number }) {
  const pxPerSec = useStudio((s) => s.pxPerSec);
  const range = useStudio((s) => s.range);
  const viewStart = useStudio((s) => s.viewStart);
  const duration = useStudio((s) => s.project.comp.duration);
  const ref = useRef<HTMLCanvasElement>(null);
  const scrub = useRef(false);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.max(1, width * dpr);
    c.height = 25 * dpr;
    c.style.width = width + 'px';
    c.style.height = '25px';
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, width, 25);
    const [major, minor] = pickStep(pxPerSec);
    const x = (t: number) => ((t - viewStart) * pxPerSec) / 1000 + LEFT_PAD;
    const endX = x(duration);
    if (range) {
      const left = x(range.start);
      const w = x(range.end) - left;
      g.fillStyle = 'rgba(99,221,246,.16)';
      g.fillRect(left, 0, w, 25);
      g.fillStyle = '#63ddf6';
      g.fillRect(left, 0, w, 2);
      g.fillRect(left, 0, 2, 25);
      g.fillRect(left + w - 2, 0, 2, 25);
    }
    if (endX < width) {
      g.fillStyle = 'rgba(0,0,0,.28)';
      g.fillRect(Math.max(0, endX), 0, width - endX, 25);
    }
    g.strokeStyle = '#4a5059';
    g.fillStyle = '#a6b2c4';
    g.font = '11px Consolas, monospace';
    g.textBaseline = 'top';
    const t0 = Math.floor(viewStart / minor) * minor;
    const t1 = viewStart + (width * 1000) / pxPerSec;
    g.beginPath();
    for (let t = t0; t <= t1; t += minor) {
      if (t < 0) continue;
      const xx = Math.round(x(t)) + 0.5;
      const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
      g.moveTo(xx, isMajor ? 12 : 18);
      g.lineTo(xx, 25);
      if (isMajor) g.fillText(tickLabel(t, major), xx + 3, 3);
    }
    g.stroke();
  }, [width, pxPerSec, viewStart, duration, range]);

  const timeAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const s = getState();
    return snapTime(s.viewStart + ((clientX - r.left - LEFT_PAD) * 1000) / s.pxPerSec);
  };
  const go = (clientX: number) => {
    const t = Math.min(getState().project.comp.duration, timeAt(clientX));
    if (getState().playing) seekWhilePlaying(t);
    else setTime(t);
  };
  return (
    <div
      className="ruler"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        scrub.current = true;
        go(e.clientX);
      }}
      onPointerMove={(e) => scrub.current && go(e.clientX)}
      onPointerUp={() => (scrub.current = false)}
      onPointerCancel={() => (scrub.current = false)}
    >
      <canvas ref={ref} />
    </div>
  );
}

function CTI({ width }: { width: number }) {
  const time = useStudio((s) => s.time);
  const pxPerSec = useStudio((s) => s.pxPerSec);
  const viewStart = useStudio((s) => s.viewStart);
  const playing = useStudio((s) => s.playing);
  const x = ((time - viewStart) * pxPerSec) / 1000 + LEFT_PAD;
  // 跳转到视野外时自动翻页，单独平移视野时则保留用户选取的位置。
  const last = useRef({ time: -1, width: 0 });
  useEffect(() => {
    const changed = time !== last.current.time || width !== last.current.width;
    last.current = { time, width };
    if ((!changed && !playing) || width <= 40) return;
    if (x > width - 8 || x < 0) setState({ viewStart: Math.max(0, time - (width * 200) / pxPerSec) });
  }, [x, playing, width, time, pxPerSec]);
  if (x < -2 || x > width + 2) return null;
  return (
    <div className="cti" style={{ left: x }}>
      <div className="cti-head" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 左侧：弹幕行 / 图层行 / 属性行
// ---------------------------------------------------------------------------

function descendants(layers: Layer[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const l of layers) {
      if (l.parentId && out.has(l.parentId) && !out.has(l.id)) {
        out.add(l.id);
        grew = true;
      }
    }
  }
  return out;
}

function toggleExpand(id: string) {
  const ex = getState().expanded;
  setState({ expanded: { ...ex, [id]: !ex[id] } });
}

const DanmakuLeft = memo(function DanmakuLeft({ dm, index, selected, expanded }: { dm: Danmaku; index: number; selected: boolean; expanded: boolean }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const { open, node } = useMenu();
  const commitRename = () => {
    if (renaming !== null && renaming.trim() && renaming !== dm.name) updateDanmaku(dm.id, { name: renaming.trim() });
    setRenaming(null);
  };
  const menu = (x: number, y: number) => {
    const items: MenuEntry[] = [
      { label: '复制这条弹幕的代码', onClick: () => copyDanmakuCode(dm.id) },
      { sep: true },
      { label: '重命名', kbd: '双击', disabled: dm.locked, onClick: () => setRenaming(dm.name) },
      { label: '出现时间设为时间指针', disabled: dm.locked, onClick: () => setDanmakuStart(dm.id, getState().time) },
      { label: '复制弹幕', onClick: () => duplicateDanmaku(dm.id) },
      { label: expanded ? '收起' : '展开图层', onClick: () => toggleExpand(dm.id) },
      { sep: true },
      { label: dm.enabled ? '隐藏（不预览）' : '显示', onClick: () => updateDanmaku(dm.id, { enabled: !dm.enabled }) },
      { label: dm.locked ? '解锁' : '锁定', onClick: () => updateDanmaku(dm.id, { locked: !dm.locked }) },
      { sep: true },
      { label: '删除这条弹幕', disabled: dm.locked || dm.layers.some((l) => l.locked), kbd: 'Delete', onClick: () => deleteDanmakus([dm.id]) },
    ];
    open(x, y, items);
  };
  return (
    <div className={'tl-row dm' + (selected ? ' sel' : '')} data-dm-row={dm.id}>
      <div
        className={'dm-left' + (dm.enabled ? '' : ' disabled')}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button,select,input') || e.button !== 0) return;
          selectDanmaku(dm.id);
        }}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest('button,select,input')) return;
          if (!dm.locked) setRenaming(dm.name);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          selectDanmaku(dm.id);
          menu(e.clientX, e.clientY);
        }}
      >
        <button className={'expander' + (expanded ? ' open' : '')} title={expanded ? '收起' : `展开（${dm.layers.length} 个图层）`} onClick={() => toggleExpand(dm.id)}>
          <Icon name="chevron" />
        </button>
        <span className="dm-swatch" style={{ background: DANMAKU_COLOR(index) }} />
        <span className="dm-name" title={`${dm.name}：出现时间 ${dm.start}ms，${dm.layers.length} 个图层`}>
          {renaming !== null ? (
            <input
              autoFocus
              value={renaming}
              onChange={(e) => setRenaming(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') setRenaming(null);
                e.stopPropagation();
              }}
            />
          ) : (
            <>
              {dm.name}
              <span className="note">{dm.layers.length} 层</span>
            </>
          )}
        </span>
        <button className={'sw' + (dm.enabled ? ' on' : '')} title="显示 / 隐藏这条弹幕（隐藏的不预览、不导出）" onClick={() => updateDanmaku(dm.id, { enabled: !dm.enabled })}>
          <Icon name={dm.enabled ? 'eye' : 'eyeOff'} />
        </button>
        <button className={'sw' + (dm.locked ? ' on' : '')} title={dm.locked ? '解锁弹幕' : '锁定弹幕及所有图层'} onClick={() => updateDanmaku(dm.id, { locked: !dm.locked })}>
          <Icon name={dm.locked ? 'lock' : 'unlock'} />
        </button>
        <button className="dm-start" title={'跳至出现时间（' + dm.start + 'ms）'} onClick={() => { selectDanmaku(dm.id); setTime(dm.start); }}>
          {formatTime(dm.start)}
        </button>
      </div>
      {node}
    </div>
  );
});

const LayerLeft = memo(function LayerLeft({
  dm,
  layer,
  index,
  selected,
  expanded,
  onReorderStart,
  dropMark,
}: {
  dm: Danmaku;
  layer: Layer;
  index: number;
  selected: boolean;
  expanded: boolean;
  onReorderStart: (e: React.PointerEvent, dmId: string, id: string, index: number) => void;
  dropMark: 'before' | 'after' | null;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const { open, node } = useMenu();
  const layers = dm.layers;
  const excluded = descendants(layers, layer.id);
  const parentOptions = layers.filter((l) => l.type === 'text' && !excluded.has(l.id));

  const commitRename = () => {
    if (renaming === null) return;
    if (renaming !== layer.name) {
      const err = renameLayer(layer.id, renaming);
      if (err) toast(err, 'warn');
    }
    setRenaming(null);
  };

  const menu = (x: number, y: number) => {
    const items: MenuEntry[] = [
      { label: '重命名', kbd: '双击', onClick: () => setRenaming(layer.name) },
      { label: '复制图层', kbd: 'Ctrl+D', onClick: () => duplicateLayers(getState().selLayers.includes(layer.id) ? getState().selLayers : [layer.id]) },
      { label: '上移一层', onClick: () => moveLayersBy([layer.id], -1), disabled: index === 0 },
      { label: '下移一层', onClick: () => moveLayersBy([layer.id], 1), disabled: index === layers.length - 1 },
      { sep: true },
      { label: '入点设为当前时间', kbd: 'Alt+[', onClick: () => setInOutAbs(layer.id, getState().time, null) },
      { label: '出点设为当前时间', kbd: 'Alt+]', onClick: () => setInOutAbs(layer.id, null, getState().time) },
      { label: '选中本层全部关键帧', onClick: () => selectKeys(allKeyRefs([layer.id])) },
      { sep: true },
      { label: layer.enabled ? '隐藏（不导出）' : '显示', onClick: () => updateLayer(layer.id, { enabled: !layer.enabled }) },
      { label: layer.locked ? '解锁' : '锁定', onClick: () => updateLayer(layer.id, { locked: !layer.locked }) },
      { sep: true },
      { label: '删除图层', kbd: 'Delete', onClick: () => deleteLayers(getState().selLayers.includes(layer.id) ? getState().selLayers : [layer.id]) },
    ];
    open(x, y, items);
  };

  return (
    <div className={'tl-row' + (selected ? ' sel' : '')} data-layer-index={index} data-layer-id={layer.id} data-dm-id={dm.id}>
      <div
        className={'layer-left' + (layer.enabled ? '' : ' disabled') + (dropMark ? ' drop-' + dropMark : '')}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button,select,input')) return;
          if (e.button !== 0) return;
          selectLayer(layer.id, e.shiftKey || e.ctrlKey ? 'toggle' : getState().selLayers.includes(layer.id) ? 'add' : 'replace');
          if (!dm.locked && !layer.locked) onReorderStart(e, dm.id, layer.id, index);
        }}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest('button,select,input')) return;
          if (!dm.locked && !layer.locked) setRenaming(layer.name);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!getState().selLayers.includes(layer.id)) selectLayer(layer.id);
          menu(e.clientX, e.clientY);
        }}
      >
        <button className={'expander' + (expanded ? ' open' : '')} title="展开属性" onClick={() => toggleExpand(layer.id)}>
          <Icon name="chevron" />
        </button>
        <span className="type-dot" style={{ background: LAYER_COLOR(layer) }} />
        <span className="layer-name" title={layer.note || layer.name}>
          {renaming !== null ? (
            <input
              autoFocus
              value={renaming}
              onChange={(e) => setRenaming(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') setRenaming(null);
                e.stopPropagation();
              }}
            />
          ) : (
            <>
              {layer.name}
              {layer.note && <span className="note">{layer.note}</span>}
            </>
          )}
        </span>
        <button className={'sw' + (layer.enabled ? ' on' : '')} disabled={dm.locked} title="显示 / 隐藏（隐藏的图层不导出）" onClick={() => updateLayer(layer.id, { enabled: !layer.enabled })}>
          <Icon name={layer.enabled ? 'eye' : 'eyeOff'} />
        </button>
        <button className={'sw' + (layer.locked ? ' on' : '')} title={layer.locked ? '解锁图层' : '锁定图层'} disabled={dm.locked} onClick={() => updateLayer(layer.id, { locked: !layer.locked })}>
          <Icon name={layer.locked ? 'lock' : 'unlock'} />
        </button>
        <select
          className="sel parent-sel"
          disabled={dm.locked || layer.locked}
          data-parent-sel={layer.id}
          value={layer.parentId ?? ''}
          title="父级（同一条弹幕里的文本图层）"
          onChange={(e) => {
            e.currentTarget.blur();
            const pid = e.target.value || null;
            const pos = positionForReparent(layer.id, pid);
            setParent(layer.id, pid, pos ?? undefined);
            if (!pos && !layer.props.position.keys) toast('子级坐标改为相对父级文字框的百分比，可在画面中拖回位置', 'info');
          }}
        >
          <option value="">无父级</option>
          {parentOptions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      {node}
    </div>
  );
});

function PropValueLabel({ dm, layer, spec }: { dm: Danmaku; layer: Layer; spec: PropSpec }) {
  const time = useStudio((s) => s.time);
  const v = valueAt(layer.props[spec.id], spec, time - dm.start);
  if (spec.kind === 'color') {
    const c = '#' + ((v as number) & 0xffffff).toString(16).padStart(6, '0');
    return (
      <span className="pv" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <span style={{ width: 10, height: 10, borderRadius: 2, background: c, display: 'inline-block' }} />
        {c}
      </span>
    );
  }
  return <span className="pv">{fmtValue(spec, v)}</span>;
}

function PropLeft({ dm, layer, spec, selected }: { dm: Danmaku; layer: Layer; spec: PropSpec; selected: boolean }) {
  const st = layer.props[spec.id];
  const animated = !!st.keys;
  const rel = useStudio((s) => s.time) - dm.start;
  const onKey = !!st.keys?.some((k) => Math.abs(k.t - rel) < 0.5);
  const prev = st.keys ? [...st.keys].reverse().find((k) => k.t < rel - 0.5) : undefined;
  const next = st.keys?.find((k) => k.t > rel + 0.5);
  return (
    <div className={'tl-row prop' + (selected ? ' sel' : '')}>
      <div className="prop-left">
        <button
          disabled={dm.locked || layer.locked}
          className={'stopwatch' + (animated ? ' on' : '')}
          title={animated ? '关闭码表（删除全部关键帧）' : '开启码表（在当前时间建关键帧）'}
          onClick={() => toggleStopwatch(layer.id, spec.id)}
        >
          <Icon name="stopwatch" />
        </button>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={spec.hint}>
          {spec.label}
          {spec.anim === 'step' && <span className="muted"> · 定格</span>}
        </span>
        <PropValueLabel dm={dm} layer={layer} spec={spec} />
        <span className="kf-nav">
          <button className="btn" disabled={!prev} title="上一个关键帧" onClick={() => prev && setTime(dm.start + prev.t)}>
            <Icon name="prevFrame" size={12} />
          </button>
          <button className={'btn' + (onKey ? ' has' : '')} disabled={dm.locked || layer.locked} title="在当前时间添加/删除关键帧" onClick={() => toggleKeyAtTime(layer.id, spec.id)}>
            <Icon name={onKey ? 'diamondFill' : 'diamond'} size={11} />
          </button>
          <button className="btn" disabled={!next} title="下一个关键帧" onClick={() => next && setTime(dm.start + next.t)}>
            <Icon name="nextFrame" size={12} />
          </button>
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 右侧：弹幕条 / 图层条 / 关键帧（都画在视频时间上）
// ---------------------------------------------------------------------------

const KEY_SHAPES = {
  linear: 'M5.5 0.5L10.5 5.5L5.5 10.5L0.5 5.5Z',
  bezier: 'M5.5 0.5C8.8 0.5 10.5 2.2 10.5 5.5C10.5 8.8 8.8 10.5 5.5 10.5C2.2 10.5 0.5 8.8 0.5 5.5C0.5 2.2 2.2 0.5 5.5 0.5Z',
  hold: 'M1 1H10V10H1Z',
  steps: 'M1 1H10V10H1Z',
};

function keyShape(keys: Keyframe[], i: number, spec: PropSpec) {
  if (spec.anim === 'step') return KEY_SHAPES.hold;
  const e: Easing = i < keys.length - 1 ? keys[i].ease : (keys[i - 1]?.ease ?? keys[i].ease);
  return KEY_SHAPES[e.kind];
}

interface TrackCtx {
  x: (t: number) => number;
  pxPerSec: number;
}

function DanmakuTrack({ dm, index, selected, ctx }: { dm: Danmaku; index: number; selected: boolean; ctx: TrackCtx }) {
  const len = Math.max(danmakuLength(dm), 1);
  const x0 = ctx.x(dm.start);
  const x1 = ctx.x(dm.start + len);
  const drag = useRef<{ startX: number; base: number; key: string; moved: boolean } | null>(null);
  return (
    <div className={'tl-row dm' + (selected ? ' sel' : '')}>
      <div
        className={'dm-bar' + (x1 - x0 < 42 ? ' short' : '') + (selected ? ' sel' : '') + (dm.locked ? ' locked' : '') + (dm.enabled ? '' : ' disabled')}
        data-dm-bar={dm.id}
        style={{ left: x0, width: Math.max(6, x1 - x0), ['--track' as string]: DANMAKU_COLOR(index) }}
        title={`${dm.name}  出现 ${formatTime(dm.start)}（${dm.start}ms）→ ${formatTime(dm.start + len)}；拖动改出现时间，双击展开`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          selectDanmaku(dm.id);
          if (dm.locked) return;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { startX: e.clientX, base: dm.start, key: newGesture('dm'), moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.startX;
          if (!d.moved && Math.abs(dx) < 3) return;
          d.moved = true;
          setDanmakuStart(dm.id, snapTime(d.base + (dx * 1000) / getState().pxPerSec), d.key);
        }}
        onPointerUp={() => {
          if (drag.current?.moved) endMerge();
          drag.current = null;
        }}
        onDoubleClick={() => toggleExpand(dm.id)}
      >
        {dm.name}
        <span className="dm-bar-time">{formatTime(dm.start)}</span>
      </div>
    </div>
  );
}

interface KeyInteractions {
  selKeyIds: Set<string>;
  onKeyDown: (event: React.PointerEvent, refs: KeyRef[], absT: number) => void;
  onKeyMenu: (event: React.MouseEvent, refs: KeyRef[]) => void;
}

function LayerTrack({ dm, layer, selected, expanded, ctx, selKeyIds, onKeyDown, onKeyMenu }: KeyInteractions & {
  dm: Danmaku;
  layer: Layer;
  selected: boolean;
  expanded: boolean;
  ctx: TrackCtx;
}) {
  const x0 = ctx.x(dm.start + layer.inPoint);
  const x1 = ctx.x(dm.start + layer.outPoint);
  const drag = useRef<{ mode: 'move' | 'l' | 'r'; startX: number; base: Map<string, Layer>; key: string; moved: boolean } | null>(null);

  const onDown = (e: React.PointerEvent, mode: 'move' | 'l' | 'r') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const { selLayers, selKeys } = getState();
    if (e.shiftKey || e.ctrlKey) selectLayer(layer.id, 'toggle');
    else if (!selLayers.includes(layer.id) || (selLayers.length === 1 && selKeys.length)) selectLayer(layer.id);
    // Ctrl/Shift 点击是取消选中时不开始拖动
    if (layer.locked || dm.locked || !getState().selLayers.includes(layer.id)) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const s = getState();
    const ids = new Set(mode === 'move' ? s.selLayers : [layer.id]);
    const movable = s.project.danmakus.filter((item) => !item.locked).flatMap((item) => item.layers);
    const base = new Map(movable.filter((item) => !item.locked && ids.has(item.id)).map((item) => [item.id, item]));
    drag.current = { mode, startX: e.clientX, base, key: newGesture('bar'), moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) < 3) return;
    d.moved = true;
    const dt = (dx * 1000) / getState().pxPerSec;
    const b = d.base.get(layer.id);
    if (!b) return;
    // 吸附按视频时间的帧，再换回相对这条弹幕的时间
    const snapRel = (rel: number) => snapTime(dm.start + rel) - dm.start;
    if (d.mode === 'move') {
      const delta = snapRel(b.inPoint + dt) - b.inPoint;
      shiftLayers([...d.base.keys()], delta, d.base, d.key);
    } else if (d.mode === 'l') setInOut(layer.id, snapRel(b.inPoint + dt), null, d.key);
    else setInOut(layer.id, null, snapRel(b.outPoint + dt), d.key);
  };
  const onUp = () => {
    if (drag.current?.moved) endMerge();
    drag.current = null;
  };

  // 收起时在图层条上标出所有关键帧的位置
  const ticks = new Map<number, KeyRef[]>();
  if (!expanded) {
    for (const [propId, state] of Object.entries(layer.props)) {
      for (const key of state.keys ?? []) {
        const time = dm.start + key.t;
        const refs = ticks.get(time) ?? [];
        refs.push({ layerId: layer.id, propId, keyId: key.id });
        ticks.set(time, refs);
      }
    }
  }

  return (
    <div className={'tl-row' + (selected ? ' sel' : '')}>
      <div
        data-layer-bar={layer.id}
        className={'layer-bar' + (x1 - x0 < 42 ? ' short' : '') + (selected ? ' sel' : '') + (layer.locked || dm.locked ? ' locked' : '') + (layer.enabled ? '' : ' disabled')}
        style={{ left: x0, width: Math.max(3, x1 - x0), ['--track' as string]: LAYER_COLOR(layer) }}
        onPointerDown={(e) => onDown(e, 'move')}
        onPointerMove={onMove}
        onPointerUp={onUp}
        title={`${layer.name}  ${formatTime(dm.start + layer.inPoint)} → ${formatTime(dm.start + layer.outPoint)}`}
      >
        {layer.note || (!layer.isNull && String(layer.props.content?.v ?? layer.props.text?.v ?? '').trim()) || layer.name}
        {!layer.locked && !dm.locked && (
          <>
            {/* 指针捕获在把手上，move/up 事件冒泡到图层条统一处理 */}
            <span className="trim l" onPointerDown={(e) => onDown(e, 'l')} title="拖动修改入点" />
            <span className="trim r" onPointerDown={(e) => onDown(e, 'r')} title="拖动修改出点" />
          </>
        )}
      </div>
      {[...ticks].map(([time, refs]) => (
        <span
          key={refs[0].keyId}
          className={'kf-group' + (refs.some((ref) => selKeyIds.has(ref.keyId)) ? ' sel' : '')}
          data-key-group={refs.map((ref) => `${ref.layerId}|${ref.propId}|${ref.keyId}`).join(',')}
          style={{ left: ctx.x(time) }}
          title={`${formatTime(time)} · ${refs.length} 个关键帧，拖动一起调时，双击跳到这里`}
          onPointerDown={(event) => onKeyDown(event, refs, time)}
          onDoubleClick={() => setTime(time)}
          onContextMenu={(event) => onKeyMenu(event, refs)}
        />
      ))}
    </div>
  );
}

function PropTrack({
  dm,
  layer,
  spec,
  selected,
  ctx,
  selKeyIds,
  onKeyDown,
  onKeyMenu,
}: KeyInteractions & {
  dm: Danmaku;
  layer: Layer;
  spec: PropSpec;
  selected: boolean;
  ctx: TrackCtx;
}) {
  const keys = layer.props[spec.id].keys ?? [];
  return (
    <div className={'tl-row prop' + (selected ? ' sel' : '')}>
      {keys.slice(0, -1).map((k, i) => {
        const a = ctx.x(dm.start + k.t);
        const b = ctx.x(dm.start + keys[i + 1].t);
        return <span key={'s' + k.id} className="kf-span" style={{ left: a, width: Math.max(0, b - a), opacity: k.ease.kind === 'hold' ? 0.35 : 1 }} />;
      })}
      {keys.map((k, i) => {
        const ref: KeyRef = { layerId: layer.id, propId: spec.id, keyId: k.id };
        const abs = dm.start + k.t;
        return (
          <span
            key={k.id}
            className={'kf' + (selKeyIds.has(k.id) ? ' sel' : '')}
            data-key={`${layer.id}|${spec.id}|${k.id}`}
            style={{ left: ctx.x(abs) }}
            title={`${formatTime(abs)}  ${fmtValue(spec, k.v)}${i < keys.length - 1 && spec.anim === 'tween' ? '  ·  ' + easingLabel(k.ease) : ''}`}
            onPointerDown={(e) => onKeyDown(e, [ref], abs)}
            onDoubleClick={() => setTime(abs)}
            onContextMenu={(e) => onKeyMenu(e, [ref])}
          >
            <svg viewBox="0 0 11 11">
              <path className="shape" d={keyShape(keys, i, spec)} />
            </svg>
          </span>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 主体
// ---------------------------------------------------------------------------

export function Timeline() {
  const danmakus = useStudio((s) => s.project.danmakus);
  const duration = useStudio((s) => s.project.comp.duration);
  const pxPerSec = useStudio((s) => s.pxPerSec);
  const viewStart = useStudio((s) => s.viewStart);
  const selDanmaku = useStudio((s) => s.selDanmaku);
  const selLayers = useStudio((s) => s.selLayers);
  const selKeys = useStudio((s) => s.selKeys);
  const expanded = useStudio((s) => s.expanded);
  const snap = useStudio((s) => s.snap);
  const loop = useStudio((s) => s.loop);

  const scrollRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const hbarRef = useRef<HTMLDivElement>(null);
  const [rightW, setRightW] = useState(800);
  const visible = rightW > 0;
  const [animatedOnly, setAnimatedOnly] = useState(false);
  const pan = useRef<{ pointer: number; x: number; start: number } | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [drop, setDrop] = useState<{ layerId: string; where: 'before' | 'after' } | null>(null);
  const keyDrag = useRef<{
    startX: number;
    snap: KeySnapshot;
    moved: Set<string>;
    minDelta: number;
    maxDelta: number;
    anchorAbs: number;
    key: string;
    didMove: boolean;
    clicked: KeyRef[];
    wasSel: boolean;
  } | null>(null);
  const { open: openMenu, node: menuNode } = useMenu();

  useLayoutEffect(() => {
    const el = rightRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRightW(el.clientWidth));
    ro.observe(el);
    setRightW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // 恢复长工程、查找、从预览选层或切回窄屏时间轴时，让列表跟上选中行。
  // 拖关键帧、框选或滚动时间轴时不改变纵向位置。
  const selectingKeys = selKeys.length > 0;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !visible || !selDanmaku || selectingKeys || selLayers.length > 1) return;
    const row = el.querySelector('.tl-left [data-layer-id].sel') ??
      Array.from(el.querySelectorAll<HTMLElement>('.tl-left [data-dm-row]')).find((r) => r.dataset.dmRow === selDanmaku);
    row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selDanmaku, selLayers, selectingKeys, visible]);

  const ctx: TrackCtx = { x: (t) => ((t - viewStart) * pxPerSec) / 1000 + LEFT_PAD, pxPerSec };
  const totalW = Math.max(rightW, (duration / 1000) * pxPerSec + LEFT_PAD + 30);

  // 横向滚动条与 viewStart 同步
  useLayoutEffect(() => {
    const el = hbarRef.current;
    if (!el || !rightW) return;
    const max = ((totalW - rightW) * 1000) / pxPerSec;
    if (viewStart > max + 0.5) setState({ viewStart: max });
    const want = (Math.min(max, viewStart) * pxPerSec) / 1000;
    if (Math.abs(el.scrollLeft - want) > 1) el.scrollLeft = want;
  }, [viewStart, pxPerSec, rightW, totalW]);

  const setZoom = (pps: number, anchorClientX?: number) => {
    const s = getState();
    const v = Math.min(3000, Math.max(0.01, pps));
    let start = s.viewStart;
    if (anchorClientX !== undefined && rightRef.current) {
      const r = rightRef.current.getBoundingClientRect();
      const px = anchorClientX - r.left - LEFT_PAD;
      const tAt = s.viewStart + (px * 1000) / s.pxPerSec;
      start = tAt - (px * 1000) / v;
    } else {
      const x = (s.time - start) * s.pxPerSec / 1000;
      if (x >= 0 && x <= rightW) start = s.time - x * 1000 / v;
    }
    setState({ pxPerSec: v, viewStart: Math.max(0, start) });
  };
  const fit = (selection = false) => {
    const span = selection && (selectionRange() ?? getState().range);
    if (span) {
      const length = span.end - span.start;
      const pxPerSec = Math.min(3000, Math.max(0.01, (rightW - LEFT_PAD - 20) * 800 / length));
      setState({ pxPerSec, viewStart: Math.max(0, span.start - length / 8) });
      return;
    }
    const pps = Math.min(3000, Math.max(0.01, (rightW - LEFT_PAD - 30) / (duration / 1000)));
    setState({ pxPerSec: pps, viewStart: 0 });
  };

  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.altKey) {
      e.preventDefault();
      setZoom(pxPerSec * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX);
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const d = e.shiftKey ? e.deltaY : e.deltaX;
      setState({ viewStart: Math.max(0, viewStart + (d * 1000) / pxPerSec) });
    }
  };
  // 原生 wheel 监听，阻止 Ctrl+滚轮缩放整个网页
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, []);

  // ---- 关键帧拖动（视频时间上吸附，存的是相对时间，平移量相同）----
  const onKeyDown = (e: React.PointerEvent, clicked: KeyRef[], absT: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const isSel = clicked.every((ref) => selKeyIds.has(ref.keyId));
    if (e.shiftKey || e.ctrlKey) selectKeys(clicked, isSel ? 'toggle' : 'add');
    else if (!isSel) selectKeys(clicked, 'replace');
    const s = getState();
    const timing = keyTiming(s.project, s.selKeys);
    if (!timing || !timing.keys.some(({ ref }) => ref.keyId === clicked[0].keyId)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    // 只拖未锁定图层上的选中关键帧；记下快照，拖动全程从快照重算
    const refs = timing.keys.map(({ ref }) => ref);
    keyDrag.current = {
      startX: e.clientX,
      snap: snapshotKeys(refs),
      moved: new Set(refs.map((r) => r.keyId)),
      minDelta: timing.minDelta,
      maxDelta: timing.maxDelta,
      anchorAbs: absT,
      key: newGesture('keys'),
      didMove: false,
      clicked,
      wasSel: isSel,
    };
  };
  const onKeyMove = (e: React.PointerEvent) => {
    const d = keyDrag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    if (!d.didMove && Math.abs(dx) < 3) return;
    if (!d.didMove) e.currentTarget.setPointerCapture(e.pointerId);
    d.didMove = true;
    const s = getState();
    let target = d.anchorAbs + (dx * 1000) / s.pxPerSec;
    // 吸附到时间指针
    if (Math.abs(((target - s.time) * s.pxPerSec) / 1000) < 6) target = s.time;
    else target = snapTime(target);
    const delta = Math.min(d.maxDelta, Math.max(target - d.anchorAbs, d.minDelta));
    dragKeys(d.snap, d.moved, delta, d.key);
  };
  const onKeyUp = (e: React.PointerEvent) => {
    const d = keyDrag.current;
    keyDrag.current = null;
    if (!d) return;
    if (d.didMove) endMerge();
    else if (e.type !== 'pointercancel' && d.wasSel && !e.shiftKey && !e.ctrlKey) selectKeys(d.clicked, 'replace');
  };

  const onKeyMenu = (e: React.MouseEvent, clicked: KeyRef[]) => {
    e.preventDefault();
    if (!clicked.every((ref) => selKeyIds.has(ref.keyId))) selectKeys(clicked, 'replace');
    const refs = getState().selKeys;
    const ref = clicked[0];
    const items: MenuEntry[] = [
      {
        label: refs.length > 1 ? '将整组起点移到时间指针' : '将关键帧移到时间指针',
        disabled: !keyTiming(getState().project, refs),
        onClick: () => moveKeyframes(refs, { time: getState().time }),
      },
      { sep: true },
      { heading: '缓动（这一帧到下一帧之间）' },
      ...EASING_PRESETS.map((p) => ({ label: p.label, onClick: () => setKeysEase(refs, p.ease), kbd: p.id === 'easy' ? 'F9' : undefined })),
      { sep: true },
      {
        label: '跳到此关键帧',
        onClick: () => {
          const p = getState().project;
          for (const dm of p.danmakus) {
            const k = dm.layers.find((l) => l.id === ref.layerId)?.props[ref.propId]?.keys?.find((x) => x.id === ref.keyId);
            if (k) setTime(dm.start + k.t);
          }
        },
      },
      { label: `删除 ${refs.length} 个关键帧`, kbd: 'Delete', onClick: () => removeKeys(refs) },
    ];
    openMenu(e.clientX, e.clientY, items);
  };

  // ---- 鼠标框选，触屏在空白轨道横向平移 ----
  const onTrackDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary) return;
    if (e.pointerType === 'touch') {
      e.currentTarget.setPointerCapture(e.pointerId);
      pan.current = { pointer: e.pointerId, x: e.clientX, start: viewStart };
      return;
    }
    const r = rightRef.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setMarquee({ x0: x, y0: y, x1: x, y1: y });
  };
  const onTrackMove = (e: React.PointerEvent) => {
    const drag = pan.current;
    if (drag && e.pointerId === drag.pointer) {
      const diff = drag.x - e.clientX;
      if (Math.abs(diff) > 3) setState({ viewStart: Math.max(0, drag.start + diff * 1000 / pxPerSec) });
      return;
    }
    if (!marquee) return;
    const r = rightRef.current!.getBoundingClientRect();
    setMarquee({ ...marquee, x1: e.clientX - r.left, y1: e.clientY - r.top });
  };
  const onTrackUp = (e: React.PointerEvent) => {
    if (pan.current?.pointer === e.pointerId) {
      if (Math.abs(pan.current.x - e.clientX) <= 3) setState({ selKeys: [] });
      pan.current = null;
      return;
    }
    if (!marquee) return;
    const m = marquee;
    setMarquee(null);
    const moved = Math.abs(m.x1 - m.x0) > 3 || Math.abs(m.y1 - m.y0) > 3;
    if (!moved) {
      if (!e.shiftKey && !e.ctrlKey) setState({ selKeys: [] });
      return;
    }
    const r = rightRef.current!.getBoundingClientRect();
    const viewport = scrollRef.current!.getBoundingClientRect();
    const box = {
      l: Math.min(m.x0, m.x1) + r.left,
      r: Math.max(m.x0, m.x1) + r.left,
      t: Math.max(Math.min(m.y0, m.y1) + r.top, viewport.top + 26),
      b: Math.min(Math.max(m.y0, m.y1) + r.top, viewport.bottom),
    };
    const refs: KeyRef[] = [];
    rightRef.current!.querySelectorAll<HTMLElement>('[data-key], [data-key-group]').forEach((el) => {
      const kr = el.getBoundingClientRect();
      const cx = kr.left + kr.width / 2;
      const cy = kr.top + kr.height / 2;
      if (cx >= box.l && cx <= box.r && cy >= box.t && cy <= box.b) {
        for (const id of (el.dataset.key ?? el.dataset.keyGroup!).split(',')) {
          const [layerId, propId, keyId] = id.split('|');
          refs.push({ layerId, propId, keyId });
        }
      }
    });
    selectKeys(refs, e.shiftKey || e.ctrlKey ? 'add' : 'replace');
  };

  // ---- 图层拖动排序（只在同一条弹幕里）----
  const reorder = useRef<{
    dmId: string;
    id: string;
    index: number;
    startY: number;
    active: boolean;
    mods: boolean;
    drop: { layerId: string; index: number; where: 'before' | 'after' } | null;
  } | null>(null);
  const onReorderStart = (e: React.PointerEvent, dmId: string, id: string, index: number) => {
    reorder.current = { dmId, id, index, startY: e.clientY, active: false, mods: e.shiftKey || e.ctrlKey, drop: null };
    const move = (ev: PointerEvent) => {
      const r = reorder.current;
      if (!r) return;
      if (!r.active && Math.abs(ev.clientY - r.startY) < 5) return;
      r.active = true;
      const rows = scrollRef.current?.querySelectorAll<HTMLElement>(`[data-dm-id="${r.dmId}"]`);
      let best: { layerId: string; index: number; where: 'before' | 'after' } | null = null;
      rows?.forEach((row) => {
        const rr = row.getBoundingClientRect();
        if (ev.clientY >= rr.top && ev.clientY < rr.bottom) {
          best = { layerId: row.dataset.layerId!, index: Number(row.dataset.layerIndex), where: ev.clientY < rr.top + rr.height / 2 ? 'before' : 'after' };
        }
      });
      r.drop = best;
      setDrop(best ? { layerId: (best as { layerId: string }).layerId, where: (best as { where: 'before' | 'after' }).where } : null);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const r = reorder.current;
      reorder.current = null;
      setDrop(null);
      const d = r?.drop;
      // 多选时单击其中一个（没拖动）：只保留它
      if (r && !r.active && !r.mods && (getState().selLayers.length > 1 || getState().selKeys.length)) selectLayer(r.id, 'replace');
      if (r?.active && d) {
        let to = d.where === 'before' ? d.index : d.index + 1;
        if (r.index < to) to -= 1;
        if (to !== r.index) moveLayer(r.id, to);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ---- 行 ----
  const selKeyIds = new Set(selKeys.map((k) => k.keyId));
  const leftRows: React.ReactNode[] = [];
  const rightRows: React.ReactNode[] = [];
  danmakus.forEach((dm, di) => {
    const dmSel = selDanmaku === dm.id && !selLayers.length;
    const dmOpen = !!expanded[dm.id];
    leftRows.push(<DanmakuLeft key={dm.id} dm={dm} index={di} selected={dmSel} expanded={dmOpen} />);
    rightRows.push(<DanmakuTrack key={dm.id} dm={dm} index={di} selected={dmSel} ctx={ctx} />);
    if (!dmOpen) return;
    dm.layers.forEach((l, i) => {
      const sel = selLayers.includes(l.id);
      const exp = !!expanded[l.id];
      leftRows.push(
        <LayerLeft
          key={l.id}
          dm={dm}
          layer={l}
          index={i}
          selected={sel}
          expanded={exp}
          onReorderStart={onReorderStart}
          dropMark={drop && drop.layerId === l.id ? drop.where : null}
        />,
      );
      rightRows.push(<LayerTrack key={l.id} dm={dm} layer={l} selected={sel} expanded={exp} ctx={ctx} selKeyIds={selKeyIds} onKeyDown={onKeyDown} onKeyMenu={onKeyMenu} />);
      if (!exp) return;
      for (const spec of PROPS[l.type]) {
        if (!spec.anim || (animatedOnly && !l.props[spec.id]?.keys?.length)) continue;
        leftRows.push(<PropLeft key={l.id + spec.id} dm={dm} layer={l} spec={spec} selected={sel} />);
        rightRows.push(
          <PropTrack key={l.id + spec.id} dm={dm} layer={l} spec={spec} selected={sel} ctx={ctx} selKeyIds={selKeyIds} onKeyDown={onKeyDown} onKeyMenu={onKeyMenu} />,
        );
      }
    });
  });

  const endX = ctx.x(duration);

  return (
    <div className="panel timeline">
      <div className="tl-toolbar">
        <TimeDisplay />
        <button className="btn icon long-jump" title="到开头（Home）" onClick={() => setTime(0)}>
          <Icon name="first" />
        </button>
        <button className="btn icon long-jump" title="上一个关键帧（J）" onClick={gotoPrevKey}>
          <Icon name="prevKey" />
        </button>
        <button className="btn icon" title="上一帧（PageUp）" onClick={() => stepFrames(-1)}>
          <Icon name="prevFrame" />
        </button>
        <PlayButton />
        <button className="btn icon" title="下一帧（PageDown）" onClick={() => stepFrames(1)}>
          <Icon name="nextFrame" />
        </button>
        <button className="btn icon long-jump" title="下一个关键帧（K）" onClick={gotoNextKey}>
          <Icon name="nextKey" />
        </button>
        <button className="btn icon long-jump" title="到结尾（End）" onClick={() => setTime(duration)}>
          <Icon name="last" />
        </button>
        <span className="sep" />
        <button className={'btn small' + (loop ? ' on' : '')} title="循环播放" onClick={() => setState({ loop: !loop })}>
          <Icon name="loop" />
          <span>循环</span>
        </button>
        <RangeControl onFit={() => fit(true)} />
        <button className={'btn small' + (snap ? ' on' : '')} title="拖动时吸附到帧" onClick={() => setState({ snap: !snap })}>
          <Icon name="magnet" />
          <span>吸附</span>
        </button>
        <span className="spacer" />
        {selKeys.length > 0 && <span className="muted tl-selection" title="右键关键帧可改缓动">已选 {selKeys.length} 个关键帧</span>}
        <span className="sep" />
        <span className="muted tl-zoom-label">缩放</span>
        <input
          className="zoom"
          type="range"
          aria-label="缩放时间轴"
          min={0}
          max={1000}
          value={Math.round((Math.log(pxPerSec / 0.01) / Math.log(3000 / 0.01)) * 1000)}
          onChange={(e) => setZoom(0.01 * Math.pow(3000 / 0.01, Number(e.target.value) / 1000))}
        />
        <button className="btn small" title="整个时间轴放进视野，Shift+单击放大所选片段" onClick={(e) => fit(e.shiftKey)}>
          <Icon name="fit" />
          <span>适配</span>
        </button>
      </div>
      <div className="tl-scroll" ref={scrollRef} onWheel={onWheel}>
        <div className="tl-main">
          <div className="tl-left">
            <div className={'tl-head' + (selKeys.length ? ' key-time' : '')}>
              {selKeys.length ? <KeyTimeTools refs={selKeys} /> : (
                <>
                  <span className="track-tools">
                    <button className="btn small icon" title="折叠或展开全部弹幕" onClick={() => {
                      const open = !danmakus.some((d) => expanded[d.id]);
                      setState({ expanded: Object.fromEntries(danmakus.map((d) => [d.id, open])) });
                    }}><Icon name="collapse" /></button>
                    <button className="btn small" title="搜索弹幕、图层、备注和文字（Ctrl+F）" onClick={() => setState({ dialog: 'find' })}>
                      <Icon name="find" />查找
                    </button>
                    <button className={'btn small icon only-keys' + (animatedOnly ? ' on' : '')}
                      aria-pressed={animatedOnly} title="展开图层时只显示已有关键帧的属性" onClick={() => setAnimatedOnly(!animatedOnly)}>
                      <Icon name={animatedOnly ? 'diamondFill' : 'diamond'} />
                    </button>
                  </span>
                  <span>开关</span>
                  <span>时间 / 父级</span>
                </>
              )}
            </div>
            {leftRows}
            {!danmakus.length && <div className="tl-empty">没有弹幕：点上方「新建弹幕」，或直接添加图层</div>}
          </div>
          <div
            className="tl-right"
            ref={rightRef}
            onPointerDown={onTrackDown}
            onPointerMove={(e) => (keyDrag.current ? onKeyMove(e) : onTrackMove(e))}
            onPointerUp={(e) => (keyDrag.current ? onKeyUp(e) : onTrackUp(e))}
            onPointerCancel={(e) => { pan.current = null; if (keyDrag.current) onKeyUp(e); else setMarquee(null); }}
          >
            <div className="tl-head" onPointerDown={(e) => e.stopPropagation()}>
              <Ruler width={rightW} />
            </div>
            <div style={{ position: 'relative' }}>
              {rightRows}
              {endX < rightW && <div className="comp-end" style={{ left: Math.max(0, endX) }} />}
            </div>
            <CTI width={rightW} />
            {marquee && (
              <div
                className="marquee"
                style={{
                  left: Math.min(marquee.x0, marquee.x1),
                  top: Math.min(marquee.y0, marquee.y1),
                  width: Math.abs(marquee.x1 - marquee.x0),
                  height: Math.abs(marquee.y1 - marquee.y0),
                }}
              />
            )}
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', flex: 'none', height: 12 }}>
        <div style={{ width: 'var(--tl-left, 320px)', flex: 'none', borderRight: '1px solid var(--line2)' }} />
        <div
          ref={hbarRef}
          style={{ flex: 1, overflowX: 'auto', overflowY: 'hidden' }}
          onScroll={(e) => {
            const v = (e.currentTarget.scrollLeft * 1000) / getState().pxPerSec;
            if (Math.abs(v - getState().viewStart) > 1) setState({ viewStart: v });
          }}
        >
          <div style={{ width: 'calc(100% + ' + (totalW - rightW) + 'px)', height: 1 }} />
        </div>
      </div>
      {menuNode}
    </div>
  );
}
