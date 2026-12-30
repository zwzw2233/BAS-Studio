import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { fmtNum } from '../bas/format';
import { formatSec, formatTime, parseKeyTimeInput, parseMsInput, parseTimeInput } from '../model/time';
import { endMerge } from '../store/store';
import { Icon } from './icons';

let gestureSeq = 0;
export const newGesture = (p: string) => `${p}#${++gestureSeq}`;

/**
 * 输入框卸载时（例如切换了选中的图层）把还没提交的内容提交掉。
 * 浏览器移除获得焦点的元素时不一定触发 blur，不处理的话输入会丢；
 * 用组件自己的 props 提交，所以只会写到原来那个对象上。
 */
function useCommitOnUnmount(commit: () => void) {
  const ref = useRef(commit);
  ref.current = commit;
  useEffect(() => () => ref.current(), []);
}

/** 可同步读取的草稿（提交时立刻清空，避免 blur 与卸载重复提交） */
function useDraft<T>(init: T): [T, (v: T) => void, { current: T }] {
  const [v, setV] = useState(init);
  const ref = useRef(init);
  const set = (x: T) => {
    ref.current = x;
    setV(x);
  };
  return [v, set, ref];
}

// ---------------------------------------------------------------------------
// 数值：左右拖动改值（AE 风格），单击进入输入
// ---------------------------------------------------------------------------

export interface NumberFieldProps {
  value: number;
  onChange: (v: number, merge: string) => void;
  step?: number;
  min?: number;
  max?: number;
  digits?: number;
  unit?: string;
  title?: string;
  disabled?: boolean;
}

export function NumberField({ value, onChange, step = 1, min, max, digits = 3, unit, title, disabled }: NumberFieldProps) {
  const [editing, setEditing, editingRef] = useDraft(false);
  const [draft, setDraft, draftRef] = useDraft('');
  const drag = useRef<{ x: number; v: number; moved: boolean; key: string } | null>(null);
  const clampV = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const shown = fmtNum(value, digits);

  const commitDraft = () => {
    if (!editingRef.current) return;
    setEditing(false);
    const expr = draftRef.current.trim();
    let v = Number(expr);
    // 支持 "+=10" / "*2" 这类相对输入
    const rel = expr.match(/^([+\-*/])=?\s*(-?\d+(?:\.\d+)?)$/);
    if (rel && !/^-?\d/.test(expr)) {
      const n = Number(rel[2]);
      v = rel[1] === '+' ? value + n : rel[1] === '-' ? value - n : rel[1] === '*' ? value * n : n ? value / n : value;
    }
    if (expr !== '' && Number.isFinite(v)) {
      onChange(clampV(v), newGesture('num'));
      endMerge();
    }
  };
  useCommitOnUnmount(commitDraft);

  if (editing) {
    return (
      <span className="num">
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitDraft();
            if (e.key === 'Escape') setEditing(false);
            e.stopPropagation();
          }}
        />
        {unit && <span className="unit">{unit}</span>}
      </span>
    );
  }
  return (
    <span className="num" title={title}>
      <span
        className="scrub"
        style={disabled ? { cursor: 'default', opacity: 0.5 } : undefined}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, v: value, moved: false, key: newGesture('scrub') };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          if (!d.moved && Math.abs(dx) < 3) return;
          d.moved = true;
          const mul = e.shiftKey ? 10 : e.ctrlKey || e.altKey ? 0.1 : 1;
          onChange(clampV(d.v + dx * step * mul), d.key);
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (!d) return;
          if (d.moved) endMerge();
          else {
            setDraft(shown);
            setEditing(true);
          }
        }}
      >
        {shown}
      </span>
      {unit && <span className="unit">{unit}</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// 颜色
// ---------------------------------------------------------------------------

export const hex6 = (v: number) => '#' + ((v >>> 0) & 0xffffff).toString(16).padStart(6, '0');

export function ColorField({ value, onChange }: { value: number; onChange: (v: number, merge: string) => void }) {
  const [draft, setDraft, draftRef] = useDraft<string | null>(null);
  const key = useRef(newGesture('color'));
  useCommitOnUnmount(() => draftRef.current !== null && commit(draftRef.current));
  const commit = (s: string) => {
    draftRef.current = null;
    const m = s.trim().replace(/^#|^0x/i, '');
    if (/^[0-9a-f]{6}$/i.test(m)) onChange(parseInt(m, 16), newGesture('color'));
    else if (/^[0-9a-f]{3}$/i.test(m)) onChange(parseInt(m.split('').map((c) => c + c).join(''), 16), newGesture('color'));
    setDraft(null);
  };
  return (
    <span className="color-field">
      <span className="swatch" style={{ background: hex6(value) }}>
        <input
          type="color"
          value={hex6(value)}
          onFocus={() => (key.current = newGesture('color'))}
          onChange={(e) => onChange(parseInt(e.target.value.slice(1), 16), key.current)}
          onBlur={() => endMerge()}
        />
      </span>
      <input
        className="txt"
        value={draft ?? '0x' + hex6(value).slice(1)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== null && commit(draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
          if (e.key === 'Escape') setDraft(null);
          e.stopPropagation();
        }}
      />
    </span>
  );
}

// ---------------------------------------------------------------------------
// 文本 / 时间
// ---------------------------------------------------------------------------

export function TextField({
  value,
  onCommit,
  validate,
  placeholder,
  mono = true,
  list,
}: {
  value: string;
  onCommit: (v: string) => void;
  validate?: (v: string) => string | null;
  placeholder?: string;
  mono?: boolean;
  list?: string;
}) {
  const [draft, setDraft, draftRef] = useDraft<string | null>(null);
  const err = draft !== null && validate ? validate(draft) : null;
  const commit = () => {
    const d = draftRef.current;
    if (d === null) return;
    setDraft(null);
    if (!(validate && validate(d)) && d !== value) onCommit(d);
  };
  useCommitOnUnmount(commit);
  return (
    <>
      <input
        className={'txt' + (err ? ' invalid' : '')}
        style={mono ? undefined : { fontFamily: 'var(--ui)' }}
        value={draft ?? value}
        placeholder={placeholder}
        list={list}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setDraft(null);
          e.stopPropagation();
        }}
        title={err ?? undefined}
      />
      {err && <div className="field-err">{err}</div>}
    </>
  );
}

