import { compileDanmaku, type CompileResult } from '../bas/compile';
import { parseBas, type ParseResult } from '../bas/engine';
import type { Danmaku, ExportSettings, Project } from '../model/types';
import { useStudio } from './store';

export interface DmCompiled {
  result: CompileResult;
  parsed: ParseResult;
}

/**
 * 每条弹幕单独编译并缓存：工程是不可变数据，没改动的弹幕对象引用不变，
 * 所以改一条弹幕只会重新编译、解析这一条（大 SVG 拆成很多图层时差别很大）。
 */
const cache = new WeakMap<Danmaku, { exp: ExportSettings; c: DmCompiled }>();

export function compiledFor(project: Project, dm: Danmaku): DmCompiled {
  const hit = cache.get(dm);
  if (hit && hit.exp === project.export) return hit.c;
  const result = compileDanmaku(project, dm);
  const parsed: ParseResult = parseBas(result.code);
  const c = { result, parsed };
  cache.set(dm, { exp: project.export, c });
  return c;
}

/** 当前弹幕（选中的那条，或选中图层所在的那条，否则第一条）及其编译结果 */
export function useCurrentDanmaku(): { dm: Danmaku | null; compiled: DmCompiled | null } {
  const project = useStudio((s) => s.project);
  const selDanmaku = useStudio((s) => s.selDanmaku);
  const selLayer = useStudio((s) => s.selLayers[0]);
  const byLayer = selLayer ? project.danmakus.find((d) => d.layers.some((l) => l.id === selLayer)) : undefined;
  const dm = byLayer ?? project.danmakus.find((d) => d.id === selDanmaku) ?? project.danmakus[0] ?? null;
  return { dm, compiled: dm ? compiledFor(project, dm) : null };
}

/** 全工程的问题数量（警告 + 错误 + 引擎解析失败），用于代码页角标 */
export function useProblemCount(): { count: number; error: boolean } {
  const project = useStudio((s) => s.project);
  let count = 0;
  let error = false;
  for (const dm of project.danmakus) {
    if (!dm.enabled) continue;
    const c = compiledFor(project, dm);
    if (!c.parsed.ok) {
      count++;
      error = true;
    }
    for (const d of c.result.diagnostics) {
      if (d.level === 'info') continue;
      count++;
      if (d.level === 'error') error = true;
    }
  }
  return { count, error };
}

/** 复制、清单与批量导出使用相同的检查，避免把已隐藏或没有正文的内容发出去。 */
export function exportEntry(project: Project, dm: Danmaku) {
  const { result, parsed } = compiledFor(project, dm);
  const empty = result.stats.defs === 0;
  const problem = !dm.enabled ? '已隐藏' : empty ? '没有可导出的图层'
    : !parsed.ok ? parsed.error.message
    : result.diagnostics.find((d) => d.level === 'error')?.message;
  const warning = result.diagnostics.find((d) => d.level === 'warn')?.message;
  return { dm, code: result.code, bytes: result.stats.bytes, problem, warning, empty };
}

export function exportEntries(project: Project) {
  return project.danmakus.filter((d) => d.enabled)
    .sort((a, b) => a.start - b.start)
    .map((d) => exportEntry(project, d));
}
