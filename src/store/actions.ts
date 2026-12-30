import type { Draft } from 'immer';
import { LINEAR } from '../model/easing';
import { valueAt } from '../model/evaluate';
import {
  allLayers,
  createDanmaku,
  createLayer,
  danmakuLength,
  locateLayer,
  makeUniqueName,
  nameError,
  nextDanmakuName,
  sortedIndex,
  uid,
  type NewLayerOpts,
} from '../model/project';
import { getSpec } from '../model/props';
import type { ButtonTarget, Danmaku, Easing, Keyframe, Layer, LayerType, Project, PropValue } from '../model/types';
import { seekWhilePlaying } from './playback';
import { apply, getState, setState, toast, type KeyRef } from './store';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/*
 * 时间约定：时间指针、时间轴上显示的都是视频时间；
 * 图层的入出点与关键帧存的是相对所在弹幕出现时间（dm.start）的时间。
 */

function loc(d: Draft<Project> | Project, id: string) {
  return locateLayer(d as Project, id);
}
function editableLayer(d: Draft<Project> | Project, id: string): Layer | undefined {
  const r = loc(d, id);
  return r && !r.dm.locked && !r.layer.locked ? r.layer : undefined;
}
function findDm(d: Draft<Project> | Project, id: string): Danmaku | undefined {
  return (d as Project).danmakus.find((x) => x.id === id);
}

/** 当前时间相对某条弹幕出现时间的时间 */
function relNow(layerId: string, p: Project = getState().project): number {
  const r = locateLayer(p, layerId);
  return getState().time - (r?.dm.start ?? 0);
}

// ---------------------------------------------------------------------------
// 时间
// ---------------------------------------------------------------------------

export const frameMs = () => 1000 / getState().project.comp.fps;

/** 吸附到帧（关闭吸附时取整毫秒） */
export function snapTime(t: number, force = false): number {
  const s = getState();
  const v = Math.max(0, t);
  if (!s.snap && !force) return Math.round(v);
  const fd = 1000 / s.project.comp.fps;
  return Math.round(Math.round(v / fd) * fd);
}

export function setTime(t: number) {
  const s = getState();
  const v = clamp(Math.round(t), 0, s.project.comp.duration);
  // 播放中跳转要同时重置播放时钟，否则下一帧又被时钟改回去
  if (s.playing) seekWhilePlaying(v);
  else setState({ time: v });
}

export function stepFrames(n: number) {
  const fd = frameMs();
  const cur = getState().time;
  const frame = Math.round(cur / fd) + n;
  setTime(Math.round(Math.max(0, frame) * fd));
}

/** "上一个/下一个关键帧"可以停的时间：选中图层（或全部）的关键帧、入出点，以及弹幕的起止（视频时间） */
function navTimes(): number[] {
  const s = getState();
  const ids = s.selLayers.length ? new Set(s.selLayers) : null;
  const out = new Set<number>();
  for (const dm of s.project.danmakus) {
    if (!ids) {
      out.add(dm.start);
      out.add(dm.start + danmakuLength(dm));
    }
    for (const l of dm.layers) {
      if (ids && !ids.has(l.id)) continue;
      out.add(dm.start + l.inPoint);
      out.add(dm.start + l.outPoint);
      for (const st of Object.values(l.props)) for (const k of st.keys ?? []) out.add(dm.start + k.t);
    }
  }
  return [...out].sort((a, b) => a - b);
}

export function gotoNextKey() {
  const t = getState().time;
  const n = navTimes().find((x) => x > t);
  if (n !== undefined) setTime(n);
}

export function gotoPrevKey() {
  const t = getState().time;
  const list = navTimes().filter((x) => x < t);
  if (list.length) setTime(list[list.length - 1]);
}

// ---------------------------------------------------------------------------
// 选择
// ---------------------------------------------------------------------------

