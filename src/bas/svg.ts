/**
 * 从 SVG 文件里提取 path 弹幕需要的数据：每个图形的 d、填充色、描边，以及 viewBox。
 * 基本图形（rect / circle / ellipse / line / polyline / polygon）会转换成路径。
 * 不支持 transform、渐变、滤镜等（BAS 的 path 只有单色填充与描边）。
 */

export interface SvgShape {
  d: string;
  fill: number | null;
  fillAlpha: number;
  stroke: number | null;
  strokeWidth: number;
  strokeAlpha: number;
}

export interface SvgImport {
  viewBox: string;
  shapes: SvgShape[];
  warnings: string[];
}

const NAMED: Record<string, number> = {
  black: 0x000000,
  white: 0xffffff,
  red: 0xff0000,
  green: 0x008000,
  lime: 0x00ff00,
  blue: 0x0000ff,
  yellow: 0xffff00,
  cyan: 0x00ffff,
  aqua: 0x00ffff,
  magenta: 0xff00ff,
  fuchsia: 0xff00ff,
  gray: 0x808080,
  grey: 0x808080,
  silver: 0xc0c0c0,
  maroon: 0x800000,
  olive: 0x808000,
  navy: 0x000080,
  purple: 0x800080,
  teal: 0x008080,
  orange: 0xffa500,
  pink: 0xffc0cb,
};

/** 解析颜色，返回 [颜色, 透明度]；none 返回 null */
export function parseColor(src: string | null | undefined): [number, number] | null | undefined {
  if (src == null) return undefined;
  const s = src.trim().toLowerCase();
  if (!s || s === 'inherit') return undefined;
  if (s === 'none' || s === 'transparent') return null;
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
    const rgb = parseInt(h.slice(0, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return [rgb, a];
  }
  m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    const ch = (p: string) => (p.endsWith('%') ? (parseFloat(p) * 255) / 100 : parseFloat(p));
    const [r, g, b] = parts.slice(0, 3).map((p) => Math.max(0, Math.min(255, Math.round(ch(p)))));
    const a = parts[3] !== undefined ? (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])) : 1;
    return [(r << 16) | (g << 8) | b, Number.isFinite(a) ? a : 1];
  }
  if (s in NAMED) return [NAMED[s], 1];
  return undefined;
}

const num = (v: string | null, d = 0) => {
  const n = parseFloat(v ?? '');
  return Number.isFinite(n) ? n : d;
};
const f = (n: number) => String(Math.round(n * 1000) / 1000);

