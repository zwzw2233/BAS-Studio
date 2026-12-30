/**
 * 编辑器内的复制 / 粘贴（不经过系统剪贴板）：
 * - 选中了关键帧：复制关键帧，粘贴到选中图层的同名属性上，以当前时间为起点、保持相对时间
 * - 选中了图层：复制图层，粘贴进当前弹幕（父子关系在一起复制时保留）
 * - 只选中了弹幕：复制整条弹幕，粘贴成在时间指针处出现的新弹幕
 */
import { locateLayer, uid } from '../model/project';
import { getSpec } from '../model/props';
import type { Danmaku, Easing, Keyframe, Layer, LayerType, PropValue } from '../model/types';
import { addDanmaku, insertLayers } from './actions';
import { apply, getState, toast } from './store';

interface KeyClip {
  kind: 'keys';
  items: { propId: string; layerType: LayerType; dt: number; v: PropValue; ease: Easing }[];
}
interface LayerClip {
  kind: 'layers';
  layers: Layer[];
}
interface DanmakuClip {
  kind: 'danmaku';
  dm: Danmaku;
}

let clip: KeyClip | LayerClip | DanmakuClip | null = null;

const cloneV = (v: PropValue): PropValue => (Array.isArray(v) ? [v[0], v[1]] : v);

export function copySelection(): boolean {
  const s = getState();
  if (s.selKeys.length) {
    const found: { propId: string; layerType: LayerType; k: Keyframe }[] = [];
    for (const r of s.selKeys) {
      const l = locateLayer(s.project, r.layerId)?.layer;
      const k = l?.props[r.propId]?.keys?.find((x) => x.id === r.keyId);
      if (l && k) found.push({ propId: r.propId, layerType: l.type, k });
    }
    if (!found.length) return false;
    const t0 = Math.min(...found.map((f) => f.k.t));
    clip = {
      kind: 'keys',
      items: found.map((f) => ({ propId: f.propId, layerType: f.layerType, dt: f.k.t - t0, v: cloneV(f.k.v), ease: { ...f.k.ease } })),
    };
    toast(`已复制 ${found.length} 个关键帧`, 'ok');
    return true;
  }
  if (s.selLayers.length) {
    const layers = s.project.danmakus.flatMap((d) => d.layers).filter((l) => s.selLayers.includes(l.id));
    clip = { kind: 'layers', layers: structuredClone(layers) as Layer[] };
    toast(`已复制 ${layers.length} 个图层`, 'ok');
    return true;
  }
  const dm = s.project.danmakus.find((d) => d.id === s.selDanmaku);
  if (dm) {
    clip = { kind: 'danmaku', dm: structuredClone(dm) as Danmaku };
    toast(`已复制弹幕“${dm.name}”`, 'ok');
    return true;
  }
  return false;
}

export function pasteClipboard(): boolean {
  if (!clip) return false;
  const s = getState();
  if (clip.kind === 'keys') {
    const c = clip;
    const targets = s.selLayers;
    if (!targets.length) {
      toast('先选中要粘贴到的图层', 'warn');
      return false;
    }
    let pasted = 0;
    let skipped = 0;
    // 每个图层按它所在弹幕换算成相对时间
    const rel = new Map(targets.map((id) => [id, s.time - (locateLayer(s.project, id)?.dm.start ?? 0)]));
    apply((d) => {
      for (const id of targets) {
        const r = locateLayer(d, id);
        if (!r || r.dm.locked || r.layer.locked) {
          skipped += c.items.length;
          continue;
        }
        const l = r.layer;
        for (const it of c.items) {
          const spec = getSpec(l.type, it.propId);
          const st = l.props[it.propId];
          // 不同类型图层间只粘贴同名且同种取值的属性
          if (!spec || !st || !spec.anim || (it.layerType !== l.type && getSpec(it.layerType, it.propId)?.kind !== spec.kind)) {
            skipped++;
            continue;
          }
          if (!st.keys) st.keys = [];
          const at = Math.max(0, Math.round(rel.get(id)! + it.dt));
          const hit = st.keys.find((k) => Math.abs(k.t - at) < 0.5);
          if (hit) {
            hit.v = cloneV(it.v);
            hit.ease = { ...it.ease };
          } else st.keys.push({ id: uid('K'), t: at, v: cloneV(it.v), ease: { ...it.ease } });
          st.keys.sort((a, b) => a.t - b.t);
          pasted++;
        }
      }
    });
    if (pasted) toast(`已粘贴 ${pasted} 个关键帧${skipped ? `（${skipped} 个属性不匹配已跳过）` : ''}`, 'ok');
    else toast('没有可以粘贴到的属性', 'warn');
    return pasted > 0;
  }
  if (clip.kind === 'danmaku') {
    addDanmaku({ name: clip.dm.name + ' 副本', start: s.time, layers: clip.dm.layers });
    toast('已在时间指针处粘贴为新弹幕', 'ok');
    return true;
  }
  // 图层：克隆（新 id，保持一起复制的父子关系）后放进当前弹幕
  const idMap = new Map<string, string>();
  const copies = clip.layers.map((l) => {
    const c = structuredClone(l) as Layer;
    idMap.set(l.id, (c.id = uid('L')));
    for (const st of Object.values(c.props)) for (const k of st.keys ?? []) k.id = uid('K');
    return c;
  });
  for (const c of copies) if (c.parentId) c.parentId = idMap.get(c.parentId) ?? null;
  if (!insertLayers(copies)) return false;
  toast(`已粘贴 ${copies.length} 个图层`, 'ok');
  return true;
}
