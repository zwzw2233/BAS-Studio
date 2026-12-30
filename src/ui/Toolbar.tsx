import { useRef } from 'react';
import { createDemoProject, createProject, normalizeProject } from '../model/project';
import { addDanmaku, addLayer, updateProject } from '../store/actions';
import { DEMO_TIME, getState, redo, replaceProject, setState, toast, undo, useStudio } from '../store/store';
import { copyCode, downloadText, exportCode, safeFileName } from './CodePanel';
import { SaveIndicator } from './Drafts';
import { editText } from './editText';
import { Icon } from './icons';
import { importSvgFile } from './Inspector';
import { MenuButton, newGesture } from './widgets';

export function saveProjectFile() {
  const p = getState().project;
  downloadText(`${safeFileName(p.name)}.basproj.json`, JSON.stringify(p, null, 1), 'application/json');
  toast('工程文件已下载', 'ok');
}

export async function openProjectFile(f: File) {
  try {
    const p = normalizeProject(JSON.parse(await f.text()));
    replaceProject(p, true);
    toast(`已打开 ${f.name}（可撤销）`, 'ok');
  } catch (e) {
    toast('打开失败：' + String((e as Error).message), 'error');
  }
}

let openInput: HTMLInputElement | null = null;
export function pickProjectFile() {
  openInput?.click();
}

export function Toolbar({ onResetLayout }: { onResetLayout: () => void }) {
  const name = useStudio((s) => s.project.name);
  const canUndo = useStudio((s) => s.past.length > 0);
  const canRedo = useStudio((s) => s.future.length > 0);
  const openRef = useRef<HTMLInputElement>(null);
  const svgRef = useRef<HTMLInputElement>(null);
  const nameKey = useRef(newGesture('name'));

  const tools = [
    { icon: 'nullObj', label: '空对象', title: '新建空对象，作为父级统一控制一组图层', onClick: () => addLayer('text', { isNull: true }) },
    { icon: 'shape', label: '图形', title: '新建图形（SVG 路径）', onClick: () => addLayer('path') },
    { icon: 'button', label: '按钮', title: '新建互动按钮', onClick: () => addLayer('button') },
    { icon: 'upload', label: 'SVG', title: '导入 SVG 为独立弹幕', onClick: () => svgRef.current?.click() },
  ];

  return (
    <div className="topbar">
      <div className="project-tools">
        <div className="brand" title="BAS Studio">
          <img src="./favicon.svg" alt="" width="28" height="28" draggable={false} />
          <span>BAS Studio</span>
        </div>
        <MenuButton
          label="文件"
          items={() => [
            {
              label: '新建工程',
              onClick: () => {
                if (confirm('新建工程会替换当前内容（可以用撤销找回）。继续吗？')) replaceProject(createProject(), true);
              },
            },
            { label: '打开示例工程', onClick: () => replaceProject(createDemoProject(), true, { time: DEMO_TIME }) },
            { label: '打开工程文件…', kbd: 'Ctrl+O', onClick: () => openRef.current?.click() },
            { label: '保存工程文件', kbd: 'Ctrl+S', onClick: saveProjectFile },
            { sep: true },
            { label: '本地草稿与备份…', onClick: () => setState({ dialog: 'drafts' }) },
            { label: '合成设置…', onClick: () => setState({ dialog: 'comp' }) },
            { label: '导入 BAS 或字幕…', onClick: () => setState({ dialog: 'import' }) },
            { label: '导入 SVG 为新弹幕…', onClick: () => svgRef.current?.click() },
            { sep: true },
            { label: '复制 BAS 代码', kbd: 'Ctrl+Shift+C', onClick: copyCode },
            { label: '导出 BAS 代码（.txt）', onClick: exportCode },
            { label: '逐条复制清单…', onClick: () => setState({ dialog: 'queue' }) },
            { sep: true },
            { label: '重置面板布局', onClick: onResetLayout },
            { label: '使用说明与快捷键', kbd: '?', onClick: () => setState({ dialog: 'help' }) },
          ]}
        />
        <input
          className="proj-name"
          value={name}
          title="点击修改工程名"
          aria-label="工程名"
          placeholder="未命名工程"
          onFocus={() => (nameKey.current = newGesture('name'))}
          onChange={(e) => updateProject((d) => void (d.name = e.target.value), nameKey.current)}
          onKeyDown={(e) => { if (!e.nativeEvent.isComposing && (e.key === 'Enter' || e.key === 'Escape')) e.currentTarget.blur(); }}
        />
        <SaveIndicator />
        <button className="btn icon" title="下载工程文件（Ctrl+S）" onClick={saveProjectFile}><Icon name="save" /></button>
        <span className="sep" />
        <button className="btn icon" title="撤销（Ctrl+Z）" disabled={!canUndo} onClick={undo}><Icon name="undo" /></button>
        <button className="btn icon" title="重做（Ctrl+Shift+Z）" disabled={!canRedo} onClick={redo}><Icon name="redo" /></button>
      </div>
      <div className="create-tools">
        <button className="btn new-dm" title="在时间指针处新建一条弹幕" onClick={() => addDanmaku()}>
          <Icon name="plus" /><span>新建弹幕</span>
        </button>
        <button className="btn" title="在当前弹幕里新建文本图层（T）" onClick={() => editText()}>
          <Icon name="text" />文本
        </button>
        <div className="add-more">
          <MenuButton label="添加" items={() => [{ label: '新建弹幕', onClick: () => addDanmaku() }, ...tools]} />
        </div>
        <div className="add-all">
          {tools.map(({ icon, label, title, onClick }) => (
            <button key={icon} className="btn" title={title} onClick={onClick}><Icon name={icon} />{label}</button>
          ))}
        </div>
      </div>
      <div className="export-tools">
        <button className="btn" onClick={() => setState({ dialog: 'import' })} title="导入 BAS 代码、LRC 或 SRT 字幕">
          <Icon name="upload" />导入
        </button>
        <button className="btn" onClick={() => setState({ dialog: 'queue' })} title="按出现时间逐条复制代码和毫秒数">
          <Icon name="list" />清单
        </button>
        <button className="btn primary" onClick={copyCode} title="复制当前弹幕的 BAS 代码（Ctrl+Shift+C）">
          <Icon name="copy" />复制代码
        </button>
        <button className="btn icon help" title="使用说明与快捷键（?）" onClick={() => setState({ dialog: 'help' })}>
          <Icon name="help" />
        </button>
      </div>
      <input
        ref={(el) => {
          openRef.current = el;
          openInput = el;
        }}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) openProjectFile(f);
        }}
      />
      <input
        ref={svgRef}
        type="file"
        accept=".svg,image/svg+xml"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) importSvgFile(f);
        }}
      />
    </div>
  );
}
