export interface Cue {
  start: number;
  end: number;
  text: string;
}

function valid(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(label + ' 时间无效');
  return value;
}

const clean = (s: string) => s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();

function ms(h: string, m: string, s: string, fraction: string | undefined, label: string) {
  if (+s > 59 || (h && +m > 59)) throw new Error(label + ' 的分秒超出范围');
  return valid(((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number((fraction ?? '').padEnd(3, '0')), label);
}

function shift(cues: Cue[], delta: number) {
  if (!cues.length) throw new Error('没有找到带时间的字幕');
  return cues.map((c, i) => {
    const label = '第 ' + (i + 1) + ' 条';
    const start = valid(c.start + delta, label + '，请检查时间和偏移量');
    const end = valid(c.end + delta, label);
    if (end <= start) throw new Error(label + ' 的结束时间必须晚于开始时间');
    return { start, end, text: c.text };
  }).sort((a, b) => a.start - b.start);
}

/** LRC 同行多个时间戳会重复出现，同一时间多行合为双语字幕。空行时间戳只用来截断上一条。 */
export function parseLrc(source: string, delay = 0, lastDuration = 3000): Cue[] {
  const groups = new Map<number, string[]>();
  let offset = 0;
  const lines = clean(source).split('\n');
  for (const [index, raw] of lines.entries()) {
    let line = raw.trim();
    if (!line) continue;
    const meta = line.match(/^\[([a-z][\w-]*):(.*)\]$/i);
    if (meta) {
      if (meta[1].toLowerCase() === 'offset') {
        if (!/^[+-]?\d+$/.test(meta[2].trim())) throw new Error('LRC 的 offset 应为整数毫秒');
        offset = Number(meta[2]);
      }
      continue;
    }
    const label = 'LRC 第 ' + (index + 1) + ' 行';
    const stamps: number[] = [];
    while (line.startsWith('[')) {
      const tag = line.match(/^\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]\s*/);
      if (!tag) throw new Error(label + ' 的时间标签无效');
      stamps.push(ms('', tag[1], tag[2], tag[3], label));
      line = line.slice(tag[0].length);
    }
    if (!stamps.length) throw new Error(label + ' 缺少 [分:秒.毫秒] 标签');
    const text = line.replace(/<\d+:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim();
    for (const start of new Set(stamps)) {
      if (!groups.has(start)) groups.set(start, []);
      if (text) groups.get(start)!.push(text);
    }
  }
  const times = [...groups.keys()].sort((a, b) => a - b);
  const cues: Cue[] = [];
  times.forEach((start, i) => {
    const text = groups.get(start)!.join('\n');
    if (text) cues.push({ start, end: times[i + 1] ?? start + lastDuration, text });
  });
  return shift(cues, delay - offset);
}

function srtTime(value: string, label: string) {
  const t = value.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[,.](\d{1,3}))?$/);
  if (!t) throw new Error(label + ' 的时间格式无效');
  return ms(t[1] ?? '', t[2], t[3], t[4], label);
}

/** SRT 保留分行与每一条的起止时间，仅取纯文本。 */
export function parseSrt(source: string, delay = 0): Cue[] {
  const cues: Cue[] = [];
  for (const [i, block] of clean(source).split(/\n[ \t]*\n+/).entries()) {
    const lines = block.trim().split('\n');
    if (/^\s*\d+\s*$/.test(lines[0])) lines.shift();
    const span = lines.shift()?.trim().match(/^(\S+)\s*-->\s*(\S+)(?:\s+.*)?$/);
    const label = 'SRT 第 ' + (i + 1) + ' 条';
    if (!span || lines.some((line) => /\d\s*-->\s*\d/.test(line))) throw new Error(label + ' 的时间行无效，请用空行分隔字幕');
    const text = lines.join('\n').replace(/<\/?(?:b|i|u|font)(?:\s[^<>]*)?>/gi, '').trim();
    if (!text) throw new Error(label + ' 没有正文');
    cues.push({ start: srtTime(span[1], label), end: srtTime(span[2], label), text });
  }
  return shift(cues, delay);
}