/** 去掉祖先也在列表里的图层：移动父级时子级已经跟着动了，不能再移一次 */
export function topmostSelected(ids: string[], layers: Layer[]): string[] {
  const set = new Set(ids);
  const byId = new Map(layers.map((l) => [l.id, l]));
  return ids.filter((id) => {
    let p = byId.get(id)?.parentId;
    const seen = new Set<string>();
    while (p && !seen.has(p)) {
      if (set.has(p)) return false;
      seen.add(p);
      p = byId.get(p)?.parentId;
    }
    return true;
  });
}

/** 当前弹幕：选中的那条，或选中图层所在的那条 */
export function activeDanmaku(): Danmaku | null {
  const s = getState();
  const byLayer = s.selLayers.length ? locateLayer(s.project, s.selLayers[0])?.dm : undefined;
  return byLayer ?? s.project.danmakus.find((d) => d.id === s.selDanmaku) ?? null;
}

export function selectDanmaku(id: string | null) {
  setState({ selDanmaku: id, selLayers: [], selKeys: [] });
}

export function selectLayer(id: string | null, mode: 'replace' | 'toggle' | 'add' = 'replace') {
  const s = getState();
  if (!id) {
    setState({ selLayers: [], selKeys: [] });
    return;
  }
  let sel: string[];
  if (mode === 'replace') sel = [id];
  else if (mode === 'toggle') sel = s.selLayers.includes(id) ? s.selLayers.filter((x) => x !== id) : [...s.selLayers, id];
  else sel = s.selLayers.includes(id) ? s.selLayers : [...s.selLayers, id];
  const dm = locateLayer(s.project, sel[0] ?? id)?.dm;
  setState({ selLayers: sel, selKeys: mode === 'replace' ? [] : s.selKeys, selDanmaku: dm?.id ?? s.selDanmaku });
}

const sameRef = (a: KeyRef, b: KeyRef) => a.keyId === b.keyId && a.layerId === b.layerId && a.propId === b.propId;

export function selectKeys(refs: KeyRef[], mode: 'replace' | 'toggle' | 'add' = 'replace') {
  const s = getState();
  let sel: KeyRef[];
  if (mode === 'replace') sel = refs;
  else if (mode === 'toggle') {
    sel = [...s.selKeys];
    for (const r of refs) {
      const i = sel.findIndex((x) => sameRef(x, r));
      if (i >= 0) sel.splice(i, 1);
      else sel.push(r);
    }
  } else {
    sel = [...s.selKeys];
    for (const r of refs) if (!sel.some((x) => sameRef(x, r))) sel.push(r);
  }
  const layerIds = [...new Set(sel.map((r) => r.layerId))];
  const dm = layerIds.length ? locateLayer(s.project, layerIds[0])?.dm : undefined;
  setState({ selKeys: sel, selLayers: layerIds.length ? layerIds : s.selLayers, selDanmaku: dm?.id ?? s.selDanmaku });
}

export function isKeySelected(r: KeyRef) {
  return getState().selKeys.some((x) => sameRef(x, r));
}

// ---------------------------------------------------------------------------
// 弹幕
// ---------------------------------------------------------------------------

function cloneLayer(l: Layer): Layer {
  const c = structuredClone(l) as Layer;
  c.id = uid('L');
  for (const st of Object.values(c.props)) for (const k of st.keys ?? []) k.id = uid('K');
  return c;
}

/** 克隆一组图层（新 id），并保持它们之间的父子关系 */
function cloneLayers(layers: Layer[]): Layer[] {
  const idMap = new Map<string, string>();
  const out = layers.map((l) => {
    const c = cloneLayer(l);
    idMap.set(l.id, c.id);
    return c;
  });
  for (const c of out) if (c.parentId) c.parentId = idMap.get(c.parentId) ?? null;
  return out;
}

/** 名字在一条弹幕里合法且不重复 */
function fixNames(layers: Layer[], existing: Layer[] = []) {
  const done: Layer[] = [...existing];
  for (const l of layers) {
    if (nameError(l.name, done, l.id)) l.name = makeUniqueName(l.name || 'layer', done, l.id);
    done.push(l);
  }
}

