import { danmakuLength } from '../model/project';
import type { Danmaku, Layer } from '../model/types';
import { pause, play } from './playback';
import { getState, setState, toast } from './store';

/** 查找、导入和清单共用。时间轴在选中层改变时同步滚动到相应的行。 */
export function reveal(dm: Danmaku, layer?: Layer, at = dm.start + (layer?.inPoint ?? 0), tab: 'props' | 'code' = 'props') {
  pause();
  const s = getState();
  const time = Math.min(s.project.comp.duration, Math.max(0, at));
  setState({
    time,
    viewStart: Math.max(0, time - 90000 / s.pxPerSec),
    selDanmaku: dm.id,
    selLayers: layer ? [layer.id] : [],
    selKeys: [],
    expanded: layer ? { ...s.expanded, [dm.id]: true } : s.expanded,
    rightTab: tab,
    range: s.range && time >= s.range.start && time < s.range.end ? s.range : null,
    mobilePanel: tab === 'code' ? 'side' : 'timeline',
    dialog: null,
  });
}

export function selectionRange() {
  const { project, selLayers, selDanmaku } = getState();
  const ids = new Set(selLayers);
  let start = Infinity;
  let end = 0;
  for (const dm of project.danmakus) {
    if (!ids.size && dm.id === selDanmaku) {
      start = dm.start;
      end = dm.start + danmakuLength(dm);
      break;
    }
    for (const l of dm.layers) {
      if (!ids.has(l.id)) continue;
      start = Math.min(start, dm.start + l.inPoint);
      end = Math.max(end, dm.start + l.outPoint);
    }
  }
  start = Math.max(0, start);
  end = Math.min(project.comp.duration, end);
  return end > start ? { start, end } : null;
}

export function previewSelection() {
  const range = selectionRange();
  if (!range) {
    toast('请先选择有内容的弹幕或图层', 'warn');
    return;
  }
  pause();
  setState({ range, time: range.start });
  play();
}

export function markRange(edge: 'start' | 'end') {
  const { project, time, range } = getState();
  const start = edge === 'start' ? time : (range?.start ?? 0);
  const end = edge === 'end' ? time : (range?.end ?? project.comp.duration);
  if (start >= end) {
    toast('起点要早于终点。可先清除原区间再标记。', 'warn');
    return;
  }
  pause();
  setState({ range: { start, end } });
}

export function clearRange() {
  setState({ range: null });
}
