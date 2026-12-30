import { useEffect, useState } from 'react';
import { normalizeProject } from '../model/project';
import { formatTime } from '../model/time';
import { AUTOSAVE_KEY, listSnapshots, readPref, type SaveStatus, type Snapshot } from '../store/drafts';
import { flushAutosave, getState, replaceProject, setState, toast, useStudio } from '../store/store';
import { downloadText, safeFileName } from './CodePanel';
import { Icon } from './icons';
import { Modal } from './widgets';

const labels: Record<SaveStatus, string> = {
  demo: '示例', saved: '已暂存', pending: '保存中', blocked: '未保存', conflict: '草稿冲突', corrupt: '草稿异常',
};

export function SaveIndicator() {
  const status = useStudio((s) => s.saveStatus);
  return (
    <button className={'save-indicator ' + status} title="本地草稿与历史备份" onClick={() => setState({ dialog: 'drafts' })}>
      <span aria-hidden="true" />
      <span aria-live="polite">{labels[status]}</span>
    </button>
  );
}

const close = () => setState({ dialog: null });
const help: Record<SaveStatus, string> = {
  demo: '编辑后，工程会自动暂存在当前浏览器。',
  saved: '当前工程已暂存在这个浏览器中。',
  pending: '正在将更改写入浏览器。',
  blocked: '浏览器存储空间不足或禁止写入。请立即下载工程文件，避免丢失编辑。',
  corrupt: '无法读取上次的草稿。已保留原始数据并暂停自动保存，请先下载原始文件。',
  conflict: '其他标签页更改了草稿。本页暂停写入，建议先分别下载两个版本。',
};

export function DraftDialog({ onSave }: { onSave: () => void }) {
  const status = useStudio((s) => s.saveStatus);
  const [snapshots, setSnapshots] = useState<Snapshot[]>();
  const [failed, setFailed] = useState(false);
  const [other] = useState(() => readPref(AUTOSAVE_KEY));
  const protectedDraft = status === 'corrupt' || status === 'conflict';

  useEffect(() => {
    listSnapshots().then(setSnapshots, () => setFailed(true));
  }, []);

  function resume() {
    if (!confirm('要用当前工程覆盖浏览器中的草稿吗？请先下载需要保留的版本。')) return;
    flushAutosave(other);
    if (getState().saveStatus === 'saved') close();
    else toast('未能写入，草稿可能又有变动。请下载工程文件。', 'error');
  }

  return (
    <Modal title="本地草稿与备份" onClose={close} width={560}>
      <p className={protectedDraft || status === 'blocked' ? 'warning-text' : ''}>{help[status]}</p>
      <p className="muted">清除网站数据会删除本地草稿和备份。请用 Ctrl+S 下载工程文件长期保存。参考音视频需要重新载入。</p>
      <div className="actions">
        <button className="btn primary" onClick={onSave}><Icon name="download" />下载当前工程</button>
        {protectedDraft && other !== null && (
          <button className="btn solid" onClick={() => downloadText('本地原始草稿.basproj.json', other, 'application/json')}>下载原始草稿</button>
        )}
        {protectedDraft && <button className="btn danger" onClick={resume}>覆盖草稿并恢复自动保存</button>}
        {status === 'blocked' && <button className="btn solid" onClick={() => flushAutosave()}>重试保存</button>}
      </div>
      <h3>切换工程前的备份</h3>
      <p className="muted">在新建、打开或导入为新工程之前自动备份，最多保留 5 份。恢复后可撤销。</p>
      {failed ? <p className="warning-text">浏览器无法访问历史备份。</p> : !snapshots?.length && <p className="muted">{snapshots ? '还没有备份' : '正在读取…'}</p>}
      {snapshots?.map(({ at, project }, i) => (
        <div className="list-row" key={i}>
          <div className="grow">
            <b>{project.name || '未命名工程'}</b>
            <small>{new Date(at).toLocaleString()} · {project.danmakus.length} 条弹幕 · {formatTime(project.comp.duration)}</small>
            <small>{String(project.danmakus[0]?.layers[0]?.props.content?.v ?? project.danmakus[0]?.name ?? '').slice(0, 70)}</small>
          </div>
          <button className="btn" onClick={() => downloadText(safeFileName(project.name) + '-备份.basproj.json', JSON.stringify(project), 'application/json')}>下载</button>
          <button className="btn solid" onClick={() => {
            try {
              replaceProject(normalizeProject(project), true);
              toast('已恢复备份，Ctrl+Z 可撤销', 'ok');
              close();
            } catch {
              toast('备份格式有误，请先下载备份文件。', 'error');
            }
          }}>恢复</button>
        </div>
      ))}
    </Modal>
  );
}
