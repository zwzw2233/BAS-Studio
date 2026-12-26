import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { createCssPreview } from './bas/engine';
import * as actions from './store/actions';
import { compiledFor } from './store/compiled';
import { apply, getState, replaceProject, setState, undo, redo } from './store/store';
import { valueAt } from './model/evaluate';
import { allLayers, createDanmaku, createLayer, createProject, locateLayer, normalizeProject, uid } from './model/project';
import { PROPS } from './model/props';
import './styles.css';

// 调试/自动化测试用的句柄（控制台里也可以用：__studio.getState().project）
(window as unknown as { __studio: unknown }).__studio = {
  getState,
  setState,
  apply,
  replaceProject,
  undo,
  redo,
  actions,
  compiledFor,
  createCssPreview,
  /** 全部图层（跨弹幕） */
  layers: () => allLayers(getState().project),
  /** 按名字找图层（第一个匹配） */
  layer: (name: string) => allLayers(getState().project).find((l) => l.name === name),
  lib: { createDanmaku, createLayer, createProject, normalizeProject, uid, valueAt, PROPS, allLayers, locateLayer },
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
