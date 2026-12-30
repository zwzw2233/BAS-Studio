import { createDanmaku, createLayer, danmakuLength } from '../model/project';
import { parseLrc, parseSrt } from '../model/subtitles';
import { formatTime } from '../model/time';
import type { CompSettings, Danmaku } from '../model/types';
import { parseBas, pretreat } from './engine';
import { importFromDm } from './import';

export type SourceKind = 'bas' | 'collection' | 'lrc' | 'srt';
export interface Batch {
  items: Danmaku[];
  warnings: string[];
}
export interface SubtitleStyle {
  y: number;
  fontSize: number;
  color: number;
  lastDuration: number;
}

export const defaultStyle: SubtitleStyle = { y: 85, fontSize: 3.6, color: 0xffffff, lastDuration: 3000 };

// 兼容之前「全部导出」的纯文本格式。以完整注释行分段，不会误切正文里的等号。
const header = /^[ \t]*\/\/[ \t]*=====[ \t]*(.*?)[ \t]*·[ \t]*出现时间[ \t]*(\d+)ms[ \t]*[（(][\d:.]+[）)][ \t]*=====[ \t]*$/m;

export function detectSource(src: string): SourceKind {
  const s = src.trimStart();
  if (header.test(s)) return 'collection';
  if (/^(?:\d+\s+)?(?:\d+:)?\d+:\d{2}(?:[,.]\d+)?\s*-->/.test(s)) return 'srt';
  if (/^\[(?:\d+:\d{1,2}|[a-z][\w-]*:)/i.test(s)) return 'lrc';
  return 'bas';
}

export function collectionText(items: { dm: Danmaku; code: string }[]) {
  return items.map(({ dm, code }) => {
    const name = dm.name.replace(/[\n\r\u2028\u2029]+/g, ' ');
    return '// ===== ' + name + ' · 出现时间 ' + dm.start + 'ms（' + formatTime(dm.start) + '）=====\n' + code;
  }).join('\n\n');
}

export function parseSingle(src: string, comp: CompSettings) {
  if (!src.trim()) throw new Error('请先粘贴代码');
  const result = parseBas(src);
  if (!result.ok) throw new Error(result.error.message);
  const out = importFromDm(pretreat(result.dm), { width: comp.width, height: comp.height });
  if (!out.layers.length) throw new Error('代码里没有可导入的对象');
  return out;
}

function parseCollection(src: string, comp: CompSettings, delay: number): Batch {
  const source = src.trim().replace(/\r\n?/g, '\n');
  const tags = Array.from(source.matchAll(new RegExp(header.source, 'gm')));
  if (!tags.length || tags[0].index !== 0) throw new Error('请使用「全部导出」生成的文本，首行需要包含弹幕名和出现时间。');
  const warnings: string[] = [];
  const items = tags.map((tag, index) => {
    const label = '第 ' + (index + 1) + ' 条';
    const name = tag[1].trim() || '弹幕' + (index + 1);
    const code = source.slice(tag.index + tag[0].length, tags[index + 1]?.index).trim();
    const start = Number(tag[2]) + delay;
    if (!Number.isSafeInteger(start) || start < 0) throw new Error(label + ' 的出现时间无效');
    try {
      if (/^[ \t]*\/\/[ \t]*=====.*出现时间.*=====[ \t]*$/m.test(code)) throw new Error('后续分段标记格式错误');
      const out = parseSingle(code, comp);
      warnings.push(...out.warnings.map((w) => name + ' · ' + w));
      const dm = createDanmaku(name, start, out.layers);
      if (!Number.isSafeInteger(start + danmakuLength(dm))) throw new Error('时间超出范围');
      return dm;
    } catch (error) {
      throw new Error(label + '「' + name + '」' + (error as Error).message);
    }
  });
  return { items: items.sort((a, b) => a.start - b.start), warnings };
}

export function parseBatch(kind: Exclude<SourceKind, 'bas'>, src: string, comp: CompSettings, delay = 0, style = defaultStyle): Batch {
  if (!Number.isSafeInteger(delay)) throw new Error('平移量应为整数毫秒');
  if (kind === 'collection') return parseCollection(src, comp, delay);
  if (!(style.fontSize > 0 && style.fontSize <= 100)) throw new Error('请检查字幕字号');
  const cues = kind === 'lrc' ? parseLrc(src, delay, style.lastDuration) : parseSrt(src, delay);
  const items = cues.map(({ start, end, text }, index) => {
    const layer = createLayer('text', [], end - start, { props: {
      content: text, position: [50, style.y], fontSize: style.fontSize, color: style.color,
    } });
    return createDanmaku('字幕 ' + String(index + 1).padStart(2, '0'), start, [layer]);
  });
  const warnings: string[] = [];
  if (kind === 'srt' && items.some((dm, i) => i > 0 && dm.start < items[i - 1].start + danmakuLength(items[i - 1]))) {
    warnings.push('部分字幕时间重叠，导入后请检查它们的位置。');
  }
  return { items, warnings };
}

/** 恢复本工具单条导出时写入的注释。普通 BAS 仍使用当前时间指针。 */
export function singleHeader(src: string) {
  const match = src.trimStart().match(/^\/\/ (.*?) · 出现时间 (\d+)ms · BAS Studio 生成[ \t]*(?:\r?\n|$)/);
  if (match && Number.isSafeInteger(+match[2])) return { name: match[1], start: +match[2] };
  return null;
}

/** 文本文件优先按 UTF-8 解码，也接受带 BOM 的 UTF-16 和中文旧编码。 */
export async function readSource(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030', { fatal: true }).decode(bytes);
  }
}
