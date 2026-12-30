import { useMemo, useState } from 'react';
import { collectionText } from '../bas/batch';
import { formatTime } from '../model/time';
import type { Danmaku } from '../model/types';
import { selectDanmaku, updateProject } from '../store/actions';
import { exportEntries, exportEntry, useCurrentDanmaku } from '../store/compiled';
import { reveal } from '../store/navigation';
import { getState, setState, toast, useStudio } from '../store/store';
import { Icon } from './icons';
import { Check, NumberField } from './widgets';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 简单的 BAS 语法高亮 */
export function highlight(code: string): string {
  const re =
    /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*")|\b(def|set|then|let)\b|\b(text|path|button)\b|(0x[0-9a-fA-F]+|-?\d*\.?\d+(?:ms|s|%)?)|([A-Za-z_][A-Za-z0-9_]*)(?=\s*=)/g;
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    out += esc(code.slice(last, m.index));
    const cls = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'k' : m[4] ? 'k' : m[5] ? 'n' : 'p';
    out += `<span class="${cls}">${esc(m[0])}</span>`;
    last = re.lastIndex;
  }
  return out + esc(code.slice(last));
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export function downloadText(name: string, text: string, type = 'text/plain') {
  const blob = new Blob([text], { type: type + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export const safeFileName = (s: string) => s.replace(/[\\/:*?"<>|\r\n]+/g, '_').trim() || 'bas';

/** 要复制的那条弹幕：指定 id，否则是当前弹幕（选中的那条或选中图层所在的那条） */
function pickDanmaku(id?: string): Danmaku | null {
  const s = getState();
  const p = s.project;
  if (id) return p.danmakus.find((d) => d.id === id) ?? null;
  const byLayer = s.selLayers.length ? p.danmakus.find((d) => d.layers.some((l) => l.id === s.selLayers[0])) : undefined;
  return byLayer ?? p.danmakus.find((d) => d.id === s.selDanmaku) ?? p.danmakus[0] ?? null;
}

/** 复制一条弹幕的代码（发送时出现时间填它的 start） */
export async function copyDanmakuCode(id?: string) {
  const dm = pickDanmaku(id);
  if (!dm) {
    toast('还没有弹幕', 'warn');
    return;
  }
  const { code, problem } = exportEntry(getState().project, dm);
  if (problem) {
    toast(dm.name + ' · ' + problem, 'warn');
    return;
  }
  if (await copyText(code)) toast(`已复制“${dm.name}”的代码，发送时出现时间填 ${dm.start}`, 'ok');
  else toast('复制失败，请在代码面板里手动全选复制', 'error');
}

export const copyCode = () => copyDanmakuCode();

export function exportCode() {
  const dm = pickDanmaku();
  if (!dm) return toast('还没有弹幕', 'warn');
  const s = getState();
  const { code, problem } = exportEntry(s.project, dm);
  if (problem) return toast(problem, 'warn');
  downloadText(`${safeFileName(s.project.name)}-${safeFileName(dm.name)}-${dm.start}ms.bas.txt`, code);
}

/** 全部弹幕导出成一个文本文件，每条前面写明名字和出现时间 */
export function exportAllCode() {
  const p = getState().project;
  const entries = exportEntries(p);
  const parts = entries.filter((e) => !e.empty);
  const invalid = parts.find((e) => e.problem);
  if (invalid) {
    setState({ dialog: 'queue' });
    return toast(invalid.dm.name + ' 有错误，请先在清单中检查', 'warn');
  }
  if (!parts.length) {
    toast('没有可以导出的弹幕', 'warn');
    return;
  }
  downloadText(`${safeFileName(p.name)}-全部弹幕.bas.txt`, collectionText(parts));
  const skipped = p.danmakus.length - parts.length;
  toast('已导出 ' + parts.length + ' 条弹幕' + (skipped ? '，跳过 ' + skipped + ' 条空白或隐藏弹幕' : ''), 'ok');
}

export function CodePanel() {
  const [wrap, setWrap] = useState(true);
  const { dm, compiled } = useCurrentDanmaku();
  const danmakus = useStudio((s) => s.project.danmakus);
  const exp = useStudio((s) => s.project.export);
  const limit = exp.sizeLimitKB * 1024;
  const code = compiled?.result.code ?? '';
  const html = useMemo(() => (code.length < 200_000 ? highlight(code) : esc(code)), [code]);
  const setExp = (fn: (e: typeof exp) => void, merge?: string) => updateProject((d) => fn(d.export), merge);

  if (!dm || !compiled) {
    return <div className="insp-empty">还没有弹幕。点「文本」创建内容或点「导入」。</div>;
  }
  const { result, parsed } = compiled;
  const diags = result.diagnostics;

  return (
    <div>
      <div className="code-tools">
        <select
          className="sel"
          style={{ width: 'auto', maxWidth: 200 }}
          value={dm.id}
          title="选择要看/复制的弹幕"
          onChange={(e) => {
            e.currentTarget.blur();
            selectDanmaku(e.target.value);
          }}
        >
          {danmakus.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} · {d.start}ms
            </option>
          ))}
        </select>
        <button className="btn primary" onClick={() => copyDanmakuCode(dm.id)}>
          <Icon name="copy" />
          复制代码
        </button>
        <button className="btn solid" onClick={exportCode} title="下载这条弹幕的代码">
          <Icon name="download" />
          下载
        </button>
        <button className="btn solid" onClick={() => setState({ dialog: 'queue' })}>
          <Icon name="list" />复制清单
        </button>
        <button className="btn solid" onClick={exportAllCode} title="全部弹幕导出成一个 txt，每条前面写明出现时间">
          全部导出
        </button>
      </div>
      <div className="code-tools" style={{ paddingTop: 0 }}>
        <span className="muted" title={`= ${formatTime(dm.start)}`}>
          出现时间 <b style={{ color: 'var(--fg0)', fontFamily: 'var(--mono)' }}>{dm.start}</b> ms
        </span>
        <button
          className="btn small"
          title="复制出现时间（毫秒），填到 B 站 BAS 发送页面的「弹幕出现时间」"
          onClick={async () => {
            if (await copyText(String(dm.start))) toast(`已复制出现时间 ${dm.start}`, 'ok');
            else toast('复制失败，请手动复制毫秒数', 'warn');
          }}
        >
          <Icon name="copy" />
        </button>
      </div>
      <div className="stats">
        <div className={'stat' + (result.stats.bytes > limit ? ' bad' : '')} title={`${result.stats.bytes} 字节`}>
          <b>{(result.stats.bytes / 1024).toFixed(1)}K</b>
          <span>大小 / {exp.sizeLimitKB}K</span>
        </div>
        <div className="stat">
          <b>{result.stats.defs}</b>
          <span>对象 def</span>
        </div>
        <div className="stat" title={`${result.stats.chains} 条 set 链`}>
          <b>{result.stats.segments}</b>
          <span>动画段</span>
        </div>
        <div className="stat" title="无法用单个缓动精确表达、被烘焙成线性小段的数量">
          <b>{result.stats.baked}</b>
          <span>烘焙段</span>
        </div>
      </div>
      <div className="opt-grid">
        <Check checked={exp.pretty} onChange={(v) => setExp((e) => void (e.pretty = v))} label="易读格式（关掉更紧凑）" />
        <Check checked={exp.comments} onChange={(v) => setExp((e) => void (e.comments = v))} label="写入图层注释" />
        <Check checked={exp.omitDefaults} onChange={(v) => setExp((e) => void (e.omitDefaults = v))} label="省略默认值" />
        <span className="row-value">
          <span className="muted" style={{ whiteSpace: 'nowrap' }}>
            烘焙步长
          </span>
          <NumberField value={exp.bakeStep} step={1} min={10} max={500} digits={0} unit="ms" onChange={(v, m) => setExp((e) => void (e.bakeStep = Math.round(v)), m)} />
        </span>
        <span className="row-value" style={{ gridColumn: '1 / -1' }}>
          <span className="muted" style={{ whiteSpace: 'nowrap' }}>
            单条大小提醒
          </span>
          <NumberField value={exp.sizeLimitKB} step={1} min={1} max={4096} digits={0} unit="KB" onChange={(v, m) => setExp((e) => void (e.sizeLimitKB = Math.round(v)), m)} />
        </span>
      </div>
      {(diags.length > 0 || !parsed.ok) && (
        <div className="diags">
          {!parsed.ok && <div className="diag error">BAS 引擎解析失败：{parsed.error.message}</div>}
          {diags.map((d, i) => (
            <div
              key={i}
              className={'diag ' + d.level + (d.layerId ? ' clickable' : '')}
              onClick={() => d.layerId && reveal(dm, dm.layers.find((l) => l.id === d.layerId))}
              title={d.layerId ? '点击选中该图层' : undefined}
            >
              {d.message}
            </div>
          ))}
        </div>
      )}
      <div className="code-view-head">
        <span className="muted">BAS 代码</span><span className="spacer" />
        <Check label="自动换行" checked={wrap} onChange={setWrap} />
      </div>
      <pre className={'code-view' + (wrap ? ' wrap' : '')} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
