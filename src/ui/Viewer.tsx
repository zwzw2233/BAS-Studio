import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  PreviewEngine,
  enginePre,
  engineTextBox,
  measureLayers,
  type IDm,
  type LayerGeom,
  type MeasureTarget,
  type Pt,
} from '../bas/engine';
import { valueAt } from '../model/evaluate';
import { allLayers, createProject, locateLayer } from '../model/project';
import { getSpec } from '../model/props';
import { formatTime } from '../model/time';
import type { Danmaku, Layer, Vec2 } from '../model/types';
import { selectLayer, setPropMany, setTime, topmostSelected, updateProject } from '../store/actions';
import { compiledFor } from '../store/compiled';
import { pause, registerVideo, syncVideoTo, togglePlay } from '../store/playback';
import { endMerge, getState, replaceProject, setState, toast, useStudio } from '../store/store';
import { editText } from './editText';
import { Icon } from './icons';
import { newGesture } from './widgets';

// 供"设置父级时保持画面位置"使用：最近一次测量结果（按图层 id）
let lastGeoms = new Map<string, LayerGeom>();
let lastStage = { w: 1, h: 1 };

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];

/**
 * 求某图层的局部坐标轴：每 1% 在屏幕上对应的向量。顶层图层就是画面宽高的 1%；
 * 子级按父级文字框（引擎用 canvas 测量的宽度、字号高度）。siblings 是同一条弹幕里的图层。
 */
function frameOf(layer: Layer, siblings: Layer[]): { origin: Pt; ex: Pt; ey: Pt } | null {
  const parent = layer.parentId ? siblings.find((l) => l.id === layer.parentId) : null;
  if (!parent || parent.type !== 'text' || !parent.enabled) {
    return { origin: [0, 0], ex: [lastStage.w / 100, 0], ey: [0, lastStage.h / 100] };
  }
  const g = lastGeoms.get(parent.id);
  // 父级文字为空时宽度为 0：子级的 x 在引擎里不起作用，坐标系退化
  if (!g || g.boxW <= 0 || g.boxH <= 0) return null;
  const spec = (id: string) => getSpec('text', id)!;
  const tin = parent.inPoint;
  const content = String(valueAt(parent.props.content, spec('content'), tin));
  const fsPct = Number(valueAt(parent.props.fontSize, spec('fontSize'), tin));
  const fsPx = fsPct > 0 ? (fsPct * lastStage.w) / 100 : 25; // 0 = 引擎默认 25px
  const box = engineTextBox(content, fsPx, !!parent.props.bold.v, String(parent.props.fontFamily.v || ''));
  if (box.w <= 0 || box.h <= 0) return null;
  const [tl, tr, , bl] = g.quad;
  const kx = box.w / g.boxW / 100;
  const ky = box.h / g.boxH / 100;
  const ex = sub(tr, tl);
  const ey = sub(bl, tl);
  return { origin: tl, ex: [ex[0] * kx, ex[1] * kx], ey: [ey[0] * ky, ey[1] * ky] };
}

function solve(f: { origin: Pt; ex: Pt; ey: Pt }, p: Pt): Vec2 | null {
  const det = f.ex[0] * f.ey[1] - f.ey[0] * f.ex[1];
  if (Math.abs(det) < 1e-9) return null;
  const d = sub(p, f.origin);
  return [(d[0] * f.ey[1] - f.ey[0] * d[1]) / det, (f.ex[0] * d[1] - d[0] * f.ex[1]) / det];
}

/** 内容为空（或空对象）的文本：画面上看不见，用一个小方块代表它，方便点选和拖动 */
function isNullish(l: Layer, tRel: number): boolean {
  if (l.type !== 'text') return false;
  if (l.isNull) return true;
  return String(valueAt(l.props.content, getSpec('text', 'content')!, tRel)).trim() === '';
}

/** 把图层挂到新父级（或取消父级）时，算出保持当前画面位置所需的新坐标 */
export function positionForReparent(childId: string, newParentId: string | null): Vec2 | null {
  const r = locateLayer(getState().project, childId);
  if (!r) return null;
  const g = lastGeoms.get(childId);
  if (!g) return null;
  const f = frameOf({ ...r.layer, parentId: newParentId }, r.dm.layers);
  if (!f) return null;
  const v = solve(f, g.anchor);
  return v ? [Math.round(v[0] * 1000) / 1000, Math.round(v[1] * 1000) / 1000] : null;
}