/** 时间轴长度至少放得下所有弹幕 */
function fitDuration(d: Draft<Project>) {
  const end = Math.max(0, ...d.danmakus.map((x) => x.start + danmakuLength(x as Danmaku)));
  if (end > d.comp.duration) d.comp.duration = Math.ceil(end / 1000) * 1000;
}

/**
 * 新建一条弹幕（默认在时间指针处出现）。layers 会被克隆后放进去；
 * 新弹幕按出现时间插入列表，并成为当前弹幕。
 */
export function addDanmaku(opts: { name?: string; start?: number; layers?: Layer[]; expand?: boolean } = {}): string {
  const s = getState();
  const start = Math.max(0, Math.round(opts.start ?? s.time));
  const layers = opts.layers ? cloneLayers(opts.layers) : [];
  // 导入的图层保留原来的 id 关系即可，但要保证工程内唯一：上面克隆时已经换了新 id
  fixNames(layers);
  const dm = createDanmaku(opts.name || nextDanmakuName(s.project.danmakus), start, layers);
  apply((d) => {
    d.danmakus.splice(sortedIndex(d.danmakus as Danmaku[], start), 0, dm);
    fitDuration(d);
  });
  const expand = opts.expand ?? layers.length <= 8;
  setState({
    selDanmaku: dm.id,
    mobilePanel: 'timeline',
    selLayers: [],
    selKeys: [],
    expanded: { ...getState().expanded, [dm.id]: expand },
  });
  return dm.id;
}

export function deleteDanmakus(ids: string[]) {
  if (!ids.length) return;
  const set = new Set(ids);
  for (const dm of getState().project.danmakus) {
    if (dm.locked || dm.layers.some((l) => l.locked)) set.delete(dm.id);
  }
  if (set.size < ids.length) toast('已跳过锁定的弹幕或含锁定图层的弹幕', 'warn');
  if (!set.size) return;
  apply((d) => {
    d.danmakus = d.danmakus.filter((x) => !set.has(x.id));
  });
  setState({ selLayers: [], selKeys: [] });
}

export function duplicateDanmaku(id: string): string | null {
  const src = getState().project.danmakus.find((d) => d.id === id);
  if (!src) return null;
  return addDanmaku({ name: src.name + ' 副本', start: src.start, layers: src.layers, expand: !!getState().expanded[id] });
}

export function updateDanmaku(id: string, patch: Partial<Pick<Danmaku, 'name' | 'enabled' | 'locked'>>, merge?: string) {
  apply((d) => {
    const x = findDm(d, id);
    if (x && (!x.locked || patch.name === undefined)) Object.assign(x, patch);
  }, { merge });
}

/** 改出现时间：整条弹幕（连同全部图层）一起移动 */
export function setDanmakuStart(id: string, start: number, merge?: string) {
  apply((d) => {
    const x = findDm(d, id);
    if (!x || x.locked) return;
    x.start = Math.max(0, Math.round(start));
    fitDuration(d);
  }, { merge });
}

// ---------------------------------------------------------------------------
// 图层（都在所属的那条弹幕里操作）
// ---------------------------------------------------------------------------

/** 当前弹幕；没有就在时间指针处新建一条 */
function ensureDanmaku(): Danmaku {
  const dm = activeDanmaku();
  if (dm) return dm;
  const id = addDanmaku();
  return getState().project.danmakus.find((d) => d.id === id)!;
}

