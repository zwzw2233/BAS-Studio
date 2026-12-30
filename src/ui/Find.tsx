import { useEffect, useMemo, useRef, useState } from 'react';
import { findMatches, replaceText } from '../model/search';
import { formatTime } from '../model/time';
import { reveal } from '../store/navigation';
import { apply, setState, toast, useStudio } from '../store/store';
import { Icon } from './icons';
import { Modal } from './widgets';

const close = () => setState({ dialog: null });

export function FindDialog() {
  const project = useStudio((s) => s.project);
  const [query, setQuery] = useState('');
  const [substitute, setSubstitute] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [chosen, setChosen] = useState(0);
  const [limit, setLimit] = useState(60);
  const matches = useMemo(() => findMatches(project, query), [project, query]);
  const options = replacing ? matches.filter((m) => !!m.field) : matches;
  const editable = options.filter((m) => !m.locked).length;
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    list.current?.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' });
  }, [chosen, query, replacing]);

  function replace() {
    if (!query || !editable) return;
    const msg = '将 ' + editable + ' 处正文中的「' + query + '」替换成「' + substitute + '」？锁定项会跳过。可一步撤销。';
    if (!confirm(msg)) return;
    let changed = 0;
    apply((p) => { changed = replaceText(p, query, substitute); });
    toast('已修改 ' + changed + ' 处正文', 'ok');
    close();
  }

  return (
    <Modal title="查找与定位" width={600} onClose={close}>
      <div className="search-line">
        <Icon name="find" size={18} />
        <input className="txt" autoFocus aria-label="查找内容" placeholder="弹幕名、图层名、备注或文字" value={query} onChange={(e) => {
          setQuery(e.target.value);
          setLimit(60);
          setChosen(0);
        }} onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const index = Math.max(0, Math.min(options.length - 1, chosen + (e.key === 'ArrowDown' ? 1 : -1)));
            setChosen(index);
            if (index >= limit) setLimit(limit + 60);
          } else if (e.key === 'Enter' && options[chosen]) {
            const m = options[chosen];
            reveal(m.dm, m.layer, m.at);
          }
        }} />
        <button className={'btn solid' + (replacing ? ' on' : '')} aria-pressed={replacing} onClick={() => {
          setChosen(0);
          setReplacing(!replacing);
        }}>替换文字</button>
      </div>
      {replacing && (
        <>
          <div className="search-line">
            <input className="txt" placeholder="替换成，留空将删除匹配文字" aria-label="替换成" value={substitute} onChange={(e) => setSubstitute(e.target.value)} />
            <button className="btn primary" disabled={!query || !editable} onClick={replace}>全部替换 ({editable})</button>
          </div>
          <small className="muted">仅替换文本和按钮正文，含关键帧。忽略大小写，跳过锁定项。</small>
        </>
      )}
      <p className="muted">{options.length} 个结果 · ↑ ↓ 选择，回车定位</p>
      <div className="search-results" ref={list}>
        {options.slice(0, limit).map((m, i) => (
          <button key={i} className={'list-row' + (chosen === i ? ' chosen' : '')} onClick={() => reveal(m.dm, m.layer, m.at)}>
            <Icon name={m.locked ? 'lock' : m.field ? 'text' : m.layer ? 'shape' : 'list'} size={16} />
            <span className="grow">
              <b>{m.text}</b>
              <small>{m.layer ? m.dm.name + ' / ' + m.layer.name : '弹幕'}{m.keyId ? ' · 关键帧' : ''}{!m.dm.enabled || m.layer?.enabled === false ? ' · 已隐藏' : ''}</small>
            </span>
            <span className="mono">{formatTime(m.at)}</span>
          </button>
        ))}
        {limit < options.length && <button className="btn" onClick={() => setLimit(limit + 60)}>显示更多</button>}
        {!options.length && <div className="insp-empty">{replacing && !query ? '先输入要替换的文字' : '没有匹配的结果'}</div>}
      </div>
    </Modal>
  );
}