export function TextArea({
  value,
  onChange,
  mono,
  rows = 3,
}: {
  value: string;
  onChange: (v: string, merge: string) => void;
  mono?: boolean;
  rows?: number;
}) {
  const key = useRef(newGesture('area'));
  return (
    <textarea
      className={'area' + (mono ? ' mono' : '')}
      rows={rows}
      value={value}
      spellCheck={false}
      onFocus={() => (key.current = newGesture('area'))}
      onChange={(e) => onChange(e.target.value, key.current)}
      onBlur={() => endMerge()}
      onKeyDown={(e) => {
        if (!e.nativeEvent.isComposing && (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey)))) e.currentTarget.blur();
        e.stopPropagation();
      }}
    />
  );
}

export function TimeField({ value, onCommit, title }: { value: number; onCommit: (ms: number) => void; title?: string }) {
  const [draft, setDraft, draftRef] = useDraft<string | null>(null);
  const commit = () => {
    const d = draftRef.current;
    if (d === null) return;
    setDraft(null);
    const v = parseTimeInput(d);
    if (v !== null && v !== value) onCommit(v);
  };
  useCommitOnUnmount(commit);
  return (
    <input
      className="txt"
      title={title ?? '可输入 1.5 / 1500ms / 0:01.5'}
      value={draft ?? formatSec(value)}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setDraft(null);
        e.stopPropagation();
      }}
    />
  );
}

