import type { Danmaku, Layer, Project } from './types';

export interface Match {
  dm: Danmaku;
  layer?: Layer;
  at: number;
  text: string;
  /** 可替换的正文。名字、备注只参与查找。 */
  field?: 'content' | 'text';
  keyId?: string;
  locked: boolean;
}

function literal(query: string) {
  return new RegExp(query.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'), 'iu');
}

export function findMatches(project: Project, query: string): Match[] {
  const r = literal(query);
  const matches: Match[] = [];
  for (const dm of project.danmakus) {
    if (r.test(dm.name)) matches.push({ dm, at: dm.start, text: dm.name, locked: dm.locked });
    for (const layer of dm.layers) {
      const base = { dm, layer, locked: dm.locked || layer.locked, at: dm.start + layer.inPoint };
      const field = layer.type === 'button' ? 'text' : 'content';
      const prop = layer.isNull ? null : layer.props[field];
      const before = matches.length;
      if (prop && query) {
        if (prop.keys?.length) {
          for (const key of prop.keys) {
            const text = String(key.v);
            if (r.test(text)) matches.push({ ...base, field, keyId: key.id, at: dm.start + key.t, text });
          }
        } else if (r.test(String(prop.v))) {
          matches.push({ ...base, field, text: String(prop.v) });
        }
      }
      if (matches.length === before && (r.test(layer.name) || r.test(layer.note))) {
        matches.push({ ...base, text: layer.note || layer.name });
      }
    }
  }
  return matches.sort((a, b) => a.at - b.at);
}

/** 只在已确认的正文中做字面替换，避免 $ 等字符被当作替换模式。 */
export function replaceText(project: Project, query: string, value: string): number {
  if (!query) return 0;
  const r = new RegExp(literal(query).source, 'giu');
  let count = 0;
  for (const dm of project.danmakus) {
    if (dm.locked) continue;
    for (const l of dm.layers) {
      if (l.isNull || l.locked) continue;
      const prop = l.type === 'button' ? l.props.text : l.props.content;
      if (!prop) continue;
      for (const item of prop.keys?.length ? prop.keys : [prop]) {
        const next = String(item.v).replace(r, () => value);
        if (next !== item.v) {
          item.v = next;
          count++;
        }
      }
    }
  }
  return count;
}