/** 以实际渲染边界居中，保留多选的相对位置。父子一起选中时只移动父层。 */
export function centerSelection(axis: 'x' | 'y' | 'both') {
  const { time, project, playing, selLayers } = getState();
  if (playing) return toast('请先暂停预览再居中', 'warn');
  const active = selLayers.filter((id) => {
    const r = locateLayer(project, id);
    return r && r.dm.enabled && !r.dm.locked && r.layer.enabled && !r.layer.locked && lastGeoms.has(id) &&
      time >= r.dm.start + r.layer.inPoint && time < r.dm.start + r.layer.outPoint;
  });
  if (!active.length) return toast('请在图层可见时选中未锁定的内容', 'warn');
  const points = active.flatMap((id) => lastGeoms.get(id)!.quad);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const delta: Pt = [
    axis === 'y' ? 0 : (lastStage.w - Math.min(...xs) - Math.max(...xs)) / 2,
    axis === 'x' ? 0 : (lastStage.h - Math.min(...ys) - Math.max(...ys)) / 2,
  ];
  const updates = [];
  for (const id of topmostSelected(active, allLayers(project))) {
    const { dm, layer } = locateLayer(project, id)!;
    const f = frameOf(layer, dm.layers);
    const dv = f && solve({ ...f, origin: [0, 0] }, delta);
    if (!dv) return toast('无法换算子级坐标，请选中父级后再居中', 'warn');
    const v = valueAt(layer.props.position, getSpec(layer.type, 'position')!, time - dm.start) as Vec2;
    const value: Vec2 = [Math.round((v[0] + dv[0]) * 1000) / 1000, Math.round((v[1] + dv[1]) * 1000) / 1000];
    updates.push({ layerId: id, propId: 'position', value });
  }
  setPropMany(updates);
  if (active.length < selLayers.length) toast('已跳过当前不可见或锁定的图层', 'info');
}

