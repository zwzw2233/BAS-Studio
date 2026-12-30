import { normalizeProject } from '../model/project';
import type { Project } from '../model/types';

export const AUTOSAVE_KEY = 'bas-studio-public:autosave';
export type SaveStatus = 'demo' | 'pending' | 'saved' | 'blocked' | 'corrupt' | 'conflict';

export function readPref(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 偏好不影响工程保存，允许在无持久存储的环境中工作。
  }
}

/** 只允许覆盖本页最后读到或写入的版本，避免旧页面在退出时覆盖另一页的草稿。 */
export function createDraft() {
  let known: string | null = null;
  let status: SaveStatus = 'demo';
  let initial: Project | undefined;
  try {
    known = localStorage.getItem(AUTOSAVE_KEY);
    if (known !== null) {
      initial = normalizeProject(JSON.parse(known));
      status = 'saved';
    }
  } catch {
    status = known === null ? 'blocked' : 'corrupt';
  }

  function write(project: Project, overwrite?: string | null): SaveStatus {
    try {
      const current = localStorage.getItem(AUTOSAVE_KEY);
      if (current !== (overwrite === undefined ? known : overwrite)) return 'conflict';
      if (status === 'corrupt' && overwrite === undefined) return status;
      const next = JSON.stringify(project);
      localStorage.setItem(AUTOSAVE_KEY, next);
      known = next;
      status = 'saved';
      return status;
    } catch {
      return 'blocked';
    }
  }

  return { initial, status, write, changed: () => readPref(AUTOSAVE_KEY) !== known };
}

export interface Snapshot {
  at: number;
  project: Project;
}

// 用独立于 localStorage 配额的 IndexedDB 保留最近 5 次切换前的工程。
// 仅在新建、打开或导入为新工程时保存，不记录每次输入、预览或参考音视频。
function openHistory(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('bas-studio-public:history', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('projects', { autoIncrement: true });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}

export async function rememberProject(project: Project) {
  const db = await openHistory();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('projects', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore('projects');
      store.add({ at: Date.now(), project } satisfies Snapshot);
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        for (const key of keys.result.slice(0, -5)) store.delete(key);
      };
    });
  } finally {
    db.close();
  }
}

export async function listSnapshots(): Promise<Snapshot[]> {
  const db = await openHistory();
  try {
    return await new Promise<Snapshot[]>((resolve, reject) => {
      const req = db.transaction('projects').objectStore('projects').getAll();
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result.reverse());
    });
  } finally {
    db.close();
  }
}
