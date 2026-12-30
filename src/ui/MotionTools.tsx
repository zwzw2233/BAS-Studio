import { useState } from 'react';
import { makeMotion, motions, type Motion, type Phase } from '../model/motion';
import { allLayers } from '../model/project';
import { setTime, topmostSelected } from '../store/actions';
import { previewSelection } from '../store/navigation';
import { pause } from '../store/playback';
import { apply, getState, setState, toast } from '../store/store';
import { Icon } from './icons';
import { centerSelection } from './Viewer';

function addMotion(kind: Motion, phase: Phase, duration: number) {
  if (!Number.isFinite(duration) || duration < 1) {
    toast('请输入正数毫秒', 'warn');
    return;
  }
  pause();
  const s = getState();
  const selected = new Set(topmostSelected(s.selLayers, allLayers(s.project)));
  let changed = 0;
  let shorten = false;
  let targetTime: number | null = null;
  apply((p) => {
    for (const dm of p.danmakus) {
      if (dm.locked) continue;
      for (const layer of dm.layers) {
        if (!selected.has(layer.id)) continue;
        const result = makeMotion(layer, kind, phase, duration);
        if (!result) continue;
        layer.props[result.prop].keys = result.keys;
        if (result.length < duration) shorten = true;
        if (phase !== 'out' && targetTime === null && s.time === dm.start + layer.inPoint) {
          targetTime = dm.start + layer.inPoint + Math.min(result.length, layer.outPoint - layer.inPoint - 1);
        }
        changed++;
      }
    }
  });
  if (!changed) {
    toast('没有可用的动画区间。请检查已有关键帧、锁定状态和图层类型。', 'warn');
    return;
  }
  if (targetTime !== null) setTime(targetTime);
  setState({ selKeys: [] });
  const skipped = selected.size - changed;
  toast('已为 ' + changed + ' 层添加' + motions[kind].label + '关键帧' +
    (shorten ? '，短图层已自动缩短时长' : '') +
    (skipped ? '，跳过 ' + skipped + ' 层' : '') + '。可一步撤销', skipped ? 'warn' : 'ok');
}

export function MotionTools() {
  const [phase, setPhase] = useState<Phase>('in');
  const [duration, setDuration] = useState('400');

  return (
    <div className="motion-tools">
      <div className="actions">
        <select className="sel" aria-label="动效阶段" value={phase} onChange={(e) => setPhase(e.target.value as Phase)}>
          <option value="in">入场</option>
          <option value="out">退场</option>
          <option value="both">入场和退场</option>
        </select>
        <input type="number" className="txt" aria-label="每段时长" value={duration} onChange={(e) => setDuration(e.target.value)} min={1} step={50} />
        <span className="muted">ms</span>
        <button className="btn small solid" title="只播放选中内容的起止区间（Shift+空格）" onClick={previewSelection}><Icon name="play" />预览选段</button>
      </div>
      <div className="actions">
        {(Object.keys(motions) as Motion[]).map((kind) => (
          <button key={kind} className="btn solid" title={kind === 'pop' ? '缩放动画仅用于文本和空对象' : '添加可编辑的关键帧'} onClick={() => addMotion(kind, phase, Number(duration))}>
            {motions[kind].label}
          </button>
        ))}
      </div>
      <div className="row-hint">每段从入点开始或在出点结束。已有动画占用的区间会跳过，弹性缩放仅支持文本与空对象。</div>
    </div>
  );
}

export function CenterTools() {
  return (
    <div className="actions center-tools">
      <span className="muted">画面居中</span>
      <button className="btn small" title="水平居中" onClick={() => centerSelection('x')}><Icon name="centerX" />水平</button>
      <button className="btn small" title="垂直居中" onClick={() => centerSelection('y')}><Icon name="centerY" />垂直</button>
      <button className="btn small" title="水平和垂直居中" onClick={() => centerSelection('both')}><Icon name="center" />全部</button>
    </div>
  );
}
