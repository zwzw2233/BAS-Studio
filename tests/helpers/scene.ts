/** 测试用：一组图层（相当于一条弹幕）及导出设置 */
import { compileLayers, type CompileResult, type CompileSettings } from '../../src/bas/compile';
import type { ExportSettings, Layer } from '../../src/model/types';

export interface Scene {
  layers: Layer[];
  comp: { duration: number };
  export: ExportSettings;
}

export function scene(): Scene {
  return {
    layers: [],
    comp: { duration: 10000 },
    export: { pretty: true, comments: true, omitDefaults: true, bakeStep: 50, sizeLimitKB: 512 },
  };
}

export function compileScene(s: Scene, extra: Partial<CompileSettings> = {}): CompileResult {
  return compileLayers(s.layers, { ...s.export, header: false, ...extra });
}
