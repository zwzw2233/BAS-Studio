import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { parseSvg, type SvgShape } from '../bas/svg';
import { EASING_PRESETS, bezier, easingEquals, easingLabel, normalizeEasing } from '../model/easing';
import { valueAt } from '../model/evaluate';
import { createLayer, danmakuLength, locateLayer, nameError } from '../model/project';
import { LAYER_TYPE_LABEL, PROPS, type PropSpec, type Section } from '../model/props';
import { formatSec, formatTime } from '../model/time';
import type { ButtonTarget, Danmaku, Easing, Layer, PropValue, Vec2 } from '../model/types';
import {
  addDanmaku,
  addLayer,
  deleteDanmakus,
  deleteLayers,
  duplicateDanmaku,
  duplicateLayers,
  insertLayers,
  keyTiming,
  moveKeyframes,
  renameLayer,
  setDanmakuStart,
  setInOutAbs,
  setKeyValue,
  setKeysEase,
  setParent,
  setProp,
  setTarget,
  setTime,
  toggleKeyAtTime,
  toggleStopwatch,
  updateDanmaku,
  updateLayer,
  updateProject,
} from '../store/actions';
import { compiledFor } from '../store/compiled';
import { readPref, writePref } from '../store/drafts';
import { endMerge, getState, setState, toast, useStudio, type KeyRef } from '../store/store';
import { copyDanmakuCode } from './CodePanel';
import { editText } from './editText';
import { Icon } from './icons';
import { CenterTools, MotionTools } from './MotionTools';
import { DANMAKU_COLOR, LAYER_COLOR } from './Timeline';
import { positionForReparent } from './Viewer';
import { Check, ColorField, MsField, NumberField, TextArea, TextField, TimeField, newGesture } from './widgets';

const SECTION_LABEL: Record<Section, string> = {
  transform: '变换',
  text: '文本',
  style: '文字样式',
  path: '图形（path）',
  button: '按钮',
};

const FONT_SUGGEST = ['黑体', '微软雅黑', '宋体', '楷体', '仿宋', '幼圆', '思源黑体', 'SimHei', 'Microsoft YaHei', 'Arial', 'Times New Roman', 'Consolas'];