function shapeToPath(el: Element): string | null {
  const tag = el.tagName.toLowerCase().replace(/^svg:/, '');
  switch (tag) {
    case 'path':
      return el.getAttribute('d');
    case 'rect': {
      const x = num(el.getAttribute('x'));
      const y = num(el.getAttribute('y'));
      const w = num(el.getAttribute('width'));
      const h = num(el.getAttribute('height'));
      if (w <= 0 || h <= 0) return null;
      let rx = num(el.getAttribute('rx'), NaN);
      let ry = num(el.getAttribute('ry'), NaN);
      if (Number.isNaN(rx)) rx = Number.isNaN(ry) ? 0 : ry;
      if (Number.isNaN(ry)) ry = rx;
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      if (rx <= 0 || ry <= 0) return `M${f(x)} ${f(y)}H${f(x + w)}V${f(y + h)}H${f(x)}Z`;
      return (
        `M${f(x + rx)} ${f(y)}H${f(x + w - rx)}A${f(rx)} ${f(ry)} 0 0 1 ${f(x + w)} ${f(y + ry)}` +
        `V${f(y + h - ry)}A${f(rx)} ${f(ry)} 0 0 1 ${f(x + w - rx)} ${f(y + h)}` +
        `H${f(x + rx)}A${f(rx)} ${f(ry)} 0 0 1 ${f(x)} ${f(y + h - ry)}` +
        `V${f(y + ry)}A${f(rx)} ${f(ry)} 0 0 1 ${f(x + rx)} ${f(y)}Z`
      );
    }
    case 'circle':
    case 'ellipse': {
      const cx = num(el.getAttribute('cx'));
      const cy = num(el.getAttribute('cy'));
      const rx = tag === 'circle' ? num(el.getAttribute('r')) : num(el.getAttribute('rx'));
      const ry = tag === 'circle' ? rx : num(el.getAttribute('ry'));
      if (rx <= 0 || ry <= 0) return null;
      return `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)}Z`;
    }
    case 'line':
      return `M${f(num(el.getAttribute('x1')))} ${f(num(el.getAttribute('y1')))}L${f(num(el.getAttribute('x2')))} ${f(num(el.getAttribute('y2')))}`;
    case 'polyline':
    case 'polygon': {
      const pts = (el.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
      if (pts.length < 4 || pts.some((n) => !Number.isFinite(n))) return null;
      let d = `M${f(pts[0])} ${f(pts[1])}`;
      for (let i = 2; i + 1 < pts.length; i += 2) d += `L${f(pts[i])} ${f(pts[i + 1])}`;
      return tag === 'polygon' ? d + 'Z' : d;
    }
  }
  return null;
}

/** 读取元素（含祖先 g）上的样式：style 属性优先于展示属性，就近优先 */
function styleOf(el: Element, prop: string): string | null {
  for (let e: Element | null = el; e && e.tagName.toLowerCase() !== 'svg'; e = e.parentElement) {
    const style = e.getAttribute('style');
    if (style) {
      const m = style.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i'));
      if (m) return m[1].trim();
    }
    const a = e.getAttribute(prop);
    if (a !== null) return a;
  }
  return null;
}

export function parseSvg(text: string): SvgImport {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) {
    throw new Error('不是有效的 SVG 文件');
  }
  const warnings: string[] = [];
  let viewBox = (root.getAttribute('viewBox') ?? '').trim().replace(/[\s,]+/g, ' ');
  if (!viewBox) {
    const w = num(root.getAttribute('width'), 0);
    const h = num(root.getAttribute('height'), 0);
    if (w > 0 && h > 0) viewBox = `0 0 ${f(w)} ${f(h)}`;
  }
  const shapes: SvgShape[] = [];
  let hasTransform = false;
  let skippedGradient = false;
  const all = root.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon');
  all.forEach((el) => {
    if (el.closest('defs,clipPath,mask,symbol,pattern,marker')) return;
    for (let e: Element | null = el; e && e !== root; e = e.parentElement) if (e.getAttribute('transform')) hasTransform = true;
    const d = shapeToPath(el)?.trim();
    if (!d) return;
    const fillRaw = styleOf(el, 'fill');
    if (fillRaw && /url\(/.test(fillRaw)) skippedGradient = true;
    const fill = fillRaw && /url\(/.test(fillRaw) ? ([0x888888, 1] as [number, number]) : parseColor(fillRaw);
    const stroke = parseColor(styleOf(el, 'stroke'));
    const opacity = num(styleOf(el, 'opacity'), 1);
    const fo = num(styleOf(el, 'fill-opacity'), 1);
    const so = num(styleOf(el, 'stroke-opacity'), 1);
    const sw = num(styleOf(el, 'stroke-width'), 1);
    const tag = el.tagName.toLowerCase();
    const isLine = tag === 'line' || tag === 'polyline';
    // SVG 默认填充黑色
    const fillC = fill === undefined ? (isLine ? null : ([0, 1] as [number, number])) : fill;
    shapes.push({
      d,
      fill: fillC ? fillC[0] : null,
      fillAlpha: fillC ? Math.max(0, Math.min(1, fillC[1] * fo * opacity)) : 0,
      stroke: stroke ? stroke[0] : null,
      strokeWidth: stroke ? sw : 0,
      strokeAlpha: stroke ? Math.max(0, Math.min(1, stroke[1] * so * opacity)) : 1,
    });
  });
  if (!shapes.length) throw new Error('SVG 里没有找到可用的图形');
  if (!viewBox) warnings.push('SVG 没有 viewBox，已不设置画布（图形将按原始坐标显示）');
  if (hasTransform) warnings.push('SVG 中有 transform，BAS 不支持，图形位置可能不对；建议在 Inkscape 中“另存为”或取消群组后再导入');
  if (skippedGradient) warnings.push('渐变/图案填充不支持，已用灰色代替');
  return { viewBox, shapes, warnings };
}
