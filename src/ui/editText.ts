import { flushSync } from 'react-dom';
import { locateLayer } from '../model/project';
import { addLayer, selectLayer } from '../store/actions';
import { pause } from '../store/playback';
import { getState, setState, toast } from '../store/store';

/** 直接进入属性里的文字输入框，保持同步以便触屏键盘能在点击时弹出。 */
export function editText(id?: string) {
  const found = id ? locateLayer(getState().project, id) : null;
  if (found && (found.dm.locked || found.layer.locked)) {
    toast('请先解锁再编辑文字', 'warn');
    return;
  }
  if (found?.layer.isNull || found?.layer.type === 'path') return;
  let layerId = id;
  flushSync(() => {
    pause();
    if (!layerId) layerId = addLayer('text');
    else selectLayer(layerId);
    if (layerId) setState({ rightTab: 'props', mobilePanel: 'side' });
  });
  if (!layerId) return;
  const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>('.main-content textarea, .main-content input.txt');
  input?.focus({ preventScroll: true });
  input?.select();
  input?.scrollIntoView({ block: 'nearest' });
}