function Sec({ id, title, children, extra, defaultOpen = true }: { id: string; title: string; children: ReactNode; extra?: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(() => {
    const saved = readPref('bas-studio-public:sec:' + id);
    return saved === null ? defaultOpen : saved !== '0';
  });
  return (
    <div className="sec">
      <button
        className={'sec-head' + (open ? '' : ' closed')}
        aria-expanded={open}
        onClick={() => {
          writePref('bas-studio-public:sec:' + id, open ? '0' : '1');
          setOpen(!open);
        }}
      >
        <span className="chev">
          <Icon name="chevronDown" size={11} />
        </span>
        {title}
        <span className="spacer" />
        {extra}
      </button>
      {open && <div className="sec-body">{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 单个属性
// ---------------------------------------------------------------------------

function ValueEditor({ spec, value, onChange }: { spec: PropSpec; value: PropValue; onChange: (v: PropValue, merge: string) => void }) {
  switch (spec.kind) {
    case 'vec2percent':
    case 'vec2': {
      const v = value as Vec2;
      const unit = spec.kind === 'vec2percent' ? '%' : undefined;
      return (
        <>
          <NumberField value={v[0]} step={spec.step} digits={spec.digits} unit={unit} title={spec.bas[0]} onChange={(x, m) => onChange([x, v[1]], m)} />
          <NumberField value={v[1]} step={spec.step} digits={spec.digits} unit={unit} title={spec.bas[1]} onChange={(y, m) => onChange([v[0], y], m)} />
        </>
      );
    }
    case 'number':
    case 'percent':
      return (
        <NumberField
          value={value as number}
          step={spec.step}
          min={spec.min}
          max={spec.max}
          digits={spec.digits}
          unit={spec.unit}
          onChange={(v, m) => onChange(v, m)}
        />
      );
    case 'color':
      return <ColorField value={value as number} onChange={(v, m) => onChange(v, m)} />;
    case 'bool':
      return <Check checked={!!value} onChange={(b) => onChange(b ? 1 : 0, newGesture('bool'))} label={value ? '开' : '关'} />;
    case 'text':
      return <TextArea value={String(value)} mono={spec.id === 'd'} rows={spec.id === 'd' ? 4 : 2} onChange={(v, m) => onChange(v, m)} />;
    case 'font':
      return (
        <>
          <TextField value={String(value)} mono={false} list="font-suggest" placeholder="默认字体" onCommit={(v) => onChange(v, newGesture('font'))} />
          <datalist id="font-suggest">
            {FONT_SUGGEST.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </>
      );
    case 'string':
      return <TextField value={String(value)} mono={spec.id === 'viewBox'} onCommit={(v) => onChange(v, newGesture('str'))} />;
  }
}

function PropRow({ layer, spec, start }: { layer: Layer; spec: PropSpec; start: number }) {
  // 关键帧时间相对所在弹幕的出现时间
  const time = useStudio((s) => s.time) - start;
  const st = layer.props[spec.id];
  if (!st) return null;
  const animated = !!st.keys;
  const value = valueAt(st, spec, time);
  const onKey = !!st.keys?.some((k) => Math.abs(k.t - time) < 0.5);
  const prevK = st.keys ? [...st.keys].reverse().find((k) => k.t < time - 0.5) : undefined;
  const nextK = st.keys?.find((k) => k.t > time + 0.5);
  const prev = prevK && { t: start + prevK.t };
  const next = nextK && { t: start + nextK.t };
  const wide = spec.kind === 'text';
  return (
    <>
      <div className={'row' + (wide ? ' wide' : '')} style={wide ? { gridTemplateColumns: '18px minmax(0,1fr) auto' } : undefined}>
        {spec.anim ? (
          <button
            className={'stopwatch' + (animated ? ' on' : '')}
            title={animated ? '关闭码表（删除全部关键帧，保留当前值）' : '开启码表：之后修改会在当前时间记录关键帧'}
            onClick={() => toggleStopwatch(layer.id, spec.id)}
          >
            <Icon name="stopwatch" />
          </button>
        ) : (
          <span />
        )}
        <span className={'row-label' + (animated ? ' animated' : '')} title={(spec.hint ? spec.hint + '\n' : '') + 'BAS 属性：' + spec.bas.join(' / ')}>
          {spec.label}
        </span>
        {wide ? (
          animated && (
            <span className="kf-nav">
              <KfNav layer={layer} spec={spec} prev={prev?.t} next={next?.t} onKey={onKey} />
            </span>
          )
        ) : (
          <span className="row-value">
            <ValueEditor spec={spec} value={value} onChange={(v, m) => setProp(layer.id, spec.id, v, m)} />
            {animated && (
              <span className="kf-nav">
                <KfNav layer={layer} spec={spec} prev={prev?.t} next={next?.t} onKey={onKey} />
              </span>
            )}
          </span>
        )}
      </div>
      {wide && (
        <div style={{ padding: '0 0 6px 22px' }}>
          <ValueEditor spec={spec} value={value} onChange={(v, m) => setProp(layer.id, spec.id, v, m)} />
        </div>
      )}
    </>
  );
}

function KfNav({ layer, spec, prev, next, onKey }: { layer: Layer; spec: PropSpec; prev?: number; next?: number; onKey: boolean }) {
  return (
    <>
      <button className="btn" disabled={prev === undefined} title="上一个关键帧" onClick={() => prev !== undefined && setTime(prev)}>
        <Icon name="prevFrame" size={12} />
      </button>
      <button className={'btn' + (onKey ? ' has' : '')} title="在当前时间添加/删除关键帧" onClick={() => toggleKeyAtTime(layer.id, spec.id)}>
        <Icon name={onKey ? 'diamondFill' : 'diamond'} size={11} />
      </button>
      <button className="btn" disabled={next === undefined} title="下一个关键帧" onClick={() => next !== undefined && setTime(next)}>
        <Icon name="nextFrame" size={12} />
      </button>
    </>
  );
}

// ---------------------------------------------------------------------------
// 缓动编辑器
// ---------------------------------------------------------------------------

function EaseEditor({ refs, ease }: { refs: KeyRef[]; ease: Easing }) {
  const n = normalizeEasing(ease);
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ which: 1 | 2; key: string; minY: number; maxY: number } | null>(null);
  const W = 220;
  const H = 140;
  const pad = 24;
  const b = ease.kind === 'bezier' ? ease : n.kind === 'linear' ? { x1: 0.333, y1: 0.333, x2: 0.667, y2: 0.667 } : null;
  const minY = drag?.minY ?? Math.min(0, b?.y1 ?? 0, b?.y2 ?? 1);
  const maxY = drag?.maxY ?? Math.max(1, b?.y1 ?? 0, b?.y2 ?? 1);
  const toX = (x: number) => pad + x * (W - 2 * pad);
  const toY = (y: number) => H - pad - ((y - minY) / (maxY - minY)) * (H - 2 * pad);

  const onMove = (e: React.PointerEvent) => {
    if (!drag || !b || !svgRef.current) return;
    const r = svgRef.current.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * W;
    const sy = ((e.clientY - r.top) / r.height) * H;
    const x = Math.min(1, Math.max(0, (sx - pad) / (W - 2 * pad)));
    const progress = minY + ((H - pad - sy) / (H - 2 * pad)) * (maxY - minY);
    const y = Math.min(Math.max(2, maxY), Math.max(Math.min(-1, minY), progress));
    const round = (v: number) => Math.round(v * 1000) / 1000;
    const next = drag.which === 1 ? bezier(round(x), round(y), b.x2, b.y2) : bezier(b.x1, b.y1, round(x), round(y));
    setKeysEase(refs, next, drag.key);
  };
  const finishDrag = () => {
    if (!drag) return;
    endMerge();
    setDrag(null);
  };

  let curve = '';
  if (n.kind === 'hold') curve = `M${toX(0)},${toY(0)}H${toX(1)}V${toY(1)}`;
  else if (n.kind === 'steps') {
    const steps = Math.max(1, n.n);
    curve = `M${toX(0)},${toY(0)}`;
    for (let i = 0; i < steps; i++) curve += `H${toX((i + 1) / steps)}V${toY((i + 1) / steps)}`;
  } else if (b) curve = `M${toX(0)},${toY(0)}C${toX(b.x1)},${toY(b.y1)} ${toX(b.x2)},${toY(b.y2)} ${toX(1)},${toY(1)}`;

  return (
    <div className="ease-box">
      <svg
        ref={svgRef}
        className="ease-svg"
        viewBox={`0 0 ${W} ${H}`}
        onPointerMove={onMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
      >
        <rect x={toX(0)} y={toY(1)} width={toX(1) - toX(0)} height={toY(0) - toY(1)} fill="#15171a" stroke="#2f333a" />
        <path d={`M${toX(0.5)},${toY(0)}V${toY(1)}M${toX(0)},${toY(0.5)}H${toX(1)}`} stroke="#2f333a" />
        <path d={`M${toX(0)},${toY(0)}L${toX(1)},${toY(1)}`} stroke="#2f333a" strokeDasharray="3 3" />
        <path d={curve} fill="none" stroke="#f5c84c" strokeWidth={2} />
        {b && (
          <>
            <line x1={toX(0)} y1={toY(0)} x2={toX(b.x1)} y2={toY(b.y1)} stroke="#00a1d6" />
            <line x1={toX(1)} y1={toY(1)} x2={toX(b.x2)} y2={toY(b.y2)} stroke="#fb7299" />
            {([1, 2] as const).map((w) => (
              <circle
                key={w}
                cx={toX(w === 1 ? b.x1 : b.x2)}
                cy={toY(w === 1 ? b.y1 : b.y2)}
                r={6}
                fill={w === 1 ? '#00a1d6' : '#fb7299'}
                stroke="#fff"
                style={{ cursor: drag ? 'grabbing' : 'grab' }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || !e.isPrimary) return;
                  (e.currentTarget as Element).setPointerCapture(e.pointerId);
                  setDrag({ which: w, key: newGesture('ease'), minY, maxY });
                }}
              />
            ))}
          </>
        )}
        <text x={toX(0)} y={H - 10} fill="#858b95" fontSize="10">
          时间 →
        </text>
        <text x={6} y={toY(1) + 3} fill="#858b95" fontSize="10">
          1
        </text>
        <text x={6} y={toY(0) + 3} fill="#858b95" fontSize="10">
          0
        </text>
      </svg>
      {b && (
        <div className="ease-coords">
          {(['x1', 'y1', 'x2', 'y2'] as const).map((axis) => (
            <div key={axis}>
              <span>{axis.toUpperCase()}</span>
              <NumberField
                title={`控制点 ${axis[1]} · ${axis[0] === 'x' ? '时间（0~1）' : '进度（可超出 0~1）'}`}
                value={b[axis]}
                min={axis[0] === 'x' ? 0 : undefined}
                max={axis[0] === 'x' ? 1 : undefined}
                step={0.01}
                digits={4}
                onChange={(value, merge) => setKeysEase(refs, { ...b, kind: 'bezier', [axis]: value }, merge)}
              />
            </div>
          ))}
        </div>
      )}
      <div className="ease-presets">
        {EASING_PRESETS.map((preset) => (
          <button key={preset.id} className={'btn small solid' + (easingEquals(n, normalizeEasing(preset.ease), 1e-3) ? ' on' : '')} onClick={() => setKeysEase(refs, preset.ease)}>
            {preset.label}
          </button>
        ))}
      </div>
      <div className="muted ease-hint">
        {b ? '拖动控制点或输入坐标。X 是时间，Y 是进度，可超出 0~1 做回弹。' : `${easingLabel(n)}。选线性或缓动预设后可拖动控制点。`}
      </div>
    </div>
  );
}

function LayerEaseSection({ layer, start }: { layer: Layer; start: number }) {
  const segments = PROPS[layer.type].flatMap((spec) => {
    const keys = layer.props[spec.id]?.keys;
    if (spec.anim !== 'tween' || !keys || keys.length < 2) return [];
    return keys.slice(0, -1).map((key, index) => ({
      ref: { layerId: layer.id, propId: spec.id, keyId: key.id },
      label: spec.label,
      from: start + key.t,
      to: start + keys[index + 1].t,
      ease: key.ease,
    }));
  });
  const [segmentId, setSegmentId] = useState(() => {
    const time = getState().time;
    return segments.find((segment) => segment.from <= time && time < segment.to)?.ref.keyId;
  });
  const current = segments.find((segment) => segment.ref.keyId === segmentId) ?? segments[0];
  return (
    <Sec id="layer-ease" title="贝塞尔曲线" defaultOpen={false} extra={<span className="muted">{current ? `本对象 · ${segments.length} 段` : '暂无渐变动画'}</span>}>
      {current ? (
        <>
          <select className="sel" aria-label="属性和动画段" value={current.ref.keyId} onChange={(event) => setSegmentId(event.target.value)}>
            {segments.map((segment) => (
              <option key={segment.ref.keyId} value={segment.ref.keyId}>
                {segment.label} · {formatTime(segment.from)} → {formatTime(segment.to)}
              </option>
            ))}
          </select>
          <EaseEditor key={current.ref.keyId} refs={[current.ref]} ease={current.ease} />
          {segments.length > 1 && (
            <button
              className="btn solid small ease-apply"
              title="用当前段的缓动替换本对象所有可渐变属性的缓动，不改其他图层和定格属性"
              onClick={() => setKeysEase(segments.map((segment) => segment.ref), current.ease)}
            >
              应用到本对象全部 {segments.length} 段
            </button>
          )}
        </>
      ) : (
        <div className="muted ease-hint">先打开位置、缩放或不透明度等属性的码表，在两个不同时间设置数值，就能调整它们之间的缓动。</div>
      )}
    </Sec>
  );
}

function KeyframeSection({ layer, start }: { layer: Layer; start: number }) {
  const selKeys = useStudio((s) => s.selKeys);
  const project = useStudio((s) => s.project);
  const refs = selKeys.filter((r) => r.layerId === layer.id);
  if (!refs.length) return <LayerEaseSection layer={layer} start={start} />;
  const first = refs[0];
  const spec = PROPS[layer.type].find((s) => s.id === first.propId)!;
  const keys = layer.props[first.propId]?.keys ?? [];
  const k = keys.find((x) => x.id === first.keyId);
  if (!k || !spec) return null;
  const isLast = keys[keys.length - 1]?.id === k.id;
  const timing = keyTiming(project, refs);
  const selectedTime = timing?.start ?? start + k.t;
  return (
    <Sec key={k.id} id="keys" title={`关键帧（已选 ${selKeys.length}）`}>
      <div className="row">
        <span />
        <span className="row-label">属性</span>
        <span className="row-value">{spec.label}</span>
      </div>
      <div className="row">
        <span />
        <span className="row-label">{refs.length > 1 ? '整组起点' : '时间'}</span>
        <span className="row-value">
          {timing ? (
            <TimeField
              key={refs.map((ref) => ref.keyId).join('|')}
              value={selectedTime}
              title="视频时间，可输入 1.5s 或 1500ms，多选时保持间距"
              onCommit={(time) => moveKeyframes(refs, { time })}
            />
          ) : (
            <span className="muted">{formatSec(selectedTime)} · 已锁定</span>
          )}
          <button className="btn small" onClick={() => setTime(selectedTime)}>
            跳到
          </button>
        </span>
      </div>
      <div className="row">
        <span />
        <span className="row-label">数值</span>
        <span className="row-value">
          <ValueEditor spec={spec} value={k.v} onChange={(v, m) => setKeyValue(first, v, m)} />
        </span>
      </div>
      {spec.anim === 'tween' ? (
        isLast && refs.length === 1 ? (
          <div className="muted" style={{ padding: '4px 0 4px 22px' }}>
            这是最后一个关键帧，缓动作用于“本帧到下一帧”，所以对它没有效果。
          </div>
        ) : (
          <EaseEditor refs={refs} ease={k.ease} />
        )
      ) : (
        <div className="muted" style={{ padding: '4px 0 4px 22px' }}>
          “{spec.label}”在 BAS 里不可渐变，关键帧一律按定格处理。
        </div>
      )}
    </Sec>
  );
}

// ---------------------------------------------------------------------------
// 按钮目标
// ---------------------------------------------------------------------------

function TargetEditor({ layer }: { layer: Layer }) {
  const t: ButtonTarget = layer.target ?? { kind: 'seek', time: 0 };
  const set = (nt: ButtonTarget, merge?: string) => setTarget(layer.id, nt, merge);
  return (
    <Sec id="target" title="点击后（target）">
      <div className="row">
        <span />
        <span className="row-label">类型</span>
        <span className="row-value">
          <select
            className="sel"
            value={t.kind}
            onChange={(e) => {
            e.currentTarget.blur();
              const k = e.target.value as ButtonTarget['kind'];
              if (k === 'seek') set({ kind: 'seek', time: 0 });
              if (k === 'av') set({ kind: 'av', bvid: '', av: null, page: 1, time: 0 });
              if (k === 'bangumi') set({ kind: 'bangumi', seasonId: 0, episodeId: 0, time: 0 });
            }}
          >
            <option value="seek">跳转到本视频某时间（seek）</option>
            <option value="av">打开视频（bvid / av）</option>
            <option value="bangumi">打开番剧（bangumi）</option>
          </select>
        </span>
      </div>
      {t.kind === 'seek' && (
        <div className="row">
          <span />
          <span className="row-label">跳到</span>
          <span className="row-value">
            <TimeField value={t.time} onCommit={(v) => set({ ...t, time: v })} />
          </span>
        </div>
      )}
      {t.kind === 'av' && (
        <>
          <div className="row">
            <span />
            <span className="row-label">BV 号</span>
            <span className="row-value">
              <TextField value={t.bvid} placeholder="BV1xx411c7mD" onCommit={(v) => set({ ...t, bvid: v.trim() })} validate={(v) => (v && !/^BV[0-9A-Za-z]{10}$/.test(v.trim()) ? 'BV 号格式不对' : null)} />
            </span>
          </div>
          <div className="row">
            <span />
            <span className="row-label">av 号</span>
            <span className="row-value">
              <TextField value={t.av ? String(t.av) : ''} placeholder="填了 BV 号可不填" onCommit={(v) => set({ ...t, av: v.trim() ? Number(v.replace(/\D/g, '')) || null : null })} />
            </span>
          </div>
          <div className="row">
            <span />
            <span className="row-label">分P</span>
            <span className="row-value">
              <NumberField value={t.page} step={1} min={1} digits={0} onChange={(v, m) => set({ ...t, page: Math.max(1, Math.round(v)) }, m)} />
            </span>
          </div>
          <div className="row">
            <span />
            <span className="row-label">起播时间</span>
            <span className="row-value">
              <TimeField value={t.time} onCommit={(v) => set({ ...t, time: v })} />
            </span>
          </div>
        </>
      )}
      {t.kind === 'bangumi' && (
        <>
          <div className="row">
            <span />
            <span className="row-label">seasonId</span>
            <span className="row-value">
              <TextField value={String(t.seasonId || '')} placeholder="ss 后面的数字" onCommit={(v) => set({ ...t, seasonId: Number(v.replace(/\D/g, '')) || 0 })} />
            </span>
          </div>
          <div className="row">
            <span />
            <span className="row-label">episodeId</span>
            <span className="row-value">
              <TextField value={String(t.episodeId || '')} placeholder="ep 后面的数字" onCommit={(v) => set({ ...t, episodeId: Number(v.replace(/\D/g, '')) || 0 })} />
            </span>
          </div>
          <div className="row">
            <span />
            <span className="row-label">起播时间</span>
            <span className="row-value">
              <TimeField value={t.time} onCommit={(v) => set({ ...t, time: v })} />
            </span>
          </div>
        </>
      )}
    </Sec>
  );
}

// ---------------------------------------------------------------------------
// SVG 导入（图形图层）
// ---------------------------------------------------------------------------

function applyShapeProps(l: Layer, s: SvgShape, viewBox: string) {
  l.props.d.v = s.d;
  if (viewBox) l.props.viewBox.v = viewBox;
  if (s.fill !== null) {
    l.props.fillColor.v = s.fill;
    l.props.fillAlpha.v = Math.round(s.fillAlpha * 1000) / 1000;
  } else l.props.fillAlpha.v = 0;
  if (s.stroke !== null && s.strokeWidth > 0) {
    l.props.borderColor.v = s.stroke;
    l.props.borderWidth.v = s.strokeWidth;
    l.props.borderAlpha.v = Math.round(s.strokeAlpha * 1000) / 1000;
  } else l.props.borderWidth.v = 0;
}

export async function importSvgFile(file: File, into?: Layer) {
  let parsed;
  try {
    parsed = parseSvg(await file.text());
  } catch (e) {
    toast(String((e as Error).message), 'error');
    return;
  }
  for (const w of parsed.warnings) toast(w, 'warn');
  const s = getState();
  const target = into ? locateLayer(s.project, into.id) : null;
  if (into && (!target || target.dm.locked || target.layer.locked || !s.selLayers.includes(into.id))) {
    toast('图层已切换或锁定，请重新选择导入目标', 'warn');
    return;
  }
  const base = target?.layer ?? null;
  const stem = file.name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '') || 'svg';
  if (base && parsed.shapes.length === 1) {
    updateProject((d) => {
      const l = d.danmakus.flatMap((x) => x.layers).find((x) => x.id === base.id) as Layer | undefined;
      if (l) applyShapeProps(l, parsed.shapes[0], parsed.viewBox);
    });
    toast('已导入 SVG 图形', 'ok');
    return;
  }
  // 每个图形一个图层，位置/宽度/viewBox 相同即可叠在一起（路径叠加）
  const make = (inPoint: number, outPoint: number, pos: Vec2, width: number, existing: Layer[]) => {
    const created: Layer[] = [];
    parsed.shapes.forEach((shape, i) => {
      const l = createLayer('path', [...existing, ...created], outPoint, {
        inPoint,
        outPoint,
        props: { position: [pos[0], pos[1]], width },
      });
      l.name = `${stem}_${i + 1}`;
      l.note = `${file.name} #${i + 1}`;
      applyShapeProps(l, shape, parsed.viewBox);
      created.push(l);
    });
    // 文件里靠后的图形画在上层：时间轴上要放在前面
    return created.reverse();
  };
  if (base) {
    // 替换选中的图形图层：放进它所在的弹幕，沿用它的位置、宽度和入出点
    const r = locateLayer(s.project, base.id);
    if (!r) return;
    const pos = valueAt(base.props.position, PROPS.path[0], Math.max(0, s.time - r.dm.start)) as Vec2;
    const created = make(base.inPoint, base.outPoint, pos, Number(base.props.width.v) || 20, r.dm.layers);
    if (!insertLayers(created)) return;
    deleteLayers([base.id]);
    toast(`已从 ${file.name} 导入 ${created.length} 个图形图层`, 'ok');
    return;
  }
  // 从工具栏/拖进窗口导入：单独成一条弹幕（拆得很细的 SVG 图层多，收起来不占地方）
  const created = make(0, 5000, [40, 30], 20, []);
  addDanmaku({ name: stem, layers: created });
  toast(`已导入为新弹幕“${stem}”（${created.length} 个图形图层，出现时间 ${s.time}ms）`, 'ok');
}

// ---------------------------------------------------------------------------
// 面板
// ---------------------------------------------------------------------------

function LockNotice({ dm, layer }: { dm: Danmaku; layer?: Layer }) {
  if (!dm.locked && !layer?.locked) return null;
  return (
    <div className="lock-note">
      <Icon name="lock" size={16} />{dm.locked ? '整条弹幕已锁定' : '当前图层已锁定'}
      <button className="btn small solid" onClick={() => {
        if (dm.locked) updateDanmaku(dm.id, { locked: false });
        else if (layer) updateLayer(layer.id, { locked: false });
      }}>解锁</button>
    </div>
  );
}

function TimeNotice({ start, end }: { start: number; end: number }) {
  const outside = useStudio((s) => !s.playing && (s.time < start || s.time >= end));
  if (!outside || end <= start) return null;
  return <button className="time-note" onClick={() => setTime(start)}>
    <Icon name="clock" size={16} />当前时间不在选中范围内，跳至 {formatTime(start)}
  </button>;
}

function LayerInspector({ layer, dm }: { layer: Layer; dm: Danmaku }) {
  const layers = dm.layers;
  const start = dm.start;
  const svgInput = useRef<HTMLInputElement>(null);
  const specs = PROPS[layer.type];
  const primary = layer.isNull ? [] : layer.type === 'text' ? ['content', 'fontSize', 'color', 'fontFamily'] : layer.type === 'button' ? ['text', 'fontSize', 'textColor'] : [];
  const keySelected = useStudio((s) => s.selKeys.some((k) => k.layerId === layer.id));
  const sections: Section[] = [];
  for (const s of specs) if (!primary.includes(s.id) && !sections.includes(s.section)) sections.push(s.section);
  const parentOptions = layers.filter((l) => l.type === 'text' && l.id !== layer.id);

  return (
    <div className="insp">
      <LockNotice dm={dm} layer={layer} />
      <TimeNotice start={start + layer.inPoint} end={start + layer.outPoint} />
      <fieldset className="edit-fields" disabled={dm.locked || layer.locked}>
        <div className="insp-head">
          <span className="type-dot" style={{ background: LAYER_COLOR(layer) }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <TextField value={layer.name} validate={(v) => nameError(v, layers, layer.id)} onCommit={(v) => renameLayer(layer.id, v)} />
          </div>
          <span className="muted" title={`所在弹幕：${dm.name}（出现时间 ${dm.start}ms）`}>
            {layer.isNull ? '空对象' : LAYER_TYPE_LABEL[layer.type]} · {dm.name}
          </span>
          <button className="btn icon" title="复制图层（Ctrl+D）" onClick={() => duplicateLayers([layer.id])}>
            <Icon name="duplicate" />
          </button>
          <button className="btn icon danger" title="删除图层（Delete）" onClick={() => deleteLayers([layer.id])}>
            <Icon name="trash" />
          </button>
        </div>

        {keySelected && <KeyframeSection layer={layer} start={start} />}
        {!!primary.length && (
          <div className="main-content">
            {primary.map((id) => <PropRow key={id} layer={layer} spec={specs.find((spec) => spec.id === id)!} start={start} />)}
          </div>
        )}
        <Sec id="motion" title="快捷动效" defaultOpen={false} extra={<span className="muted"><Icon name="wand" size={13} /> 入场 / 退场</span>}>
          <MotionTools />
        </Sec>
        {!keySelected && <KeyframeSection layer={layer} start={start} />}

        <Sec id="layer" title="时间与层级" defaultOpen={false} extra={<span className="muted">{formatTime(start + layer.inPoint)} – {formatTime(start + layer.outPoint)}</span>}>
          <div className="row">
            <span />
            <span className="row-label">备注</span>
            <span className="row-value">
              <TextField value={layer.note} mono={false} placeholder="只在编辑器里显示" onCommit={(v) => updateLayer(layer.id, { note: v })} />
            </span>
          </div>
          <div className="row">
            <span />
            <span className="row-label" title="入点之前不显示（自动生成隐藏代码）；视频时间">
              入点
            </span>
            <span className="row-value">
              <TimeField value={start + layer.inPoint} title="视频时间；不能早于这条弹幕的出现时间" onCommit={(v) => setInOutAbs(layer.id, v, null)} />
              <button className="btn small" title="设为当前时间（Alt+[）" onClick={() => setInOutAbs(layer.id, getState().time, null)}>
                当前
              </button>
            </span>
          </div>
          <div className="row">
            <span />
            <span className="row-label" title="消失的时间（视频时间）；生成代码时用 set 链的时长实现，不写 duration">
              出点
            </span>
            <span className="row-value">
              <TimeField value={start + layer.outPoint} title="视频时间" onCommit={(v) => setInOutAbs(layer.id, null, v)} />
              <button className="btn small" title="设为当前时间（Alt+]）" onClick={() => setInOutAbs(layer.id, null, getState().time)}>
                当前
              </button>
            </span>
          </div>
          <div className="row">
            <span />
            <span className="row-label">持续</span>
            <span className="row-value muted">{formatSec(layer.outPoint - layer.inPoint)}</span>
          </div>
          <div className="row">
            <span />
            <span className="row-label">父级</span>
            <span className="row-value">
              <select
                className="sel"
                value={layer.parentId ?? ''}
                onChange={(e) => {
              e.currentTarget.blur();
                  const pid = e.target.value || null;
                  setParent(layer.id, pid, positionForReparent(layer.id, pid) ?? undefined);
                }}
              >
                <option value="">无</option>
                {parentOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.isNull ? '（空对象）' : ''}
                  </option>
                ))}
              </select>
            </span>
          </div>
          {layer.parentId && (
            <div className="row-hint">子级的缩放、旋转、透明度会叠加父级；位置是相对父级文字框的百分比；父级出点后子级一起消失。</div>
          )}
          <div className="row">
            <span />
            <span className="row-label">选项</span>
            <span className="row-value" style={{ gap: 12 }}>
              <Check checked={layer.enabled} onChange={(v) => updateLayer(layer.id, { enabled: v })} label="显示" />
              <Check checked={layer.locked} onChange={(v) => updateLayer(layer.id, { locked: v })} label="锁定" />
              {layer.type === 'text' && <Check checked={layer.isNull} onChange={(v) => updateLayer(layer.id, { isNull: v })} label="空对象" />}
            </span>
          </div>
        </Sec>

        {sections.map((sec) => (
          <Sec
            key={sec}
            id={'sec-' + sec}
            title={SECTION_LABEL[sec]}
            extra={
              sec === 'path' ? (
                <span
                  className="btn small solid"
                  role="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    svgInput.current?.click();
                  }}
                >
                  <Icon name="upload" />
                  导入 SVG
                </span>
              ) : undefined
            }
          >
            {sec === 'transform' && <CenterTools />}
            {specs
              .filter((s) => s.section === sec && !primary.includes(s.id))
              .map((s) => (
                <PropRow key={s.id} layer={layer} spec={s} start={start} />
              ))}
          </Sec>
        ))}
        {layer.type === 'button' && <TargetEditor layer={layer} />}
        <input
          ref={svgInput}
          type="file"
          accept=".svg,image/svg+xml"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) importSvgFile(f, layer);
            e.target.value = '';
          }}
        />
      </fieldset>
    </div>
  );
}