export function addLayer(type: LayerType, opts: NewLayerOpts = {}): string {
  const s = getState();
  const active = activeDanmaku();
  // 空工程直接添加图层时，把创建首条弹幕合并到同一步撤销。
  const dm = active ?? createDanmaku(nextDanmakuName(s.project.danmakus), s.time);
  if (dm.locked) {
    toast('这条弹幕已锁定，请先解锁或新建弹幕', 'warn');
    return '';
  }
  // 入点 = 时间指针（相对这条弹幕）；出点默认跟这条弹幕的结尾对齐，至少 3 秒
  const tin = opts.inPoint ?? Math.max(0, s.time - dm.start);
  const tout = opts.outPoint ?? Math.max(tin + 3000, danmakuLength(dm));
  let newId = '';
  apply((d) => {
    if (!active) d.danmakus.splice(sortedIndex(d.danmakus, dm.start), 0, dm);
    const x = findDm(d, dm.id);
    if (!x) return;
    const layer = createLayer(type, x.layers as Layer[], tout, { ...opts, inPoint: tin, outPoint: tout });
    newId = layer.id;
    // 插在这条弹幕里选中图层中最上面那个的上方；没有选中则放最上层
    const idxs = s.selLayers.map((id) => x.layers.findIndex((l) => l.id === id)).filter((i) => i >= 0);
    x.layers.splice(idxs.length ? Math.min(...idxs) : 0, 0, layer);
    fitDuration(d);
  });
  if (s.time < dm.start) setTime(dm.start);
  setState({ selDanmaku: dm.id, selLayers: [newId], selKeys: [], rightTab: 'props', mobilePanel: 'side', expanded: { ...getState().expanded, [dm.id]: true } });
  return newId;
}

/** 批量加入现成的图层（导入 SVG 时用）：放进当前弹幕的最上面 */
export function insertLayers(layers: Layer[], select = true) {
  const dm = ensureDanmaku();
  if (dm.locked) {
    toast('请先解锁当前弹幕', 'warn');
    return false;
  }
  apply((d) => {
    const x = findDm(d, dm.id);
    if (!x) return;
    fixNames(layers, x.layers as Layer[]);
    x.layers.unshift(...layers);
    fitDuration(d);
  });
  if (select) setState({ selDanmaku: dm.id, selLayers: layers.map((l) => l.id), selKeys: [] });
  return true;
}

export function deleteLayers(ids: string[]) {
  if (!ids.length) return;
  const set = new Set(ids);
  for (const dm of getState().project.danmakus) {
    for (const l of dm.layers) {
      if (dm.locked || l.locked) {
        set.delete(l.id);
        if (l.parentId) set.delete(l.parentId);
      }
    }
  }
  if (set.size < ids.length) toast('已跳过锁定图层及其父级', 'warn');
  if (!set.size) return;
  apply((d) => {
    for (const x of d.danmakus) {
      if (!x.layers.some((l) => set.has(l.id))) continue;
      x.layers = x.layers.filter((l) => !set.has(l.id));
      for (const l of x.layers) if (l.parentId && set.has(l.parentId)) l.parentId = null;
    }
  });
  setState({ selLayers: [], selKeys: [] });
}

export function duplicateLayers(ids: string[]) {
  if (!ids.length) return;
  const created: string[] = [];
  // 从普通状态里取源图层再克隆：immer 的草稿是 Proxy，structuredClone 会抛 DataCloneError
  const plain = getState().project;
  apply((d) => {
    for (const x of d.danmakus) {
      if (x.locked) continue;
      const src = (plain.danmakus.find((p) => p.id === x.id)?.layers ?? []).filter((l) => ids.includes(l.id));
      if (!src.length) continue;
      const copies = cloneLayers(src);
      // 从后往前插入，保持各自在原图层上方
      const pairs = src.map((l, i) => ({ at: x.layers.findIndex((y) => y.id === l.id), layer: copies[i] }));
      for (const { at, layer } of pairs.sort((a, b) => b.at - a.at)) {
        layer.name = makeUniqueName(layer.name.replace(/_?\d+$/, '') + '2', x.layers as Layer[]);
        x.layers.splice(Math.max(0, at), 0, layer);
        created.push(layer.id);
      }
    }
  });
  if (created.length) setState({ selLayers: created, selKeys: [] });
  else toast('请先解锁弹幕', 'warn');
}