/** 毫秒输入（与 B 站 BAS 发送页面的「弹幕出现时间」一致）：纯数字按毫秒，也接受 1:23.456 / 83.5s */
export function MsField({ value, onCommit, width = 96, title, relative = false }: { value: number; onCommit: (ms: number) => void; width?: number; title?: string; relative?: boolean }) {
  const [draft, setDraft, draftRef] = useDraft<string | null>(null);
  const parse = (text: string) => relative ? parseKeyTimeInput(text, value) : parseMsInput(text);
  const bad = draft !== null && parse(draft) === null;
  const commit = () => {
    const d = draftRef.current;
    if (d === null) return;
    setDraft(null);
    const v = parse(d);
    if (v !== null && v !== value) onCommit(v);
  };
  useCommitOnUnmount(commit);
  return (
    <input
      className={'txt' + (bad ? ' invalid' : '')}
      style={{ width, flex: 'none' }}
      inputMode={relative ? 'text' : 'numeric'}
      aria-label={title}
      title={(title ? `${title}。` : '') + `= ${formatTime(value)}；可直接输入毫秒，也可以写 1:23.456`}
      value={draft ?? String(Math.round(value))}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setDraft(null);
        if (relative && (e.key === 'Enter' || e.key === 'Escape')) e.currentTarget.blur();
        e.stopPropagation();
      }}
    />
  );
}

export function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

// ---------------------------------------------------------------------------
// 下拉菜单 / 右键菜单
// ---------------------------------------------------------------------------

export interface MenuEntry {
  label?: ReactNode;
  kbd?: string;
  onClick?: () => void;
  disabled?: boolean;
  sep?: boolean;
  heading?: string;
}

export function MenuPopup({ x, y, items, onClose }: { x: number; y: number; items: MenuEntry[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    setPos({
      x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
    });
  }, [x, y]);
  useEffect(() => {
    const close = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      onClose();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // 只关菜单，不要让 App 的 Esc（清空选择）也收到
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  return createPortal(
    <div ref={ref} className="menu" style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Tab') { onClose(); return; }
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const options = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        const i = options.findIndex((item) => item === document.activeElement);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : i + (e.key === 'ArrowUp' ? -1 : 1);
        options[(next + options.length) % options.length]?.focus();
      }}>
      {items.map((it, i) =>
        it.sep ? (
          <div key={i} className="menu-sep" />
        ) : it.heading ? (
          <div key={i} className="menu-label">
            {it.heading}
          </div>
        ) : (
          <button
            key={i}
            className="menu-item"
            disabled={it.disabled}
            onClick={() => {
              onClose();
              it.onClick?.();
            }}
          >
            {it.label}
            {it.kbd && <span className="kbd">{it.kbd}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}

export function useMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null);
  const node = menu ? <MenuPopup {...menu} onClose={() => setMenu(null)} /> : null;
  return { open: (x: number, y: number, items: MenuEntry[]) => setMenu({ x, y, items }), node };
}

export function MenuButton({ label, icon, items, title }: { label?: ReactNode; icon?: string; items: () => MenuEntry[]; title?: string }) {
  const { open, node } = useMenu();
  return (
    <>
      <button
        className={'btn' + (label ? '' : ' icon')}
        aria-expanded={!!node}
        title={title}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          open(r.left, r.bottom + 4, items());
        }}
      >
        {icon && <Icon name={icon} />}
        {label}
        {label && <Icon name="chevronDown" size={10} />}
      </button>
      {node}
    </>
  );
}

// ---------------------------------------------------------------------------
// 对话框
// ---------------------------------------------------------------------------

export function Modal({
  title,
  dismissOutside = true,
  onClose,
  children,
  footer,
  width,
}: {
  title: ReactNode;
  dismissOutside?: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const titleId = useId();
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const previouslyFocused = document.activeElement;
    const modal = body.current!;
    if (!modal.contains(previouslyFocused)) modal.focus({ preventScroll: true });
    return () => {
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Tab' && body.current) {
        const items = Array.from(body.current.querySelectorAll<HTMLElement>('button, input, textarea, select, [tabindex="0"]'))
          .filter((el) => !el.matches(':disabled') && el.getClientRects().length);
        const first = items[0];
        const last = items[items.length - 1];
        if (first && (document.activeElement === body.current || document.activeElement === (e.shiftKey ? first : last))) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  return createPortal(
    <div className="modal-back" onPointerDown={(e) => dismissOutside && e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="modal" ref={body} tabIndex={-1} style={width ? { width: `min(${width}px, calc(100vw - 40px))` } : undefined} onKeyDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span id={titleId}>{title}</span>
          <span className="spacer" />
          <button className="btn icon" onClick={onClose} title="关闭">
            <Icon name="close" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
