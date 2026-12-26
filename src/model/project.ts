import { PROPS } from './props';
import type { Danmaku, Layer, LayerType, Project, PropState, PropValue } from './types';

let idCounter = 0;
export function uid(prefix = ''): string {
  idCounter = (idCounter + 1) % 1e6;
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) + idCounter.toString(36);
}

/** BAS 词法里的关键字及解析器内部用到的名字，不能作为对象名 */
const RESERVED = new Set(['def', 'set', 'let', 'then', 'apply', 'clone', 'text', 'path', 'button', 'av', 'seek', 'bangumi']);

export const NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;

export function nameError(name: string, layers: Layer[], selfId?: string): string | null {
  if (!name) return '名称不能为空';
  if (!NAME_RE.test(name)) return '只能包含字母、数字、下划线，且以字母开头';
  if (RESERVED.has(name)) return `“${name}” 是保留字`;
  if (/^(tpl|obj)_/.test(name)) return '不要以 tpl_ / obj_ 开头（解析器内部使用）';
  if (layers.some((l) => l.name === name && l.id !== selfId)) return '名称重复';
  return null;
}

/** 把任意字符串整理成合法且不重复的对象名 */
export function makeUniqueName(base: string, layers: Layer[], selfId?: string): string {
  // 去掉非法字符和解析器内部前缀（模板实例名形如 tpl_a_0 / obj_a_1）
  let b = String(base ?? '')
    .replace(/[^A-Za-z0-9_]/g, '')
    .replace(/^((tpl|obj)_+)+/i, '');
  if (!/^[A-Za-z]/.test(b)) b = 'l' + b;
  if (RESERVED.has(b)) b = b + '_1';
  if (!nameError(b, layers, selfId)) return b;
  const m = b.match(/^(.*?)(\d+)$/);
  const stem = m ? m[1] : b;
  let n = m ? Number(m[2]) : 1;
  for (let i = 0; i < 100000; i++, n++) {
    const cand = `${stem}${n}`;
    if (!nameError(cand, layers, selfId)) return cand;
  }
  return 'l' + uid().replace(/[^A-Za-z0-9]/g, '');
}

function cloneValue(v: PropValue): PropValue {
  return Array.isArray(v) ? [v[0], v[1]] : v;
}

export function defaultProps(type: LayerType): Record<string, PropState> {
  const out: Record<string, PropState> = {};
  for (const s of PROPS[type]) out[s.id] = { v: cloneValue(s.def), keys: null };
  return out;
}

export interface NewLayerOpts {
  isNull?: boolean;
  inPoint?: number;
  outPoint?: number;
  props?: Partial<Record<string, PropValue>>;
}

export function createLayer(type: LayerType, layers: Layer[], duration: number, opts: NewLayerOpts = {}): Layer {
  const prefix = opts.isNull ? 'null' : type === 'text' ? 'text' : type === 'path' ? 'shape' : 'btn';
  const layer: Layer = {
    id: uid('L'),
    name: makeUniqueName(prefix + '1', layers),
    note: '',
    type,
    parentId: null,
    inPoint: opts.inPoint ?? 0,
    outPoint: opts.outPoint ?? duration,
    enabled: true,
    locked: false,
    isNull: !!opts.isNull,
    props: defaultProps(type),
  };
  if (opts.isNull) {
    layer.props.content.v = ' ';
    layer.props.textShadow.v = 0;
    layer.props.fontSize.v = 5;
    layer.props.anchor.v = [0, 0];
  }
  if (type === 'button') layer.target = { kind: 'seek', time: 0 };
  for (const [k, v] of Object.entries(opts.props ?? {})) {
    if (v !== undefined && layer.props[k]) layer.props[k].v = cloneValue(v);
  }
  return layer;
}

export function createProject(name = '未命名工程'): Project {
  return {
    format: 'bas-studio-project',
    version: 2,
    name,
    comp: { width: 1920, height: 1080, duration: 10000, fps: 30, background: '#1b1d22' },
    export: { pretty: true, comments: true, omitDefaults: true, bakeStep: 50, sizeLimitKB: 512 },
    video: { fileName: null },
    danmakus: [],
  };
}

export function createDanmaku(name: string, start = 0, layers: Layer[] = []): Danmaku {
  return { id: uid('D'), name, start: Math.max(0, Math.round(start)), enabled: true, locked: false, layers };
}

/** 新弹幕的默认名字：弹幕1、弹幕2…… */
export function nextDanmakuName(danmakus: Danmaku[]): string {
  let n = danmakus.length + 1;
  while (danmakus.some((d) => d.name === `弹幕${n}`)) n++;
  return `弹幕${n}`;
}

/** 弹幕的长度（相对出现时间）：所有图层出点的最大值 */
export function danmakuLength(d: Danmaku): number {
  let m = 0;
  for (const l of d.layers) m = Math.max(m, l.outPoint);
  return m;
}

export function allLayers(p: Project): Layer[] {
  return p.danmakus.flatMap((d) => d.layers);
}

/** 找到图层以及它所在的弹幕 */
export function locateLayer(p: Project, layerId: string): { dm: Danmaku; layer: Layer } | null {
  for (const dm of p.danmakus) {
    const layer = dm.layers.find((l) => l.id === layerId);
    if (layer) return { dm, layer };
  }
  return null;
}

/** 按出现时间排好的插入位置（同一时间的排在后面） */
export function sortedIndex(danmakus: Danmaku[], start: number): number {
  let i = 0;
  while (i < danmakus.length && danmakus[i].start <= start) i++;
  return i;
}