/** 把图层移动到它所在弹幕里的新序号（0 为最上层） */
export function moveLayer(id: string, toIndex: number) {
  apply((d) => {
    const r = loc(d, id);
    if (!r || r.dm.locked || r.layer.locked) return;
    const ls = r.dm.layers;
    const from = ls.findIndex((l) => l.id === id);
    const [l] = ls.splice(from, 1);
    ls.splice(clamp(toIndex, 0, ls.length), 0, l);
  });
}

export function moveLayersBy(ids: string[], delta: number) {
  apply((d) => {
    for (const x of d.danmakus) {
      if (x.locked) continue;
      const ls = x.layers;
      const idx = ids.map((id) => ls.findIndex((l) => l.id === id && !l.locked)).filter((i) => i >= 0).sort((a, b) => a - b);
      if (!idx.length) continue;
      if (delta < 0 && idx[0] === 0) continue;
      if (delta > 0 && idx[idx.length - 1] === ls.length - 1) continue;
      for (const i of delta < 0 ? idx : [...idx].reverse()) {
        const j = i + delta;
        const tmp = ls[j];
        ls[j] = ls[i];
        ls[i] = tmp;
      }
    }
  });
}

export function renameLayer(id: string, name: string): string | null {
  const r = locateLayer(getState().project, id);
  if (!r) return '图层不存在';
  if (r.dm.locked || r.layer.locked) return '请先解锁后再重命名';
  // BAS 对象名只需在同一条弹幕里不重复
  const err = nameError(name, r.dm.layers, id);
  if (err) return err;
  apply((d) => {
    const l = editableLayer(d, id);
    if (l) l.name = name;
  });
  return null;
}

export function updateLayer(id: string, patch: Partial<Pick<Layer, 'note' | 'enabled' | 'locked' | 'isNull'>>, merge?: string) {
  apply((d) => {
    const r = loc(d, id);
    if (!r || r.dm.locked || (r.layer.locked && (patch.note !== undefined || patch.isNull !== undefined))) return;
    Object.assign(r.layer, patch);
  }, { merge });
}

/** 设置入出点（相对所在弹幕的出现时间） */
export function setInOut(id: string, inPoint: number | null, outPoint: number | null, merge?: string) {
  apply((d) => {
    const l = editableLayer(d, id);
    if (!l) return;
    let a = inPoint ?? l.inPoint;
    let b = outPoint ?? l.outPoint;
    a = Math.max(0, Math.round(a));
    b = Math.round(b);
    if (inPoint !== null && a >= b) a = b - 1;
    if (outPoint !== null && b <= a) b = a + 1;
    l.inPoint = Math.max(0, a);
    l.outPoint = Math.max(l.inPoint + 1, b);
    fitDuration(d);
  }, { merge });
}

/** 用视频时间设置入出点 */
export function setInOutAbs(id: string, inAbs: number | null, outAbs: number | null, merge?: string) {
  const start = locateLayer(getState().project, id)?.dm.start ?? 0;
  setInOut(id, inAbs === null ? null : inAbs - start, outAbs === null ? null : outAbs - start, merge);
}

/** 整体平移图层（入出点与全部关键帧） */
export function shiftLayers(ids: string[], delta: number, base: Map<string, Layer>, merge?: string) {
  apply((d) => {
    for (const id of ids) {
      const l = editableLayer(d, id);
      const b = base.get(id);
      if (!l || !b) continue;
      // 入点和所有关键帧都不能移到弹幕出现之前：整体位移量按最早的那个限制，保持相对间隔
      let earliest = b.inPoint;
      for (const st of Object.values(b.props)) for (const k of st.keys ?? []) earliest = Math.min(earliest, k.t);
      const dd = Math.max(delta, -earliest);
      l.inPoint = b.inPoint + dd;
      l.outPoint = b.outPoint + dd;
      for (const [pid, st] of Object.entries(l.props)) {
        const bk = b.props[pid]?.keys;
        if (!st.keys || !bk) continue;
        st.keys.forEach((k, i) => {
          if (bk[i]) k.t = bk[i].t + dd;
        });
      }
    }
    fitDuration(d);
  }, { merge });
}

