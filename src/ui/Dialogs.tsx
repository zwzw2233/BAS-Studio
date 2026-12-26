import { useRef, useState } from 'react';
import { parseBas, pretreat } from '../bas/engine';
import { importFromDm, type ImportOutcome } from '../bas/import';
import { createDanmaku, createProject } from '../model/project';
import { formatTime, parseMsInput } from '../model/time';
import { addDanmaku, setTime, updateProject } from '../store/actions';
import { getState, replaceProject, setState, toast, useStudio } from '../store/store';
import { Icon } from './icons';
import { ColorField, Modal, NumberField, TextField, TimeField } from './widgets';

const close = () => setState({ dialog: null });

// ---------------------------------------------------------------------------
// 导入 BAS 代码
// ---------------------------------------------------------------------------

export function ImportDialog({ initial, initialName }: { initial?: string; initialName?: string }) {
  const comp = useStudio((s) => s.project.comp);
  const cti = useStudio((s) => s.time);
  const [code, setCode] = useState(initial ?? '');
  const [name, setName] = useState(initialName ?? '');
  const [res, setRes] = useState<{ error?: string; out?: ImportOutcome } | null>(null);
  // 这条弹幕的出现时间（毫秒），默认是时间指针所在的时刻
  const [appearText, setAppearText] = useState(() => String(Math.round(getState().time)));
  const appear = parseMsInput(appearText);
  const fileRef = useRef<HTMLInputElement>(null);

  const analyze = (src = code) => {
    if (!src.trim()) {
      setRes({ error: '请先粘贴代码' });
      return null;
    }
    const r = parseBas(src);
    if (!r.ok) {
      setRes({ error: r.error.message });
      return null;
    }
    try {
      const out = importFromDm(pretreat(r.dm), { width: comp.width, height: comp.height });
      setRes({ out });
      return out;
    } catch (e) {
      setRes({ error: '转换失败：' + String((e as Error).message) });
      return null;
    }
  };

  const doImport = (asNew: boolean) => {
    if (appear === null) {
      toast('出现时间格式不对：填毫秒数（例如 14000），或写成 0:14.000', 'warn');
      return;
    }
    const out = res?.out ?? analyze();
    if (!out) return;
    if (!out.layers.length) {
      toast('代码里没有可导入的对象', 'warn');
      return;
    }
    const n = out.layers.length;
    if (asNew) {
      const cur = getState().project;
      const p = createProject(cur.name || '导入的工程');
      p.comp = { ...cur.comp };
      p.export = { ...cur.export };
      p.video = { ...cur.video };
      const dm = createDanmaku(name.trim() || '弹幕1', appear, out.layers);
      p.danmakus = [dm];
      const end = appear + Math.max(0, ...out.layers.map((l) => l.outPoint));
      if (end > p.comp.duration) p.comp.duration = Math.ceil(end / 1000) * 1000;
      replaceProject(p, true, { time: appear, selDanmaku: dm.id });
      setState({ expanded: { [dm.id]: n <= 8 } });
    } else {
      addDanmaku({ name: name.trim() || undefined, start: appear, layers: out.layers });
      setTime(appear);
    }
    toast(`已导入为弹幕（${n} 个图层），出现时间 ${appear}ms = ${formatTime(appear)}`, 'ok');
    close();
  };

  return (
    <Modal
      title="导入 BAS 代码"
      onClose={close}
      width={820}
      footer={
        <>
          <span className="muted" style={{ marginRight: 'auto', fontSize: 11 }}>
            用内置 BAS 引擎解析；模板 / let / 匿名实例都会展开成普通图层
          </span>
          <button className="btn solid" onClick={() => analyze()}>
            检查
          </button>
          <button className="btn solid" onClick={() => doImport(true)}>
            导入为新工程
          </button>
          <button className="btn primary" onClick={() => doImport(false)}>
            作为一条弹幕加入
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>
        <button className="btn solid small" onClick={() => fileRef.current?.click()}>
          <Icon name="file" />
          从文件读取
        </button>
        <span className="muted">也可以直接把 .txt 文件拖进窗口</span>
        <input
          ref={fileRef}
          type="file"
          accept=".txt,.bas,text/plain"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            const t = await f.text();
            setCode(t);
            if (!name.trim()) setName(f.name.replace(/\.(bas\.)?txt$/i, '').replace(/\.bas$/i, ''));
            analyze(t);
          }}
        />
      </div>
      <div className="appear-row">
        <span>出现时间</span>
        <input
          className={'txt' + (appear === null ? ' invalid' : '')}
          style={{ width: 110 }}
          inputMode="numeric"
          value={appearText}
          onChange={(e) => setAppearText(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <span className="muted">毫秒{appear !== null ? `（= ${formatTime(appear)}）` : ''}</span>
        <button className="btn small solid" title="当前时间指针所在的视频时刻" onClick={() => setAppearText(String(Math.round(cti)))}>
          时间指针处
        </button>
        <span style={{ marginLeft: 8 }}>名字</span>
        <input
          className="txt"
          style={{ width: 150, fontFamily: 'var(--ui)' }}
          placeholder="弹幕N"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </div>
      <div className="appear-hint">
        {appear === null ? (
          <span className="err-text">格式不对：填毫秒数（例如 14000），或写成 0:14.000</span>
        ) : (
          <>
            对应 B 站 BAS 发送页面的「弹幕出现时间」。导入后成为单独的一条弹幕，在时间轴的 <b>{formatTime(appear)}</b> 处出现；
            出现时间靠后的弹幕会整条显示在之前的弹幕上面。
          </>
        )}
      </div>
      <textarea
        className="area mono"
        style={{ minHeight: 240, width: '100%' }}
        placeholder={'def text a {\n    content = "bilibili"\n}\nset a { x = 50% y = 50% } 1s'}
        value={code}
        spellCheck={false}
        onChange={(e) => {
          setCode(e.target.value);
          setRes(null);
        }}
      />
      {res?.error && <div className="diag error" style={{ marginTop: 8 }}>{res.error}</div>}
      {res?.out && (
        <div style={{ marginTop: 8 }}>
          <div className="diag info">
            解析成功：{res.out.layers.length} 个对象，持续 {formatTime(res.out.endTime)}
          </div>
          {res.out.warnings.map((w, i) => (
            <div key={i} className="diag warn" style={{ marginTop: 4 }}>
              {w}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// 合成设置
// ---------------------------------------------------------------------------

const ASPECTS: [string, number, number][] = [
  ['16:9 横屏', 1920, 1080],
  ['4:3', 1440, 1080],
  ['21:9', 2560, 1080],
  ['9:16 竖屏', 1080, 1920],
  ['1:1', 1080, 1080],
];

export function CompDialog() {
  const p = useStudio((s) => s.project);
  const c = p.comp;
  const set = (fn: (d: typeof c) => void, merge?: string) => updateProject((d) => fn(d.comp), merge);
  return (
    <Modal title="合成设置" onClose={close} width={560} footer={<button className="btn primary" onClick={close}>完成</button>}>
      <div className="form-grid">
        <span>工程名</span>
        <TextField value={p.name} mono={false} onCommit={(v) => updateProject((d) => void (d.name = v || '未命名工程'))} />
        <span>画面比例</span>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {ASPECTS.map(([label, w, h]) => (
            <button key={label} className={'btn small solid' + (c.width * h === c.height * w ? ' on' : '')} onClick={() => set((d) => void ((d.width = w), (d.height = h)))}>
              {label}
            </button>
          ))}
        </div>
        <span>参考尺寸</span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <NumberField value={c.width} step={1} min={16} digits={0} onChange={(v, m) => set((d) => void (d.width = Math.round(v)), m)} />
          ×
          <NumberField value={c.height} step={1} min={16} digits={0} onChange={(v, m) => set((d) => void (d.height = Math.round(v)), m)} />
        </div>
        <span className="hint">BAS 坐标全部输出为百分比，尺寸只决定预览比例；导入像素单位的代码时按它换算。和你的视频比例保持一致。</span>
        <span>时间轴长度</span>
        <TimeField value={c.duration} onCommit={(v) => set((d) => void (d.duration = Math.max(500, v)))} />
        <span className="hint">时间轴就是视频时间；载入更长的参考视频时会自动拉长。</span>
        <span>帧率</span>
        <div style={{ display: 'flex', gap: 6 }}>
          {[24, 25, 30, 50, 60].map((f) => (
            <button key={f} className={'btn small solid' + (c.fps === f ? ' on' : '')} onClick={() => set((d) => void (d.fps = f))}>
              {f}
            </button>
          ))}
        </div>
        <span className="hint">只影响时间轴吸附与逐帧步进；BAS 本身按毫秒计时。</span>
        <span>预览背景</span>
        <ColorField value={parseInt(c.background.replace('#', ''), 16) || 0} onChange={(v, m) => set((d) => void (d.background = '#' + v.toString(16).padStart(6, '0')), m)} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// 帮助
// ---------------------------------------------------------------------------

const KEYS: [string, string][] = [
  ['空格', '播放 / 暂停'],
  ['Home / End', '到开头 / 结尾'],
  ['PageUp / PageDown，Ctrl+← / →', '上一帧 / 下一帧（加 Shift 跳 10 帧）'],
  ['J / K', '上一个 / 下一个关键帧（或入出点）'],
  ['Alt+← / →', '选中的关键帧提前或延后 1 帧，加 Shift 移动 10 帧'],
  ['← ↑ → ↓', '微移选中图层 0.1%（加 Shift 为 1%）'],
  ['Alt+[ / Alt+]', '把选中图层的入点 / 出点设为当前时间'],
  ['[ / ]', '平移图层，让入点 / 出点对齐当前时间'],
  ['Ctrl+] / Ctrl+[', '图层上移 / 下移一层'],
  ['F9', '选中的关键帧设为“缓入缓出”'],
  ['U', '展开 / 收起选中图层的属性'],
  ['Delete', '删除选中的关键帧（没有则删除图层）'],
  ['Ctrl+C / Ctrl+V', '复制 / 粘贴关键帧（粘到选中图层、从当前时间开始）；没选关键帧时复制粘贴图层'],
  ['Ctrl+D', '复制图层'],
  ['Ctrl+A', '全选图层'],
  ['Ctrl+Z / Ctrl+Shift+Z', '撤销 / 重做'],
  ['Ctrl+S / Ctrl+O', '保存 / 打开工程文件'],
  ['Ctrl+Shift+C', '复制 BAS 代码'],
  ['Ctrl+滚轮（时间轴）', '缩放时间轴；Shift+滚轮左右平移'],
];

export function HelpDialog() {
  return (
    <Modal title="使用说明" onClose={close} width={760}>
      <h3 style={{ marginTop: 0 }}>工作流程</h3>
      <ol style={{ paddingLeft: 20, margin: '0 0 12px' }}>
        <li>「合成设置」里设好比例；在画面下方载入自己的视频作参考。时间轴就是视频时间。</li>
        <li>工程由一条条弹幕组成（就是 B 站里发送的一条条 BAS），每条有自己的出现时间（毫秒）。「新建弹幕」在时间指针处建一条，展开它就能看到里面的图层。</li>
        <li>往当前弹幕里添加文本 / 图形 / 按钮图层。重叠时，拖动优先移动已选图层，单击仍按原顺序选层。Ctrl 单击可多选，按住 Shift 拖动可限制方向。</li>
        <li>
          点属性前的码表 <Icon name="stopwatch" size={12} /> 开启关键帧，移动时间指针后再改数值就会记录新关键帧；时间轴里可拖动、框选关键帧，右键改缓动。
        </li>
        <li>点收起图层下沿的菱形可选中同一时刻的所有关键帧。标尺左边可输入视频毫秒数、用 +80 或 -40 平移，或点「对齐指针」。多选时按最早的可移动关键帧定位，保留间距。</li>
        <li>单击图层名，展开右侧「贝塞尔曲线」。选择属性和时间段，拖控制点或输入坐标调整缓动。默认只改这一段，也能应用到本对象的全部渐变段。</li>
        <li>拖动图层条两端设置入点、出点（出现与消失的时间）。</li>
        <li>右侧「代码」页复制当前这条弹幕的代码，粘到视频页 BAS 弹幕的代码编辑器里，「弹幕出现时间」填代码页上显示的毫秒数，测试和发送。</li>
        <li>导入已有代码时填它的出现时间，它会作为单独的一条弹幕出现在时间轴的对应位置。</li>
      </ol>
      <h3>它替你处理的 BAS 细节</h3>
      <ul style={{ paddingLeft: 20, margin: '0 0 12px' }}>
        <li>对象没有“出现时间”属性：入点前文本、图形用 alpha=0 隐藏（按钮透明了仍能点，所以移出画面），到入点再显示。</li>
        <li>不写 duration：对象在 set / then set 链持续期间一直显示，链结束就消失；出点靠补一段“保持”实现（写 duration 会在动画进行中把它截掉）。</li>
        <li>出现时间靠后的弹幕整条显示在之前的弹幕上面；预览只渲染当前时间正在显示的弹幕。</li>
        <li>引擎把 x y rotateX rotateY rotateZ scale 视为同一属性，并联时会互相覆盖：同类属性自动合并到一条 set 链里。</li>
        <li>content / fontSize 只能按“第几个动画结束”切换：有这类变化的图层整层只用一条链，保证切换时刻正确。</li>
        <li>一段 set 只能有一个缓动：各属性关键帧不对齐、缓动又不同时，自动切段；无法精确表达的区间按步长烘焙。</li>
        <li>坐标、字号、图形宽高全部输出为百分比，避免播放器尺寸不同导致错位。</li>
      </ul>
      <h3>注意</h3>
      <ul style={{ paddingLeft: 20, margin: '0 0 12px' }}>
        <li>预览使用的是内置自研 BAS 渲染引擎（按 B 站播放器语义实现），与站内播放器仍可能有细微差别，发送前请在视频页测试。</li>
        <li>只有文本图层能作父级；子级坐标是相对父级文字框的百分比，透明度、缩放、旋转会叠加父级，父级出点后子级一起消失。</li>
        <li>父级文字为空时（文字框宽度为 0）子级的 x 不起作用：画面里拖动这种子级会改为拖动父级，整组一起移动；空对象在画面上显示为一个小方块，可以点选。</li>
        <li>观众电脑上没有的字体会回退成默认字体。</li>
        <li>工程自动保存在浏览器里（同一个文件、同一个浏览器）；换电脑或清缓存前请「保存工程文件」。参考视频不会被保存。</li>
      </ul>
      <h3>快捷键</h3>
      <div className="kbd-table">
        {KEYS.map(([k, d]) => (
          <div key={k} style={{ display: 'contents' }}>
            <span>
              {k.split(' / ').map((x, i) => (
                <span key={i}>
                  {i > 0 && ' / '}
                  <kbd>{x}</kbd>
                </span>
              ))}
            </span>
            <span className="muted">{d}</span>
          </div>
        ))}
      </div>
      <p className="muted" style={{ marginTop: 14 }}>
        官方文档：https://bilibili.github.io/bas/#/guide
      </p>
    </Modal>
  );
}
