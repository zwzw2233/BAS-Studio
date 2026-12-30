import { useMemo, useState } from 'react';
import { formatTime } from '../model/time';
import type { Danmaku } from '../model/types';
import { exportEntries } from '../store/compiled';
import { reveal } from '../store/navigation';
import { setState, toast, useStudio } from '../store/store';
import { copyText, exportAllCode } from './CodePanel';
import { Icon } from './icons';
import { Check, Modal } from './widgets';

const close = () => setState({ dialog: null });
type Entry = ReturnType<typeof exportEntries>[number];
const TIME = 1;
const CODE = 2;
const BOTH = TIME | CODE;

// 只记本标签页中复制成功的操作，工程更改使相应记录失效。
const progress = new WeakMap<Danmaku, { code: string; done: number }>();
function copied(item: Entry) {
  const ref = progress.get(item.dm);
  return ref?.code === item.code ? ref.done : 0;
}

export function QueueDialog() {
  const project = useStudio((s) => s.project);
  const entries = useMemo(() => exportEntries(project), [project]);
  const [pendingOnly, setPendingOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [manual, setManual] = useState<string>();
  const [, redraw] = useState(0);
  const ready = entries.filter((e) => !e.problem);
  const done = ready.filter((e) => copied(e) === BOTH).length;
  const visible = entries.filter((e) => {
    if (pendingOnly && copied(e) === BOTH) return false;
    const q = search.toLowerCase().trim();
    return !q || e.dm.name.toLowerCase().includes(q) || String(e.dm.start).includes(q) || e.code.toLowerCase().includes(q);
  });

  async function copy(item: Entry, bit: number) {
    const value = bit === CODE ? item.code : String(item.dm.start);
    if (!await copyText(value)) {
      setManual(value);
      toast('未能自动复制，请从下方文本框手动复制', 'warn');
      return;
    }
    setManual(undefined);
    progress.set(item.dm, { code: item.code, done: copied(item) | bit });
    redraw((n) => n + 1);
    toast('已复制「' + item.dm.name + '」的' + (bit === CODE ? '代码' : '出现时间 ' + value + ' ms'), 'ok');
  }

  return (
    <Modal title="逐条复制清单" width={780} onClose={close} footer={
      <>
        <button className="btn" onClick={() => {
          entries.forEach((entry) => progress.delete(entry.dm));
          redraw((n) => n + 1);
        }}>清除勾选</button>
        <span className="spacer" />
        <button className="btn solid" disabled={!ready.length} onClick={exportAllCode}><Icon name="download" />全部导出 TXT</button>
        <button className="btn primary" onClick={close}>完成</button>
      </>
    }>
      <div className="queue-summary">
        <b role="status">已复制 {done} / {ready.length}</b>
        <span className="muted">按出现时间排序 · {project.danmakus.length - entries.length} 条隐藏</span>
        {entries.length > ready.length && <span className="warning-text">{entries.length - ready.length} 条需检查</span>}
      </div>
      <progress className="queue-progress" value={done} max={ready.length || 1} />
      <p className="muted">在视频页分别粘贴时间和代码。两项都复制后自动打勾，刷新后清空。本工具不会代发弹幕。</p>
      <div className="search-line">
        <input className="txt" aria-label="筛选清单" placeholder="按名字、毫秒或代码查找" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Check checked={pendingOnly} onChange={setPendingOnly} label="隐藏已复制" />
      </div>
      {manual !== undefined && <textarea readOnly autoFocus onFocus={(e) => e.target.select()} className="area mono" value={manual} />}
      <div className="queue-list">
        {visible.map((item) => {
          const { dm, problem, warning, bytes } = item;
          const copiedBits = copied(item);
          const label = dm.layers.length === 1 ? String(dm.layers[0].props.content?.v ?? '').trim() : '';
          return (
            <div className={'list-row queue-item' + (copiedBits === BOTH ? ' done' : '')} key={dm.id}>
              <div className="grow">
                <b>{dm.name}{label && <span className="muted"> · {label}</span>}</b>
                <small>{formatTime(dm.start)} · {(bytes / 1024).toFixed(2)} KB</small>
                {(problem || warning) && <div className={problem ? 'err-text' : 'warning-text'}>{problem || warning}</div>}
              </div>
              <div className="actions">
                <button className="btn small" onClick={() => reveal(dm, undefined, dm.start, 'code')}>{problem || warning ? '检查' : '定位'}</button>
                <button className={'btn solid copy-ms' + (copiedBits & TIME ? ' on' : '')} disabled={!!problem} onClick={() => copy(item, TIME)} title="复制毫秒数">
                  <Icon name={copiedBits & TIME ? 'check' : 'clock'} />{dm.start} ms
                </button>
                <button className={'btn solid copy-bas' + (copiedBits & CODE ? ' on' : '')} disabled={!!problem} onClick={() => copy(item, CODE)}>
                  <Icon name={copiedBits & CODE ? 'check' : 'copy'} />复制代码
                </button>
              </div>
            </div>
          );
        })}
        {!visible.length && <div className="insp-empty">{!entries.length ? '没有启用的弹幕' : pendingOnly && done === entries.length ? '所有时间和代码都已复制' : '没有匹配的弹幕'}</div>}
      </div>
    </Modal>
  );
}
