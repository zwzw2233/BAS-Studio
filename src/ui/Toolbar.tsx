import { useRef } from 'react';
import { createDemoProject, createProject, normalizeProject } from '../model/project';
import { addDanmaku, addLayer, updateProject } from '../store/actions';
import { getState, redo, replaceProject, setState, toast, undo, useStudio } from '../store/store';
import { copyCode, downloadText, exportCode, safeFileName } from './CodePanel';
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

export function Toolbar() {
  const name = useStudio((s) => s.project.name);
  const canUndo = useStudio((s) => s.past.length > 0);
  const canRedo = useStudio((s) => s.future.length > 0);
  const openRef = useRef<HTMLInputElement>(null);
  const svgRef = useRef<HTMLInputElement>(null);
  const nameKey = useRef(newGesture('name'));

  return (
    <div className="topbar">
      <div className="brand">
        <span className="brand-mark">B</span>
        BAS Studio
      </div>
      <input
        className="proj-name"
        value={name}
        title="工程名"
        onFocus={() => (nameKey.current = newGesture('name'))}
        onChange={(e) => updateProject((d) => void (d.name = e.target.value), nameKey.current)}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <MenuButton
        label="文件"
        items={() => [
          {
            label: '新建工程',
            onClick: () => {
              if (confirm('新建工程会替换当前内容（可以用撤销找回）。继续吗？')) replaceProject(createProject(), true);
            },
          },
          { label: '打开示例工程', onClick: () => replaceProject(createDemoProject(), true) },
          { label: '打开工程文件…', kbd: 'Ctrl+O', onClick: () => openRef.current?.click() },
          { label: '保存工程文件', kbd: 'Ctrl+S', onClick: saveProjectFile },
          { sep: true },
          { label: '导入 BAS 代码…', onClick: () => setState({ dialog: 'import' }) },
          { label: '导入 SVG 为图形图层…', onClick: () => svgRef.current?.click() },
          { sep: true },
          { label: '复制 BAS 代码', kbd: 'Ctrl+Shift+C', onClick: copyCode },
          { label: '导出 BAS 代码（.txt）', onClick: exportCode },
        ]}
      />
      <button className="btn" onClick={() => setState({ dialog: 'comp' })} title="比例、时长、帧率、背景">
        <Icon name="settings" />
        合成设置
      </button>
      <span className="sep" />
      <button className="btn" title="在时间指针处新建一条弹幕（B 站里发送的一条 BAS）" onClick={() => addDanmaku()}>
        <Icon name="plus" />
        新建弹幕
      </button>
      <button className="btn" title="在当前弹幕里新建文本图层" onClick={() => addLayer('text')}>
        <Icon name="text" />
        文本
      </button>
      <button className="btn" title="新建空对象：内容为空格的文本，用作父级统一移动/缩放/旋转" onClick={() => addLayer('text', { isNull: true })}>
        <Icon name="nullObj" />
        空对象
      </button>
      <button className="btn" title="新建图形（SVG path）图层" onClick={() => addLayer('path')}>
        <Icon name="shape" />
        图形
      </button>
      <button className="btn" title="新建互动按钮" onClick={() => addLayer('button')}>
        <Icon name="button" />
        按钮
      </button>
      <button className="btn" title="从 SVG 文件导入：在时间指针处成为单独的一条弹幕" onClick={() => svgRef.current?.click()}>
        <Icon name="upload" />
        SVG
      </button>
      <span className="sep" />
      <button className="btn icon" title="撤销（Ctrl+Z）" disabled={!canUndo} onClick={undo}>
        <Icon name="undo" />
      </button>
      <button className="btn icon" title="重做（Ctrl+Shift+Z）" disabled={!canRedo} onClick={redo}>
        <Icon name="redo" />
      </button>
      <span className="spacer" />
      <button className="btn" onClick={() => setState({ dialog: 'import' })} title="把已有的 BAS 代码转成图层">
        <Icon name="code" />
        导入代码
      </button>
      <button className="btn primary" onClick={copyCode} title="复制当前这条弹幕的 BAS 代码（Ctrl+Shift+C）">
        <Icon name="copy" />
        复制代码
      </button>
      <button className="btn icon" title="使用说明与快捷键" onClick={() => setState({ dialog: 'help' })}>
        <Icon name="help" />
      </button>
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
