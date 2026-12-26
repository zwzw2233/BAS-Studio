import type { PropSpec } from '../model/props';
import type { PropValue, Vec2 } from '../model/types';

/** 数字转 BAS 字面量：按位数四舍五入、去掉多余的 0，绝不输出科学计数法 */
export function fmtNum(v: number, digits: number): string {
  if (!Number.isFinite(v)) v = 0;
  const f = 10 ** digits;
  let r = Math.round(v * f) / f;
  if (Object.is(r, -0) || Math.abs(r) < 0.5 / f) r = 0;
  let s = r.toFixed(digits);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

export function fmtColor(v: number): string {
  return '0x' + ((v >>> 0) & 0xffffff).toString(16).padStart(6, '0');
}

/** 时间（毫秒）转 BAS 时间字面量，取 "1.5s" 与 "1500ms" 中较短者 */
export function fmtTime(ms: number): string {
  const v = Math.max(0, Math.round(ms));
  if (v % 1000 === 0) return `${v / 1000}s`;
  const s = `${fmtNum(v / 1000, 3)}s`;
  const m = `${v}ms`;
  return m.length < s.length ? m : s;
}

/** 字符串转 BAS 字面量：只能用双引号；换行写成 \n */
export function fmtString(s: string): string {
  const body = s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r\n?/g, '\n')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
  return `"${body}"`;
}

/** 一个属性值输出成 [属性名, 字面量] 列表（二维值会拆成两个） */
export function fmtProp(spec: PropSpec, v: PropValue): [string, string][] {
  switch (spec.kind) {
    case 'vec2percent': {
      const a = v as Vec2;
      return [
        [spec.bas[0], fmtNum(a[0], spec.digits) + '%'],
        [spec.bas[1], fmtNum(a[1], spec.digits) + '%'],
      ];
    }
    case 'vec2': {
      const a = v as Vec2;
      return [
        [spec.bas[0], fmtNum(a[0], spec.digits)],
        [spec.bas[1], fmtNum(a[1], spec.digits)],
      ];
    }
    case 'percent':
      return [[spec.bas[0], fmtNum(v as number, spec.digits) + '%']];
    case 'number':
      return [[spec.bas[0], fmtNum(v as number, spec.digits)]];
    case 'bool':
      return [[spec.bas[0], v ? '1' : '0']];
    case 'color':
      return [[spec.bas[0], fmtColor(v as number)]];
    case 'string':
    case 'text':
    case 'font':
      return [[spec.bas[0], fmtString(String(v))]];
  }
}

/** UTF-8 字节数（弹幕大小限制按字节计） */
export function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}