function DanmakuInspector({ dm, index }: { dm: Danmaku; index: number }) {
  const project = useStudio((s) => s.project);
  const c = compiledFor(project, dm);
  const len = danmakuLength(dm);
  const problems = c.result.diagnostics.filter((d) => d.level !== 'info').length + (c.parsed.ok ? 0 : 1);
  return (
    <div className="insp">
      <LockNotice dm={dm} />
      <TimeNotice start={dm.start} end={dm.start + len} />
      <fieldset className="edit-fields" disabled={dm.locked}>
        <div className="insp-head">
          <span className="dm-swatch" style={{ background: DANMAKU_COLOR(index), flex: 'none' }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <TextField value={dm.name} mono={false} onCommit={(v) => v.trim() && updateDanmaku(dm.id, { name: v.trim() })} />
          </div>
          <span className="muted">弹幕</span>
          <button className="btn icon" title="复制这条弹幕" onClick={() => duplicateDanmaku(dm.id)}>
            <Icon name="duplicate" />
          </button>
          <button className="btn icon danger" title="删除这条弹幕（Delete）" onClick={() => deleteDanmakus([dm.id])}>
            <Icon name="trash" />
          </button>
        </div>
        <Sec id="danmaku" title="弹幕">
          <div className="row">
            <span />
            <span className="row-label" title="B 站 BAS 发送页面的「弹幕出现时间」">
              出现时间
            </span>
            <span className="row-value">
              <MsField value={dm.start} width={110} onCommit={(v) => setDanmakuStart(dm.id, v)} />
              <span className="muted">ms</span>
              <button className="btn small" title="设为时间指针所在的时刻" onClick={() => setDanmakuStart(dm.id, getState().time)}>
                当前
              </button>
            </span>
          </div>
          <div className="row-hint">= {formatTime(dm.start)}。改出现时间会让整条弹幕连同全部图层一起移动。</div>
          <div className="row">
            <span />
            <span className="row-label">持续</span>
            <span className="row-value muted">
              {formatSec(len)}（到 {formatTime(dm.start + len)}）
            </span>
          </div>
          <div className="row">
            <span />
            <span className="row-label">内容</span>
            <span className="row-value muted">
              {dm.layers.length} 个图层 · {(c.result.stats.bytes / 1024).toFixed(1)}KB{problems ? ` · ${problems} 个问题` : ''}
            </span>
          </div>
          <div className="row">
            <span />
            <span className="row-label">选项</span>
            <span className="row-value" style={{ gap: 12 }}>
              <Check checked={dm.enabled} onChange={(v) => updateDanmaku(dm.id, { enabled: v })} label="预览和导出" />
              <Check checked={dm.locked} onChange={(v) => updateDanmaku(dm.id, { locked: v })} label="锁定" />
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '8px 0 2px 22px' }}>
            <button className="btn primary small" onClick={() => copyDanmakuCode(dm.id)}>
              <Icon name="copy" />
              复制这条弹幕的代码
            </button>
            <button className="btn solid small" onClick={() => setState({ rightTab: 'code' })}>
              <Icon name="code" />
              看代码
            </button>
          </div>
        </Sec>
        <Sec id="danmaku-add" title="添加图层">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '2px 0 4px 22px' }}>
            <button className="btn solid small" onClick={() => editText()}>
              <Icon name="text" />
              文本
            </button>
            <button className="btn solid small" onClick={() => addLayer('text', { isNull: true })}>
              <Icon name="nullObj" />
              空对象
            </button>
            <button className="btn solid small" onClick={() => addLayer('path')}>
              <Icon name="shape" />
              图形
            </button>
            <button className="btn solid small" onClick={() => addLayer('button')}>
              <Icon name="button" />
              按钮
            </button>
          </div>
          <div className="row-hint" style={{ marginLeft: 22 }}>
            新图层从时间指针处开始，最早从这条弹幕出现时开始。越晚出现的弹幕越靠上。
          </div>
        </Sec>
      </fieldset>
    </div>
  );
}

