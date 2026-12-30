import { createProject, danmakuLength } from '../model/project';
import type { Danmaku } from '../model/types';
import { reveal } from './navigation';
import { apply, getState, replaceProject, setState, toast } from './store';

/** 解析全部通过后才写入，整批只占一步撤销。为新工程时继承当前参考视频与导出设置。 */
export function importDanmakus(items: Danmaku[], asNew: boolean, name?: string) {
  if (!items.length) return;
  const state = getState();
  const cur = state.project;
  const first = items[0];
  const end = items.reduce((last, dm) => Math.max(last, dm.start + danmakuLength(dm)), 0);
  const duration = end > cur.comp.duration ? Math.ceil(end / 1000) * 1000 : cur.comp.duration;
  if (asNew) {
    const project = createProject(name?.trim() || (items.length === 1 ? first.name : '批量导入'));
    project.comp = { ...cur.comp, duration };
    project.export = { ...cur.export };
    project.video = { ...cur.video };
    project.danmakus = items;
    replaceProject(project, true, { time: first.start, selDanmaku: first.id });
  } else {
    apply((d) => {
      d.danmakus = [...d.danmakus, ...items].sort((a, b) => a.start - b.start);
      d.comp.duration = duration;
    });
    const expanded = { ...state.expanded };
    for (const dm of items) expanded[dm.id] = dm.layers.length <= 8 && (items.length <= 20 || dm === first);
    setState({ expanded });
  }
  setState({ range: null });
  reveal(first);
  toast('已导入 ' + items.length + ' 条弹幕，Ctrl+Z 可撤销整批', 'ok');
}