export function setParent(id: string, parentId: string | null, position?: [number, number]) {
  const r = locateLayer(getState().project, id);
  if (!r) return;
  const layers = r.dm.layers;
  if (parentId) {
    const p = layers.find((l) => l.id === parentId);
    if (!p) {
      toast('父级必须在同一条弹幕里', 'warn');
      return;
    }
    if (p.type !== 'text') {
      toast('BAS 只支持文本图层作父级（可以新建一个空对象）', 'warn');
      return;
    }
    // 不能把自己或自己的后代设为父级
    let q: Layer | undefined = p;
    const seen = new Set<string>([id]);
    while (q) {
      if (seen.has(q.id)) {
        toast('不能形成父子循环', 'warn');
        return;
      }
      seen.add(q.id);
      q = q.parentId ? layers.find((l) => l.id === q!.parentId) : undefined;
    }
  }
  apply((d) => {
    const l = editableLayer(d, id);
    if (!l) return;
    l.parentId = parentId;
    if (position && !l.props.position.keys) l.props.position.v = position;
  });
}

export function setTarget(id: string, target: ButtonTarget, merge?: string) {
  apply((d) => {
    const l = editableLayer(d, id);
    if (l) l.target = target;
  }, { merge });
}

// ---------------------------------------------------------------------------
// 属性与关键帧（关键帧时间相对所在弹幕）
// ---------------------------------------------------------------------------

function upsertKey(keys: Keyframe[], t: number, v: PropValue) {
  const hit = keys.find((k) => Math.abs(k.t - t) < 0.5);
  if (hit) {
    hit.v = v;
    return hit.id;
  }
  const prev = [...keys].reverse().find((k) => k.t < t);
  const k: Keyframe = { id: uid('K'), t, v, ease: prev ? { ...prev.ease } : LINEAR };
  keys.push(k);
  keys.sort((a, b) => a.t - b.t);
  return k.id;
}

/**
 * 修改属性值：码表开启时在当前时间写入/更新关键帧（AE 的行为），否则改静态值。
 */
export function setProp(layerId: string, propId: string, value: PropValue, merge?: string) {
  setPropMany([{ layerId, propId, value }], merge);
}

/** 同时修改多个图层的同一属性（多选拖拽时） */
export function setPropMany(updates: { layerId: string; propId: string; value: PropValue }[], merge?: string) {
  const p = getState().project;
  const times = new Map(updates.map((u) => [u.layerId, Math.max(0, relNow(u.layerId, p))]));
  apply((d) => {
    for (const u of updates) {
      const l = editableLayer(d, u.layerId);
      const st = l?.props[u.propId];
      if (!l || !st) continue;
      const spec = getSpec(l.type, u.propId);
      if (st.keys && spec?.anim) upsertKey(st.keys as Keyframe[], times.get(u.layerId)!, u.value);
      else st.v = u.value;
    }
  }, { merge });
}

/** 码表开关：开 → 在当前时间建关键帧；关 → 取当前值为静态值并删掉所有关键帧 */
export function toggleStopwatch(layerId: string, propId: string) {
  const t = Math.max(0, relNow(layerId));
  apply((d) => {
    const l = editableLayer(d, layerId);
    const st = l?.props[propId];
    const spec = l && getSpec(l.type, propId);
    if (!l || !st || !spec?.anim) return;
    if (st.keys) {
      st.v = valueAt(st as never, spec, t);
      st.keys = null;
    } else {
      st.keys = [{ id: uid('K'), t, v: Array.isArray(st.v) ? [st.v[0], st.v[1]] : st.v, ease: LINEAR }];
    }
  });
}