/** 一个演示用的小工程：两条弹幕，标题淡入、移动并变色，副标题 1 秒后出现 */
export function createDemoProject(): Project {
  const p = createProject('示例工程');
  const title = createLayer('text', [], 6000, {
    props: { content: 'BAS Studio', fontSize: 7, color: 0x00a1d6 },
  });
  title.name = 'title';
  title.props.position.keys = [
    { id: uid('K'), t: 0, v: [50, 60], ease: { kind: 'bezier', x1: 0.33, y1: 0, x2: 0.67, y2: 1 } },
    { id: uid('K'), t: 1200, v: [50, 45], ease: { kind: 'linear' } },
  ];
  title.props.alpha.keys = [
    { id: uid('K'), t: 0, v: 0, ease: { kind: 'linear' } },
    { id: uid('K'), t: 600, v: 1, ease: { kind: 'linear' } },
  ];
  title.props.color.keys = [
    { id: uid('K'), t: 1200, v: 0x00a1d6, ease: { kind: 'linear' } },
    { id: uid('K'), t: 3000, v: 0xfb7299, ease: { kind: 'linear' } },
  ];
  title.outPoint = 6000;
  const sub = createLayer('text', [], 5000, {
    props: { content: '拖动时间轴试试看', fontSize: 3, position: [50, 58] },
  });
  sub.name = 'subtitle';
  sub.outPoint = 5000;
  sub.props.alpha.keys = [
    { id: uid('K'), t: 0, v: 0, ease: { kind: 'linear' } },
    { id: uid('K'), t: 600, v: 1, ease: { kind: 'linear' } },
  ];
  p.danmakus = [createDanmaku('标题', 0, [title]), createDanmaku('副标题', 1000, [sub])];
  return p;
}

// ---------------------------------------------------------------------------
// 加载外部 JSON 时的校验与补全（含旧版单弹幕工程的迁移）
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeLayers(raw: any[], fallbackOut: number): Layer[] {
  const out: Layer[] = [];
  for (const l of raw) {
    if (!l || typeof l !== 'object' || !(l.type in PROPS)) continue;
    const props = defaultProps(l.type);
    for (const [k, st] of Object.entries(l.props ?? {}) as [string, PropState][]) {
      if (!props[k] || !st) continue;
      props[k] = {
        v: st.v ?? props[k].v,
        keys: Array.isArray(st.keys) ? [...st.keys].sort((a, b) => a.t - b.t) : null,
      };
    }
    out.push({
      id: typeof l.id === 'string' ? l.id : uid('L'),
      name: l.name,
      note: typeof l.note === 'string' ? l.note : '',
      type: l.type,
      parentId: l.parentId ?? null,
      inPoint: Number(l.inPoint) || 0,
      outPoint: Number(l.outPoint) || fallbackOut,
      enabled: l.enabled !== false,
      locked: !!l.locked,
      isNull: !!l.isNull,
      props,
      target: l.target,
    });
  }
  // 名称合法化、去重（同一条弹幕内）
  const fixed: Layer[] = [];
  for (const l of out) {
    if (nameError(l.name, fixed)) l.name = makeUniqueName(String(l.name ?? 'layer'), fixed);
    fixed.push(l);
  }
  const ids = new Set(out.map((l) => l.id));
  for (const l of out) if (l.parentId && !ids.has(l.parentId)) l.parentId = null;
  return out;
}

export function normalizeProject(raw: unknown): Project {
  if (!raw || typeof raw !== 'object') throw new Error('不是有效的工程文件');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = raw as any;
  if (r.format !== 'bas-studio-project') throw new Error('不是 BAS Studio 工程文件');
  const base = createProject(typeof r.name === 'string' ? r.name : '未命名工程');
  const p: Project = {
    ...base,
    comp: { ...base.comp, ...(r.comp ?? {}) },
    export: { ...base.export, ...(r.export ?? {}) },
    video: { fileName: typeof r.video?.fileName === 'string' ? r.video.fileName : null },
    danmakus: [],
  };
  if (Array.isArray(r.danmakus)) {
    for (const d of r.danmakus) {
      if (!d || typeof d !== 'object') continue;
      p.danmakus.push({
        id: typeof d.id === 'string' ? d.id : uid('D'),
        name: typeof d.name === 'string' && d.name ? d.name : nextDanmakuName(p.danmakus),
        start: Math.max(0, Math.round(Number(d.start) || 0)),
        enabled: d.enabled !== false,
        locked: !!d.locked,
        layers: normalizeLayers(Array.isArray(d.layers) ? d.layers : [], p.comp.duration),
      });
    }
  } else if (Array.isArray(r.layers) && r.layers.length) {
    // 旧版工程：整个工程是一条弹幕，出现时间存在 video.offset
    p.danmakus.push(createDanmaku('弹幕1', Number(r.video?.offset) || 0, normalizeLayers(r.layers, p.comp.duration)));
  }
  // 图层 id 在整个工程里唯一（复制粘贴/迁移时可能撞上）
  const seen = new Set<string>();
  for (const d of p.danmakus) {
    for (const l of d.layers) {
      if (seen.has(l.id)) {
        const old = l.id;
        l.id = uid('L');
        for (const c of d.layers) if (c.parentId === old && c !== l) c.parentId = l.id;
      }
      seen.add(l.id);
    }
  }
  // 时间轴至少要放得下所有弹幕
  const end = Math.max(0, ...p.danmakus.map((d) => d.start + danmakuLength(d)));
  if (end > p.comp.duration) p.comp.duration = Math.ceil(end / 1000) * 1000;
  return p;
}