export function Inspector() {
  const selLayers = useStudio((s) => s.selLayers);
  const selDanmaku = useStudio((s) => s.selDanmaku);
  const project = useStudio((s) => s.project);
  const sel = selLayers.map((id) => locateLayer(project, id)).filter((x): x is { dm: Danmaku; layer: Layer } => !!x);
  useLayoutEffect(() => {
    const body = document.querySelector('.side-body');
    if (body) body.scrollTop = 0;
  }, [selDanmaku, selLayers[0], selLayers.length]);
  // key：切换图层时重建面板，避免输入框里还没提交的内容在失焦时写到新选中的图层上
  if (sel.length === 1) return <LayerInspector key={sel[0].layer.id} layer={sel[0].layer} dm={sel[0].dm} />;
  if (sel.length > 1) {
    return (
      <div className="insp">
        <div className="insp-head">
          <b>已选 {sel.length} 层</b>
          <span className="spacer" />
          <button className="btn solid" onClick={() => duplicateLayers(selLayers)}>
            <Icon name="duplicate" />
            复制
          </button>
          <button className="btn solid danger" onClick={() => deleteLayers(selLayers)}>
            <Icon name="trash" />
            删除
          </button>
        </div>
        <Sec id="group-place" title="整体移动">
          <CenterTools />
          <div className="row-hint">拖动画面中的选区或按方向键一起移动。居中时保留相对间距，跳过不可见和锁定图层。</div>
        </Sec>
        <Sec id="group-motion" title="批量动效"><MotionTools /></Sec>
      </div>
    );
  }
  const di = project.danmakus.findIndex((d) => d.id === selDanmaku);
  if (di >= 0) return <DanmakuInspector key={project.danmakus[di].id} dm={project.danmakus[di]} index={di} />;
  return (
    <div className="insp-empty">
      选中一条弹幕或一个图层查看属性
      <br />
      <span className="muted">
        码表 <Icon name="stopwatch" size={12} /> 打开后，修改数值会在当前时间记录关键帧，
        <br />
        和 AE 一样；时间轴上右键关键帧可改缓动。
      </span>
    </div>
  );
}
