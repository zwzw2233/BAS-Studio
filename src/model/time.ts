/** 0:01.500 形式 */
export function formatTime(ms: number, withMs = true): string {
  const neg = ms < 0;
  const v = Math.round(Math.abs(ms));
  const m = Math.floor(v / 60000);
  const s = Math.floor((v % 60000) / 1000);
  const r = v % 1000;
  const core = `${m}:${String(s).padStart(2, '0')}${withMs ? '.' + String(r).padStart(3, '0') : ''}`;
  return (neg ? '-' : '') + core;
}

/** 简短秒数显示：1.5s */
export function formatSec(ms: number): string {
  const s = Math.round(ms) / 1000;
  return `${Number(s.toFixed(3))}s`;
}

/**
 * 解析用户输入的时间：
 * "1.5" / "1.5s" → 1500，"1500ms" → 1500，"0:01.5" → 1500，"1:02:03" → 3723000，"2m30s" → 150000
 */
export function parseTimeInput(src: string): number | null {
  const s = src.trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s) * 1000);
  if (/^\d+(\.\d+)?ms$/.test(s)) return Math.round(parseFloat(s));
  if (/^(\d+(\.\d+)?h)?(\d+(\.\d+)?m(?!s))?(\d+(\.\d+)?s)?(\d+(\.\d+)?ms)?$/.test(s)) {
    let total = 0;
    const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
    let m: RegExpExecArray | null;
    let any = false;
    while ((m = re.exec(s))) {
      any = true;
      const v = parseFloat(m[1]);
      total += m[2] === 'h' ? v * 3600000 : m[2] === 'm' ? v * 60000 : m[2] === 's' ? v * 1000 : v;
    }
    return any ? Math.round(total) : null;
  }
  const parts = s.split(':');
  if (parts.length >= 2 && parts.length <= 3 && parts.every((p) => /^\d+(\.\d+)?$/.test(p))) {
    const nums = parts.map(parseFloat);
    const secs = nums.length === 3 ? nums[0] * 3600 + nums[1] * 60 + nums[2] : nums[0] * 60 + nums[1];
    return Math.round(secs * 1000);
  }
  return null;
}

/**
 * 解析"出现时间"输入：纯数字按毫秒（与 B 站 BAS 发送页面的「弹幕出现时间」一致），
 * 也接受 1:23.456 / 83.5s / 83456ms 这类写法。负数或无法识别返回 null。
 */
export function parseMsInput(src: string): number | null {
  const s = src.trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s));
  const v = parseTimeInput(s);
  return v === null || v < 0 ? null : v;
}

export function parseKeyTimeInput(src: string, current: number): number | null {
  const text = src.trim();
  const relative = /^[+-]/.test(text);
  const value = parseMsInput(relative ? text.slice(1) : text);
  if (value === null || !Number.isFinite(value)) return null;
  if (!relative) return value;
  return current + (text.startsWith('-') ? -value : value);
}