/** 在当前时间添加或删除关键帧（关键帧导航中间那个按钮） */
export function toggleKeyAtTime(layerId: string, propId: string) {
  const t = Math.max(0, relNow(layerId));
  apply((d) => {
    const l = editableLayer(d, layerId);
    const st = l?.props[propId];
    const spec = l && getSpec(l.type, propId);
    if (!l || !st || !spec?.anim) return;
    if (!st.keys) {
      st.keys = [{ id: uid('K'), t, v: Array.isArray(st.v) ? [st.v[0], st.v[1]] : st.v, ease: LINEAR }];
      return;
    }
    const i = st.keys.findIndex((k) => Math.abs(k.t - t) < 0.5);
    if (i >= 0) {
      const v = valueAt(st as never, spec, t);
      st.keys.splice(i, 1);
      if (!st.keys.length) {
        st.keys = null;
        st.v = v;
      }
    } else upsertKey(st.keys as Keyframe[], t, valueAt(st as never, spec, t));
  });
}

export function removeKeys(refs: KeyRef[]) {
  if (!refs.length) return;
  const p = getState().project;
  apply((d) => {
    for (const r of refs) {
      const l = editableLayer(d, r.layerId);
      const st = l?.props[r.propId];
      if (!l || !st?.keys) continue;
      const spec = getSpec(l.type, r.propId)!;
      const v = valueAt(st as never, spec, Math.max(0, relNow(r.layerId, p)));
      st.keys = st.keys.filter((k) => k.id !== r.keyId);
      if (!st.keys.length) {
        st.keys = null;
        st.v = v;
      }
    }
  });
  setState({ selKeys: [] });
}

export type KeySnapshot = Map<string, Keyframe[]>; // `${layerId}/${propId}` → 拖动开始时的关键帧

export function keyTiming(project: Project, refs: KeyRef[]) {
  const keys: { ref: KeyRef; t: number }[] = [];
  let start = Infinity;
  let minDelta = -Infinity;
  let maxDelta = Infinity;
  for (const ref of refs) {
    const found = locateLayer(project, ref.layerId);
    if (!found || found.dm.locked || found.layer.locked) continue;
    const key = found.layer.props[ref.propId]?.keys?.find((item) => item.id === ref.keyId);
    if (!key) continue;
    const abs = found.dm.start + key.t;
    keys.push({ ref, t: key.t });
    start = Math.min(start, abs);
    minDelta = Math.max(minDelta, -key.t);
    maxDelta = Math.min(maxDelta, Math.max(0, project.comp.duration - abs));
  }
  return keys.length ? { keys, start, minDelta, maxDelta } : null;
}

export function moveKeyframes(refs: KeyRef[], target: { time: number } | { frames: number }) {
  const timing = keyTiming(getState().project, refs);
  if (!timing) return;
  const { keys, start, minDelta, maxDelta } = timing;
  const frameDuration = frameMs();
  const frame = Math.round(start / frameDuration);
  const requested = 'time' in target
    ? Math.round(target.time) - start
    : Math.round((frame + target.frames) * frameDuration) - Math.round(frame * frameDuration);
  if (!Number.isFinite(requested)) return;
  const delta = clamp(requested, minDelta, maxDelta);
  if (delta !== requested) toast(delta > requested ? '已到弹幕起点' : '已到时间轴末尾', 'warn');
  if (!delta) return;
  const moved = new Set(keys.map(({ ref }) => ref.keyId));
  const tracks = snapshotKeys(keys.map(({ ref }) => ref));
  const updates = keys.map(({ ref, t }) => ({ ref, t: t + delta }));
  for (const { ref, t } of updates) {
    if (tracks.get(`${ref.layerId}/${ref.propId}`)?.some((key) => key.t === t && !moved.has(key.id))) {
      toast('目标时间已有同属性关键帧，请换一个时间或一起选中移动', 'warn');
      return;
    }
  }
  setKeyTimes(updates);
}