function inQuad(p: Pt, q: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const [xi, yi] = q[i];
    const [xj, yj] = q[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

interface DragState {
  start: Pt;
  key: string;
  items: { id: string; startPos: Vec2; f: { origin: Pt; ex: Pt; ey: Pt } }[];
  moved: boolean;
  dragId: string;
  clickId: string;
  toggle: boolean;
}

interface Entry {
  dm: Danmaku;
  pre: IDm;
  stime: number;
}

export function loadReference(f: File) {
  pause();
  const old = getState().video.url;
  if (old) URL.revokeObjectURL(old);
  const url = URL.createObjectURL(f);
  setState({ video: { ...getState().video, url, name: f.name, duration: 0 } });
  updateProject((d) => { d.video.fileName = f.name; }, url);
}

export function Viewer() {
  const project = useStudio((s) => s.project);
  const large = useStudio((s) => s.largePreview);
  const fresh = useStudio((s) => s.saveStatus === 'demo');
  const range = useStudio((s) => s.range);
  const comp = project.comp;
  const danmakus = project.danmakus;
  const time = useStudio((s) => s.time);
  const playing = useStudio((s) => s.playing);
  const selLayers = useStudio((s) => s.selLayers);
  const selDanmaku = useStudio((state) => state.selDanmaku);
  const hoverLayer = useStudio((s) => s.hoverLayer);
  const showGrid = useStudio((s) => s.showGrid);
  const showSafe = useStudio((s) => s.showSafe);
  const video = useStudio((s) => s.video);

  const bodyRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const engineRef = useRef<PreviewEngine | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [geoms, setGeoms] = useState<Map<string, LayerGeom>>(new Map());
  const [coord, setCoord] = useState<Vec2 | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<DragState | null>(null);
  const measureRaf = useRef(0);

  // ---- 每条弹幕的引擎数据（按弹幕缓存，没改的弹幕不重新编译解析）----
  const entries = useMemo(() => {
    const list: Entry[] = [];
    const errors: string[] = [];
    for (const dm of danmakus) {
      if (!dm.enabled) continue;
      const c = compiledFor(project, dm);
      if (c.parsed.ok) list.push({ dm, pre: enginePre(c.parsed.dm), stime: dm.start / 1000 });
      else errors.push(`“${dm.name}”${c.parsed.error.message}`);
    }
    return { list, errors };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [danmakus, project.export]);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  /** 点选顺序：出现时间靠后的弹幕在上（B 站的规则），同一条弹幕里按图层顺序 */
  const hitOrder = useMemo(() => {
    const ds = danmakus
      .map((d, i) => ({ d, i }))
      .filter((x) => x.d.enabled)
      .sort((a, b) => b.d.start - a.d.start || b.i - a.i);
    return ds.flatMap(({ d }) => d.layers.map((layer) => ({ dm: d, layer })));
  }, [danmakus]);

  const dragOrder = useMemo(() => {
    const selected = new Set(selLayers);
    return hitOrder.filter(({ dm, layer }) =>
      !dm.locked && !layer.locked && (selected.size ? selected.has(layer.id) : dm.id === selDanmaku),
    );
  }, [hitOrder, selLayers, selDanmaku]);

  // ---- 舞台按比例适配 ----
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const fit = () => {
      const W = el.clientWidth - 24;
      const H = el.clientHeight - 24;
      const ar = comp.width / comp.height;
      let w = W;
      let h = W / ar;
      if (h > H) {
        h = H;
        w = H * ar;
      }
      setSize({ w: Math.max(0, Math.floor(w)), h: Math.max(0, Math.floor(h)) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [comp.width, comp.height]);

  // ---- 引擎 ----
  useEffect(() => {
    if (!hostRef.current) return;
    const e = new PreviewEngine(hostRef.current);
    e.clock = () => getState().time;
    engineRef.current = e;
    return () => {
      e.destroy();
      engineRef.current = null;
    };
  }, []);

  /** 只测量当前时间正在显示的弹幕里的图层 */
  const scheduleMeasure = () => {
    cancelAnimationFrame(measureRaf.current);
    measureRaf.current = requestAnimationFrame(() => {
      measureRaf.current = requestAnimationFrame(() => {
        const stage = stageRef.current;
        if (!stage || getState().playing) return;
        const t = getState().time;
        const targets: MeasureTarget[] = [];
        for (const en of entriesRef.current.list) {
          if (t < en.dm.start || t >= en.dm.start + (en.pre.duration ?? 0) * 1000) continue;
          const dmid = en.pre.dmid ?? '';
          for (const l of en.dm.layers) if (l.enabled) targets.push({ key: l.id, dmid, name: l.name });
        }
        const g = measureLayers(stage, targets);
        lastGeoms = g;
        lastStage = { w: stage.clientWidth || 1, h: stage.clientHeight || 1 };
        setGeoms(g);
      });
    });
  };

  const last = useRef({ entries: null as unknown, playing: false, w: 0, h: 0 });
  useEffect(() => {
    const e = engineRef.current;
    if (!e || size.w === 0) return;
    const L = last.current;
    const reloaded = L.entries !== entries;
    if (reloaded) {
      e.setDanmakus(entries.list);
      L.entries = entries;
    }
    L.w = size.w;
    L.h = size.h;
    if (playing) {
      if (!L.playing) setGeoms(new Map());
      e.renderAt(time);
    } else {
      if (L.playing) e.pause();
      e.seek(time);
      syncVideoTo(time);
      scheduleMeasure();
    }
    L.playing = playing;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, time, playing, size.w, size.h]);

  // 视频
  useEffect(() => {
    registerVideo(videoRef.current);
    return () => registerVideo(null);
  }, [video.url]);
  useEffect(() => {
    if (videoRef.current) videoRef.current.volume = video.volume;
  }, [video.volume, video.url]);

  const clearVideo = () => {
    pause();
    updateProject((d) => { d.video.fileName = null; });
    const old = getState().video.url;
    if (old) URL.revokeObjectURL(old);
    setState({ video: { ...getState().video, url: null, name: null, duration: 0 } });
  };

  // ---- 交互 ----
  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = stageRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  const visibleNow = (dm: Danmaku, l: Layer) => l.enabled && time >= dm.start + l.inPoint && time < dm.start + l.outPoint;

  const hitTest = (p: Pt, preferredOnly = false): Layer | null => {
    const order = preferredOnly ? dragOrder : hitOrder;
    // 空对象的小方块优先（它本身没有面积）
    for (const { dm, layer: l } of order) {
      if (!visibleNow(dm, l) || !isNullish(l, time - dm.start)) continue;
      const g = geoms.get(l.id);
      if (g && Math.abs(p[0] - g.anchor[0]) <= 8 && Math.abs(p[1] - g.anchor[1]) <= 8) return l;
    }
    for (const { dm, layer: l } of order) {
      // 只能点中当前时间可见（入点与出点之间）的图层
      if (!visibleNow(dm, l)) continue;
      const g = geoms.get(l.id);
      if (!g) continue;
      if (inQuad(p, g.quad)) return l;
      if (preferredOnly && selLayers.length && [g.anchor, ...g.quad].some(([left, top]) => Math.hypot(p[0] - left, p[1] - top) <= 5)) return l;
    }
    return null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary || playing) return;
    const p = local(e);
    const toggle = e.shiftKey || e.ctrlKey || e.metaKey;
    const direct = hitTest(p);
    const hit = hitTest(p, true) ?? direct;
    if (!hit) {
      if (!toggle) selectLayer(null);
      return;
    }
    const s = getState();
    const clickId = (direct ?? hit).id;
    if (hit.locked || locateLayer(s.project, hit.id)?.dm.locked) {
      selectLayer(clickId, toggle ? 'toggle' : 'replace');
      toast(hit.locked ? '图层已锁定' : '弹幕已锁定', 'warn');
      return;
    }
    const dragIds = s.selLayers.includes(hit.id) ? s.selLayers : toggle ? [...s.selLayers, hit.id] : [hit.id];
    const items: DragState['items'] = [];
    const picked = new Set<string>();
    const everything = s.project.danmakus.flatMap((d) => d.layers);
    for (const id of topmostSelected(dragIds, everything)) {
      const r = locateLayer(s.project, id);
      if (!r || r.dm.locked) continue;
      const siblings = r.dm.layers;
      let l: Layer | undefined = r.layer;
      if (l.locked) continue;
      let f = frameOf(l, siblings);
      // 父级文字为空（宽度为 0）时子级没法单独移动：改为拖动父级，整组一起动
      while (!f && l?.parentId) {
        const parentLayer: Layer | undefined = siblings.find((x) => x.id === l!.parentId);
        if (!parentLayer) break;
        l = parentLayer;
        f = frameOf(l, siblings);
        if (f) toast(`“${parentLayer.name}”的文字是空的，子级在 BAS 里没法单独左右移动，已改为拖动父级（整组一起动）`, 'info');
      }
      if (!f || !l || l.locked || picked.has(l.id)) continue;
      picked.add(l.id);
      const spec = getSpec(l.type, 'position')!;
      items.push({ id: l.id, startPos: valueAt(l.props.position, spec, Math.max(0, s.time - r.dm.start)) as Vec2, f });
    }
    if (!items.length) {
      selectLayer(clickId, toggle ? 'toggle' : 'replace');
      return;
    }
    // 捕获在 svg 本身：命中的子元素（如角点）可能在重绘时被移除，捕获会丢
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { start: p, key: newGesture('move'), items, moved: false, dragId: hit.id, clickId, toggle };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!e.isPrimary) return;
    const p = local(e);
    setCoord([(p[0] / Math.max(1, size.w)) * 100, (p[1] / Math.max(1, size.h)) * 100]);
    const d = drag.current;
    if (!d) {
      const h = playing ? null : hitTest(p, true) ?? hitTest(p);
      if ((h?.id ?? null) !== getState().hoverLayer) setState({ hoverLayer: h?.id ?? null });
      return;
    }
    let delta = sub(p, d.start);
    if (!d.moved && Math.hypot(delta[0], delta[1]) < 2) return;
    if (!d.moved) {
      d.moved = true;
      if (!getState().selLayers.includes(d.dragId)) selectLayer(d.dragId, d.toggle ? 'add' : 'replace');
      setDragging(true);
    }
    if (e.shiftKey) delta = Math.abs(delta[0]) > Math.abs(delta[1]) ? [delta[0], 0] : [0, delta[1]];
    const updates = [];
    for (const it of d.items) {
      const dv = solve({ origin: [0, 0], ex: it.f.ex, ey: it.f.ey }, delta);
      if (!dv) continue;
      const v: Vec2 = [Math.round((it.startPos[0] + dv[0]) * 1000) / 1000, Math.round((it.startPos[1] + dv[1]) * 1000) / 1000];
      updates.push({ layerId: it.id, propId: 'position', value: v });
    }
    setPropMany(updates, d.key);
  };

  const onPointerUp = (event: React.PointerEvent) => {
    if (!event.isPrimary) return;
    const d = drag.current;
    if (d?.moved) endMerge();
    else if (event.type === 'pointerup' && d) selectLayer(d.clickId, d.toggle ? 'toggle' : 'replace');
    drag.current = null;
    setDragging(false);
  };

  // ---- 叠加层绘制 ----
  const quadPath = (q: Pt[]) => 'M' + q.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L') + 'Z';
  const overlayItems: React.ReactNode[] = [];
  if (!playing && !large && size.w) {
    // 运动路径：选中图层的位置关键帧轨迹（子级按父级当前的坐标系换算）
    for (const id of selLayers) {
      const r = locateLayer(project, id);
      const keys = r?.layer.props.position?.keys;
      if (!r || !keys || keys.length < 2) continue;
      const f = frameOf(r.layer, r.dm.layers);
      if (!f) continue;
      const spec = getSpec(r.layer.type, 'position')!;
      const toPx = (v: Vec2): Pt => [f.origin[0] + v[0] * f.ex[0] + v[1] * f.ey[0], f.origin[1] + v[0] * f.ex[1] + v[1] * f.ey[1]];
      const t0 = keys[0].t;
      const t1 = keys[keys.length - 1].t;
      const n = Math.min(400, Math.max(20, Math.round((t1 - t0) / 16)));
      const pts: string[] = [];
      for (let i = 0; i <= n; i++) {
        const p = toPx(valueAt(r.layer.props.position, spec, t0 + ((t1 - t0) * i) / n) as Vec2);
        pts.push(`${p[0].toFixed(1)},${p[1].toFixed(1)}`);
      }
      overlayItems.push(
        <g key={'path-' + id} pointerEvents="none">
          <polyline points={pts.join(' ')} fill="none" stroke="rgba(251,114,153,.75)" strokeWidth={1.2} strokeDasharray="5 3" />
          {keys.map((k) => {
            const p = toPx(k.v as Vec2);
            return <rect key={k.id} x={p[0] - 3.5} y={p[1] - 3.5} width={7} height={7} fill="#1b1d21" stroke="#fb7299" strokeWidth={1.4} />;
          })}
        </g>,
      );
    }
    // 空对象：在定位点画一个小方块
    for (const { dm, layer: l } of hitOrder) {
      if (!visibleNow(dm, l) || !isNullish(l, time - dm.start)) continue;
      const g = geoms.get(l.id);
      if (!g) continue;
      const sel = selLayers.includes(l.id);
      overlayItems.push(
        <rect
          key={'null-' + l.id}
          x={g.anchor[0] - 6}
          y={g.anchor[1] - 6}
          width={12}
          height={12}
          fill={sel ? 'rgba(0,161,214,.25)' : 'rgba(0,0,0,.25)'}
          stroke={sel ? '#00a1d6' : 'rgba(255,255,255,.6)'}
          strokeDasharray={sel ? undefined : '2 2'}
          pointerEvents="none"
        />,
      );
    }
    // 选中/悬停的图层框
    for (const { dm, layer: l } of hitOrder) {
      const sel = selLayers.includes(l.id);
      const hov = hoverLayer === l.id;
      if (!sel && !hov) continue;
      const g = geoms.get(l.id);
      if (!g) continue;
      const dim = !visibleNow(dm, l);
      overlayItems.push(
        <g key={l.id} opacity={dim ? 0.45 : 1}>
          <path
            d={quadPath(g.quad)}
            fill="none"
            stroke={sel ? '#00a1d6' : 'rgba(255,255,255,.65)'}
            strokeWidth={sel ? 1.5 : 1}
            strokeDasharray={sel ? undefined : '4 3'}
          />
          {sel &&
            g.quad.map((c, i) => <rect key={i} x={c[0] - 3} y={c[1] - 3} width={6} height={6} fill="#fff" stroke="#00a1d6" strokeWidth={1} />)}
          {sel && (
            <g stroke="#fb7299" strokeWidth={1.5}>
              <circle cx={g.anchor[0]} cy={g.anchor[1]} r={5} fill="none" />
              <path d={`M${g.anchor[0] - 9},${g.anchor[1]}h18M${g.anchor[0]},${g.anchor[1] - 9}v18`} />
            </g>
          )}
        </g>,
      );
    }
  }

  const grid: React.ReactNode[] = [];
  if (showGrid && size.w) {
    for (let i = 1; i < 10; i++) {
      const x = (size.w * i) / 10;
      const y = (size.h * i) / 10;
      const strong = i === 5;
      grid.push(<line key={'x' + i} x1={x} y1={0} x2={x} y2={size.h} stroke={strong ? 'rgba(251,114,153,.5)' : 'rgba(255,255,255,.12)'} />);
      grid.push(<line key={'y' + i} x1={0} y1={y} x2={size.w} y2={y} stroke={strong ? 'rgba(251,114,153,.5)' : 'rgba(255,255,255,.12)'} />);
    }
  }
  if (showSafe && size.w) {
    for (const [k, f] of [
      ['a', 0.05],
      ['t', 0.1],
    ] as const) {
      grid.push(
        <rect
          key={k}
          x={size.w * f}
          y={size.h * f}
          width={size.w * (1 - 2 * f)}
          height={size.h * (1 - 2 * f)}
          fill="none"
          stroke="rgba(232,163,61,.55)"
          strokeDasharray="6 4"
        />,
      );
    }
  }

  const showing = entries.list.filter((en) => time >= en.dm.start && time < en.dm.start + (en.pre.duration ?? 0) * 1000).length;

  return (
    <div className="panel viewer">
      <div className="panel-head">
        <button className="btn comp-settings" title="合成设置（比例、时长、帧率、背景）" onClick={() => setState({ dialog: 'comp' })}>
          <Icon name="settings" />
          <span className="panel-title">合成</span>
          <span className="muted">{comp.width}×{comp.height}<span className="extra-meta"> · {comp.fps} fps · {formatTime(comp.duration)}</span></span>
        </button>
        <span className="muted viewer-count" title="只渲染当前时间正在显示的弹幕；出现时间靠后的弹幕显示在上层">
          {showing} / {danmakus.length} 条显示中
        </span>
        <span className="spacer" />
        <button className={'btn small' + (showGrid ? ' on' : '')} onClick={() => setState({ showGrid: !showGrid })} title="网格（10%）">
          <Icon name="grid" />
          <span>网格</span>
        </button>
        <button className={'btn small' + (showSafe ? ' on' : '')} onClick={() => setState({ showSafe: !showSafe })} title="安全框">
          <Icon name="safe" />
          <span>安全框</span>
        </button>
        <button className={'btn icon small maximize' + (large ? ' on' : '')}
          title={large ? '退出大画面（Esc）' : '最大化预览（F）'}
          onClick={() => setState({ largePreview: !large, hoverLayer: null })}>
          <Icon name={large ? 'close' : 'expand'} />
        </button>
      </div>
      <div className="viewer-body" ref={bodyRef}>
        <div className="stage" ref={stageRef} style={{ width: size.w, height: size.h, background: comp.background }}>
          {video.url && (
            <video
              key={video.url}
              ref={videoRef}
              src={video.url}
              muted={video.muted}
              preload="auto"
              playsInline
              onLoadedMetadata={(e) => {
                if (video.url !== getState().video.url) return;
                // 纯音频也走同一套播放时钟，保留工程选定的背景色。
                e.currentTarget.hidden = e.currentTarget.videoWidth === 0;
                const ms = e.currentTarget.duration * 1000;
                setState({ video: { ...getState().video, duration: ms } });
                // 用本次载入的 URL 合并文件名与自动延长的时长，一步撤销。
                if (Number.isFinite(ms) && ms > getState().project.comp.duration) {
                  updateProject((d) => {
                    d.comp.duration = Math.ceil(ms / 1000) * 1000;
                  }, video.url ?? undefined);
                }
                syncVideoTo(getState().time);
              }}
              onError={() => {
                if (getState().video.url === video.url) toast('无法播放参考文件，请检查音视频格式或编码', 'error');
              }}
            />
          )}
          <div className="bas-host" ref={hostRef} />
          <svg
            className={'overlay' + (dragging ? ' dragging' : '')}
            width={size.w}
            height={size.h}
            onPointerDown={large ? undefined : onPointerDown}
            onClick={large ? togglePlay : undefined}
            onDoubleClick={(e) => {
              const hit = hitTest(local(e));
              if (hit && !playing && !large) editText(hit.id);
            }}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onLostPointerCapture={onPointerUp}
            onPointerLeave={() => {
              setCoord(null);
              if (!drag.current && getState().hoverLayer) setState({ hoverLayer: null });
            }}
          >
            {grid}
            {overlayItems}
          </svg>
          {!large && !video.url && !playing && danmakus.every((dm) => !dm.layers.length) && (
            <div className="viewer-empty">
              <Icon name="text" size={28} />
              <strong>{danmakus.length ? '给这条弹幕添加内容' : '制作第一条弹幕'}</strong>
              <div className="actions">
                <button className="btn primary" onClick={() => editText()}><Icon name="plus" />添加文本</button>
                <button className="btn solid" onClick={() => setState({ dialog: 'import' })}>导入代码或字幕</button>
              </div>
              <span>也可拖入工程、SVG 或参考音视频</span>
            </div>
          )}
          {entries.errors.length > 0 && <div className="engine-error">引擎解析失败：{entries.errors.join('；')}</div>}
        </div>
      </div>
      <div className="viewer-foot">
        <button className={'btn icon' + (large ? '' : ' mobile-only')} title="播放或暂停" onClick={togglePlay}><Icon name={playing ? 'pause' : 'play'} /></button>
        <span className={large ? 'coord' : 'mobile-only coord'}>{formatTime(time)}</span>
        {large && (
          <>
            <input className="preview-scrub" aria-label="预览进度" type="range" min={0} max={comp.duration}
              step={1} value={time} onChange={(e) => setTime(+e.currentTarget.value)} onPointerUp={(e) => e.currentTarget.blur()} />
            <span className="coord">{formatTime(comp.duration)}</span>
          </>
        )}
        {!large && fresh && !playing && (
          <button className="btn small start-blank" title="新建空工程，可撤销" onClick={() => replaceProject(createProject(), true)}>
            <Icon name="plus" />从空白开始
          </button>
        )}
        {!large && !fresh && <span className="coord pointer">{coord ? `X ${coord[0].toFixed(1)}%  Y ${coord[1].toFixed(1)}%` : '双击文字编辑 · 拖动移位'}</span>}
        {!large && <span className="spacer" />}
        {range && (
          <button className="btn small on clear-range" title="清除预览区间（Alt+O）" onClick={() => setState({ range: null })}>
            <span>{formatTime(range.start)} – {formatTime(range.end)}</span>
            <Icon name="close" />
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="video/*,audio/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) loadReference(f);
            e.target.value = '';
          }}
        />
        {video.url ? (
          <>
            <span className="muted media-name" title={video.name ?? ''} style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              <Icon name="video" size={12} /> {video.name}
            </span>
            <button className="btn small icon" title={video.muted ? '取消静音' : '静音'} onClick={() => setState({ video: { ...video, muted: !video.muted } })}>
              <Icon name={video.muted ? 'mute' : 'sound'} />
            </button>
            <input className="volume" title="参考音视频音量" aria-label="参考音视频音量" type="range" min={0} max={1} step={0.01}
              value={video.volume} onChange={(e) => setState({ video: { ...getState().video, volume: +e.currentTarget.value, muted: false } })} />
            <button className="btn small icon" title="移除参考音视频" onClick={clearVideo}>
              <Icon name="close" />
            </button>
          </>
        ) : (
          !large && <button className="btn small media-load" onClick={() => fileRef.current?.click()} title="载入本地音视频对时。参考文件不会随工程导出。">
            <Icon name="video" />
            {project.video.fileName ? <span>重新载入 {project.video.fileName}</span> : '参考音视频'}
          </button>
        )}
      </div>
    </div>
  );
}
