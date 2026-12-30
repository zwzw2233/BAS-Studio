import { useEffect, useRef, useState } from 'react';
import { defaultStyle, detectSource, parseBatch, parseSingle, readSource, singleHeader, type Batch, type SourceKind } from '../bas/batch';
import { createDanmaku, danmakuLength, nextDanmakuName } from '../model/project';
import { formatTime, parseMsInput } from '../model/time';
import { importDanmakus } from '../store/import';
import { getState, setState, useStudio } from '../store/store';
import { Icon } from './icons';
import { Modal } from './widgets';

const close = () => setState({ dialog: null });
const labels = { bas: '单条 BAS', collection: '多条 BAS', lrc: 'LRC 歌词', srt: 'SRT 字幕' };
const samples = {
  bas: 'def text a { content = "你好" fontSize = 5% x = 50% y = 50% }\nset a { alpha = 0 } 2s',
  collection: '粘贴从 BAS Studio「全部导出」得到的文本，保留每条的分隔注释。',
  lrc: '[00:01.50]第一行\n[00:04.00]第二行',
  srt: '1\n00:00:01,500 --> 00:00:04,000\n第一行',
};

function stem(file: string) {
  return file.replace(/\.(bas\.txt|txt|bas|srt|lrc)$/i, '');
}

export function ImportDialog({ initial, initialName }: { initial?: string; initialName?: string }) {
  const comp = useStudio((s) => s.project.comp);
  const cti = useStudio((s) => s.time);
  const [source, setSource] = useState(initial ?? '');
  const [fileName, setFileName] = useState(initialName ?? '');
  const [name, setName] = useState(() => singleHeader(initial ?? '')?.name ?? stem(initialName ?? ''));
  const [format, setFormat] = useState<SourceKind | 'auto'>('auto');
  const [appearText, setAppearText] = useState(() => String(singleHeader(initial ?? '')?.start ?? Math.round(getState().time)));
  const [delay, setDelay] = useState('0');
  const [style, setStyle] = useState(defaultStyle);
  const [result, setResult] = useState<Batch>();
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const kind = format === 'auto' ? detectSource(source) : format;
  const multiple = kind !== 'bas';
  const subtitles = kind === 'lrc' || kind === 'srt';
  const appear = parseMsInput(appearText);

  function clearResult() {
    setError('');
    setResult(undefined);
  }

  async function read(file: File) {
    try {
      const value = await readSource(file);
      const header = singleHeader(value);
      setSource(value);
      setName(header?.name ?? stem(file.name));
      setAppearText(String(header?.start ?? cti));
      setFileName(file.name);
      setFormat('auto');
      clearResult();
    } catch {
      setError('读取文件失败，请试试直接粘贴文本。');
    }
  }

  function analyze() {
    try {
      let batch: Batch;
      if (kind === 'bas') {
        if (appear === null || !Number.isSafeInteger(appear)) throw new Error('请检查出现时间，输入毫秒数或分:秒.毫秒。');
        const out = parseSingle(source.trim(), comp);
        const nm = name.trim() || nextDanmakuName(getState().project.danmakus);
        batch = { items: [createDanmaku(nm, appear, out.layers)], warnings: out.warnings };
      } else {
        if (!/^[+-]?\d+$/.test(delay.trim())) throw new Error('整体平移量应为整数毫秒，例如 -200 或 500。');
        batch = parseBatch(kind, source, comp, Number(delay), style);
      }
      setResult(batch);
      setError('');
      return batch;
    } catch (e) {
      setError((e as Error).message);
      setResult(undefined);
      return null;
    }
  }

  // 批量导入先给出条数、时间与文字预览，单条长代码仍由用户主动触发解析。
  useEffect(() => {
    if (!multiple || !source.trim()) return;
    const timer = window.setTimeout(analyze, 180);
    return () => window.clearTimeout(timer);
  }, [source, kind, delay, style, comp]);

  function submit(asNew: boolean) {
    const batch = result ?? analyze();
    if (!batch) return;
    if (asNew && !name.trim() && !multiple) batch.items[0].name = '弹幕1';
    importDanmakus(batch.items, asNew, stem(fileName));
  }

  return (
    <Modal
      title="导入代码或字幕"
      onClose={close}
      width={800}
      dismissOutside={!source.trim()}
      footer={
        <>
          <span className="muted import-count">{result ? '已识别 ' + result.items.length + ' 条弹幕' : '只在本机解析'}</span>
          <button className="btn solid" onClick={analyze}>检查</button>
          <button className="btn solid" onClick={() => submit(true)}>导入为新工程</button>
          <button className="btn primary" onClick={() => submit(false)}>{multiple ? '批量加入' : '作为一条弹幕加入'}</button>
        </>
      }
    >
      <div className="actions import-file">
        <button className="btn solid" onClick={() => fileRef.current?.click()}>
          <Icon name="folder" />从文件读取
        </button>
        <select className="sel" aria-label="导入格式" value={format} onChange={(e) => {
          setFormat(e.target.value as SourceKind | 'auto');
          clearResult();
        }}>
          <option value="auto">自动识别{source.trim() ? ' · ' + labels[kind] : ''}</option>
          {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <span className="muted">{fileName || '粘贴或拖入 BAS、TXT、LRC、SRT 文件'}</span>
        <input ref={fileRef} type="file" accept=".txt,.bas,.lrc,.srt,text/plain" hidden onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void read(f);
        }} />
      </div>
      {multiple ? (
        <>
          <div className="actions import-options">
            <label>整体平移 <input className="txt" aria-label="整体平移" value={delay} onChange={(e) => {
              setDelay(e.target.value);
              clearResult();
            }} /> ms</label>
            {subtitles && (
              <>
                <label>位置 <select className="sel" value={style.y} onChange={(e) => {
                  setStyle({ ...style, y: +e.target.value });
                  clearResult();
                }}>
                  <option value={15}>上方</option>
                  <option value={50}>居中</option>
                  <option value={85}>下方</option>
                </select></label>
                <label>字号 <input type="number" className="txt" min={0.1} max={100} step={0.1} value={style.fontSize || ''} onChange={(e) => {
                  setStyle({ ...style, fontSize: +e.target.value });
                  clearResult();
                }} /> %</label>
                <label>颜色 <input type="color" value={'#' + style.color.toString(16).padStart(6, '0')} onChange={(e) => {
                  setStyle({ ...style, color: parseInt(e.target.value.slice(1), 16) });
                  clearResult();
                }} /></label>
                {kind === 'lrc' && <label>末句 <input type="number" className="txt" min={1} step={100} value={style.lastDuration || ''} onChange={(e) => {
                  setStyle({ ...style, lastDuration: +e.target.value });
                  clearResult();
                }} /> ms</label>}
              </>
            )}
          </div>
          <div className="appear-hint">
            正数延后，负数提前。
            {kind === 'lrc' ? '每句持续至下个时间戳。相同时间合并为多行，逐字标签仅取文字。' : kind === 'srt' ? '每段转成独立的纯文本弹幕，保留时间和换行。' : '使用每条分隔注释中的名字和出现时间。'}
          </div>
        </>
      ) : (
        <>
          <div className="appear-row">
            <span>出现时间</span>
            <input className={'txt' + (appear === null ? ' invalid' : '')} style={{ width: 102 }} aria-label="出现时间" value={appearText} onChange={(e) => {
              setAppearText(e.target.value);
              clearResult();
            }} />
            <span className="muted">毫秒</span>
            <button className="btn small solid" onClick={() => { setAppearText(String(Math.round(cti))); clearResult(); }}>时间指针处</button>
            <span>名字</span>
            <input className="txt" style={{ width: 150, fontFamily: 'var(--ui)' }} placeholder="弹幕N" aria-label="弹幕名字" value={name} onChange={(e) => {
              setName(e.target.value);
              clearResult();
            }} />
          </div>
          <div className="appear-hint">
            {appear === null ? <span className="err-text">请输入毫秒数 14000 或时间 0:14.000</span> : <>将在视频的 <b>{formatTime(appear)}</b> 处出现。多条代码请保留「全部导出」的分隔注释。</>}
          </div>
        </>
      )}
      <textarea
        className="area mono import-source" aria-label="代码或字幕"
        placeholder={samples[kind]} value={source} spellCheck={false}
        onDrop={(e) => {
          const file = e.dataTransfer.files?.[0];
          if (!file) return;
          e.preventDefault();
          if (/\.(txt|bas|lrc|srt)$/i.test(file.name)) void read(file);
          else setError('请拖入 BAS、TXT、LRC 或 SRT 文件。');
        }}
        onChange={(e) => {
          const next = e.target.value;
          if (!source.trim() && !name && appear === cti) {
            const header = singleHeader(next);
            if (header) { setName(header.name); setAppearText(String(header.start)); }
          }
          setSource(next);
          clearResult();
        }}
      />
      {error && <div role="alert" className="diag error">{error}</div>}
      {result && (
        <div className="import-preview">
          {result.warnings.map((w, i) => <div key={i} className="diag warn">{w}</div>)}
          {result.items.slice(0, 5).map((d) => (
            <div className="list-row" key={d.id}>
              <span className="mono">{formatTime(d.start)} → {formatTime(d.start + danmakuLength(d))}</span>
              <span className="grow">{subtitles ? String(d.layers[0].props.content.v) : d.name + ' · ' + d.layers.length + ' 个图层'}</span>
            </div>
          ))}
          {result.items.length > 5 && <small className="muted">仅预览前 5 条，共 {result.items.length} 条</small>}
        </div>
      )}
    </Modal>
  );
}