/** 拖动开始时记下受影响属性的全部关键帧 */
export function snapshotKeys(refs: KeyRef[]): KeySnapshot {
  const snap: KeySnapshot = new Map();
  const p = getState().project;
  for (const r of refs) {
    const tk = `${r.layerId}/${r.propId}`;
    if (snap.has(tk)) continue;
    const keys = locateLayer(p, r.layerId)?.layer.props[r.propId]?.keys;
    if (keys) snap.set(tk, keys);
  }
  return snap;
}

/**
 * 按拖动开始时的快照移动关键帧：每次都从快照重算，所以途经的关键帧只是暂时被盖住，
 * 拖过去之后会恢复；松手时撞到同一时间的才被替换。
 */
export function dragKeys(snap: KeySnapshot, moved: Set<string>, delta: number, merge: string) {
  apply((d) => {
    for (const [tk, base] of snap) {
      const [lid, pid] = tk.split('/');
      const st = editableLayer(d, lid)?.props[pid];
      if (!st) continue;
      const byTime = new Map<number, Keyframe>();
      for (const k of base) if (!moved.has(k.id)) byTime.set(k.t, { ...k });
      for (const k of base) if (moved.has(k.id)) byTime.set(Math.max(0, Math.round(k.t + delta)), { ...k, t: Math.max(0, Math.round(k.t + delta)) });
      st.keys = [...byTime.values()].sort((a, b) => a.t - b.t);
    }
  }, { merge });
}

/** 设置关键帧时间（相对所在弹幕），同一属性上撞到同一时间的旧关键帧会被覆盖 */
export function setKeyTimes(updates: { ref: KeyRef; t: number }[], merge?: string) {
  apply((d) => {
    const touched = new Map<string, Set<string>>();
    for (const u of updates) {
      const l = editableLayer(d, u.ref.layerId);
      const st = l?.props[u.ref.propId];
      const k = st?.keys?.find((x) => x.id === u.ref.keyId);
      if (!k) continue;
      k.t = Math.max(0, Math.round(u.t));
      const tk = `${u.ref.layerId}/${u.ref.propId}`;
      if (!touched.has(tk)) touched.set(tk, new Set());
      touched.get(tk)!.add(k.id);
    }
    for (const [tk, moved] of touched) {
      const [lid, pid] = tk.split('/');
      const st = editableLayer(d, lid)!.props[pid];
      if (!st.keys) continue;
      const byTime = new Map<number, Keyframe>();
      for (const k of st.keys as Keyframe[]) {
        const prev = byTime.get(k.t);
        if (!prev || moved.has(k.id)) byTime.set(k.t, k);
      }
      st.keys = [...byTime.values()].sort((a, b) => a.t - b.t);
    }
  }, { merge });
}

export function setKeysEase(refs: KeyRef[], ease: Easing, merge?: string) {
  if (!refs.length) return;
  apply((d) => {
    for (const r of refs) {
      const k = editableLayer(d, r.layerId)?.props[r.propId]?.keys?.find((x) => x.id === r.keyId);
      if (k) k.ease = { ...ease };
    }
  }, { merge });
}

export function setKeyValue(ref: KeyRef, v: PropValue, merge?: string) {
  apply((d) => {
    const k = editableLayer(d, ref.layerId)?.props[ref.propId]?.keys?.find((x) => x.id === ref.keyId);
    if (k) k.v = v;
  }, { merge });
}

/** 所有关键帧引用（用于全选） */
export function allKeyRefs(layerIds?: string[]): KeyRef[] {
  const out: KeyRef[] = [];
  for (const l of allLayers(getState().project)) {
    if (layerIds && !layerIds.includes(l.id)) continue;
    for (const [pid, st] of Object.entries(l.props)) for (const k of st.keys ?? []) out.push({ layerId: l.id, propId: pid, keyId: k.id });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 工程设置
// ---------------------------------------------------------------------------

export function updateProject(fn: (d: Draft<Project>) => void, merge?: string) {
  apply(fn, { merge });
}
