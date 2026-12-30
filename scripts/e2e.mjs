/**
 * 端到端检查：启动本地预览服务访问构建好的 dist/，
 * 1) 页面无报错，示例工程正常渲染
 * 2) 渲染保真：任意时刻引擎画出来的位置/透明度/颜色/文字，与编辑器模型的数值一致
 * 3) 基本交互：新建图层、画面拖动、撤销、播放、删除关键帧、导入代码
 *
 * 用法：npm run build && npm run test:e2e
 * 浏览器路径可用环境变量 BAS_BROWSER 指定。
 */
import { delayedPaths, labels } from '../tests/helpers/samples.ts';
import { editorChecks } from './editor-checks.mjs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(here, '..');
const html = resolve(rootDir, 'dist/index.html');
const candidates = [
  process.env.BAS_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const exe = candidates.find((p) => existsSync(p));
if (!exe) {
  console.error('找不到 Edge/Chrome，可用 BAS_BROWSER 指定浏览器路径');
  process.exit(2);
}
if (!existsSync(html)) {
  console.error('找不到 ' + html + '，请先 npm run build');
  process.exit(2);
}

let failed = 0;
const ok = (cond, msg) => {
  if (cond) console.log('  ✓ ' + msg);
  else {
    failed++;
    console.log('  ✗ ' + msg);
  }
};

const tmpDir = mkdtempSync(join(tmpdir(), 'bas-studio-e2e-'));
const server = await preview({
  root: rootDir,
  preview: { host: '127.0.0.1', port: 0, strictPort: false, open: false },
  logLevel: 'silent',
});
const url = server.resolvedUrls?.local?.[0];
if (!url) {
  await server.close();
  rmSync(tmpDir, { recursive: true, force: true });
  console.error('无法启动本地预览服务');
  process.exit(2);
}

const browser = await chromium.launch({ executablePath: exe, headless: true });
const cleanup = async () => {
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
  rmSync(tmpDir, { recursive: true, force: true });
};
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript(() => {
  // 同一浏览器中已有的本地版草稿应保持独立。
  localStorage.setItem('bas-studio:autosave', JSON.stringify({ format: 'bas-studio-project', version: 1, name: 'local', layers: [] }));
  // 所有弹幕都展开（e2e 里要操作图层行）
  window.__dmOpen = () => Object.fromEntries(window.__studio.getState().project.danmakus.map((d) => [d.id, true]));
  // 用一组图层建一个只有一条弹幕的工程
  window.__oneDanmaku = (p, layers, start = 0) => {
    p.danmakus = [window.__studio.lib.createDanmaku('弹幕1', start, layers)];
    window.__studio.replaceProject(p);
    window.__studio.setState({ expanded: window.__dmOpen() });
  };
});
await page.goto(url);
await page.waitForFunction(() => window.__studio && document.querySelector('.stage'));
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 40)))));

console.log('1. 启动');
await settle();
ok(await page.evaluate(() => window.BasDanmaku === undefined && window.jQuery === undefined), '已彻底剥离外部 bas.js 和 jquery.min.js');
ok(await page.evaluate(() => __studio.getState().project.name === '示例工程'), '不载入本地版草稿');
ok((await page.evaluate(() => __studio.layers().length)) === 2, '示例工程已加载（2 个图层）');
await page.evaluate(() => __studio.actions.setTime(1500));
await settle();
ok((await page.locator('.bas-danmaku-item--title').count()) === 1, '引擎渲染出 title 图层');

console.log('2. 渲染保真（引擎实际画面 vs 模型数值）');
await page.evaluate(() => {
  const { lib } = __studio;
  const p = lib.createProject('e2e');
  p.comp.duration = 6000;
  const kf = (t, v, ease = { kind: 'linear' }) => ({ id: lib.uid('K'), t, v, ease });
  const ez = { kind: 'bezier', x1: 0.42, y1: 0, x2: 0.58, y2: 1 };
  const a = lib.createLayer('text', [], 6000, { props: { content: 'Alpha', fontSize: 6 } });
  a.name = 'a';
  a.inPoint = 400;
  a.outPoint = 5000;
  a.props.position.keys = [kf(0, [10, 20], ez), kf(2000, [70, 60]), kf(4000, [40, 30])];
  a.props.rotateZ.keys = [kf(500, 0), kf(3000, 270, { kind: 'bezier', x1: 0.7, y1: 0, x2: 0.3, y2: 1 })];
  a.props.scale.keys = [kf(1000, 1), kf(2500, 2.5)];
  a.props.alpha.keys = [kf(400, 0.2), kf(1200, 1), kf(4500, 0.3)];
  a.props.color.keys = [kf(800, 0xff0000), kf(3200, 0x00ff88)];
  const b = lib.createLayer('text', [], 6000, { props: { content: '3', fontSize: 8 } });
  b.name = 'b';
  b.outPoint = 4200;
  b.props.content.keys = [kf(0, '3'), kf(1000, '2'), kf(2000, '1'), kf(3000, 'GO!')];
  b.props.position.keys = [kf(0, [20, 80], ez), kf(3500, [80, 80])];
  const s = lib.createLayer('path', [], 6000);
  s.name = 'shape';
  s.inPoint = 1500;
  s.outPoint = 5500;
  s.props.position.keys = [kf(1500, [5, 5], ez), kf(4000, [60, 10])];
  window.__oneDanmaku(p, [b, a, s]);
});
const samples = [10, 350, 450, 777, 1000, 1001, 1499, 1501, 1999, 2001, 2345, 2999, 3001, 3600, 4100, 4600, 4999, 5100, 5600];
let worst = { pos: 0, alpha: 0, rot: 0, scale: 0, color: 0 };
let contentBad = 0;
let presenceBad = 0;
for (const t of samples) {
  await page.evaluate((t) => __studio.actions.setTime(t), t);
  await settle();
  const r = await page.evaluate((t) => {
    const st = __studio.getState();
    const stage = document.querySelector('.stage');
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    const out = [];
    for (const l of __studio.layers()) {
      const el = document.querySelector('.bas-danmaku-item--' + l.name);
      const spec = (id) => __studio.lib.PROPS[l.type].find((s) => s.id === id);
      const v = (id) => __studio.lib.valueAt(l.props[id], spec(id), t);
      const row = { name: l.name, type: l.type, t, exists: !!el, inPoint: l.inPoint, outPoint: l.outPoint };
      if (el) {
        const cs = getComputedStyle(el);
        const m = new DOMMatrix(cs.transform === 'none' ? undefined : cs.transform);
        row.x = (m.m41 / W) * 100;
        row.y = (m.m42 / H) * 100;
        row.scale = Math.hypot(m.m11, m.m12);
        row.rot = (Math.atan2(m.m12, m.m11) * 180) / Math.PI;
        row.alpha = Number(cs.opacity);
        row.color = cs.color;
        row.html = el.querySelector('.bas-danmaku-item-inner')?.innerHTML ?? '';
      }
      const pos = v('position');
      row.m = { x: pos[0], y: pos[1] };
      if (l.type === 'text') {
        row.m.scale = v('scale');
        row.m.rot = v('rotateZ');
        row.m.alpha = v('alpha');
        const c = v('color');
        row.m.color = `rgb(${(c >> 16) & 255}, ${(c >> 8) & 255}, ${c & 255})`;
        row.m.content = v('content');
      }
      out.push(row);
    }
    return out;
  }, t);
  for (const row of r) {
    const alive = t < row.outPoint;
    if (row.exists !== alive) {
      presenceBad++;
      console.log(`    ! ${row.name} @${t} exists=${row.exists} 期望 ${alive}`);
      continue;
    }
    if (!row.exists) continue;
    const before = t < row.inPoint;
    if (row.type === 'text') {
      const expAlpha = before ? 0 : row.m.alpha;
      worst.alpha = Math.max(worst.alpha, Math.abs(row.alpha - expAlpha));
      if (before) continue;
      worst.pos = Math.max(worst.pos, Math.abs(row.x - row.m.x), Math.abs(row.y - row.m.y));
      worst.scale = Math.max(worst.scale, Math.abs(row.scale - row.m.scale));
      let dr = Math.abs((((row.rot - row.m.rot) % 360) + 540) % 360 - 180);
      worst.rot = Math.max(worst.rot, dr);
      const ch = (s) => s.match(/\d+/g).map(Number);
      const c1 = ch(row.color);
      const c2 = ch(row.m.color);
      worst.color = Math.max(worst.color, ...c1.map((x, i) => Math.abs(x - c2[i])));
      const expHtml = row.m.content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;');
      const got = row.html.replace(/<i [^>]*><\/i>/g, '');
      if (got !== expHtml && !(got === row.m.content)) {
        contentBad++;
        console.log(`    ! ${row.name} @${t} content=${JSON.stringify(got)} 期望 ${JSON.stringify(expHtml)}`);
      }
    } else {
      if (before) {
        // 图形入点前用 alpha=0 隐藏，按钮移出画面
        const hidden = row.type === 'path' ? row.alpha === 0 : row.y < -1000;
        if (!hidden) {
          presenceBad++;
          console.log(`    ! ${row.name} @${t} 入点前应隐藏，alpha=${row.alpha} y=${row.y}`);
        }
        continue;
      }
      worst.pos = Math.max(worst.pos, Math.abs(row.x - row.m.x), Math.abs(row.y - row.m.y));
    }
  }
}
console.log('    最大误差', JSON.stringify(Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, +v.toFixed(4)]))));
ok(presenceBad === 0, '入点前隐藏、出点后消失的时刻正确');
ok(worst.pos < 0.05, '位置误差 < 0.05%');
ok(worst.alpha < 0.01, '不透明度误差 < 0.01');
ok(worst.scale < 0.005 && worst.rot < 0.2, '缩放/旋转误差很小');
ok(worst.color <= 2, '颜色误差 ≤ 2');
ok(contentBad === 0, '文本内容按关键帧切换');

console.log('3. 交互');
await page.evaluate(() => __studio.actions.setTime(2000));
await page.locator('.topbar').getByRole('button', { name: '文本', exact: true }).click();
await settle();
let st = await page.evaluate(() => ({ n: __studio.layers().length, sel: __studio.getState().selLayers }));
ok(st.n === 4 && st.sel.length === 1, '工具栏新建文本图层并选中');
const newId = st.sel[0];
const before = await page.evaluate((id) => __studio.layers().find((l) => l.id === id).props.position.v, newId);
await settle();
const stageBox = await page.locator('.stage').boundingBox();
const quad = await page.evaluate(() => {
  const el = document.querySelector('.bas-danmaku-item--text1 .bas-danmaku-item-inner');
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
await page.mouse.move(quad.x, quad.y);
await page.mouse.down();
await page.mouse.move(quad.x + 50, quad.y + 10, { steps: 5 });
await page.mouse.move(quad.x + 100, quad.y + 20, { steps: 5 });
await page.mouse.up();
await settle();
const after = await page.evaluate((id) => __studio.layers().find((l) => l.id === id).props.position.v, newId);
const expDx = (100 / stageBox.width) * 100;
const expDy = (20 / stageBox.height) * 100;
ok(Math.abs(after[0] - before[0] - expDx) < 0.3 && Math.abs(after[1] - before[1] - expDy) < 0.3, `画面里拖动图层：位置 ${before.map((v) => v.toFixed(2))} → ${after.map((v) => v.toFixed(2))}`);
await page.keyboard.press('Control+z');
await settle();
const undone = await page.evaluate((id) => __studio.layers().find((l) => l.id === id).props.position.v, newId);
ok(Math.abs(undone[0] - before[0]) < 1e-6 && Math.abs(undone[1] - before[1]) < 1e-6, '一次拖动只占一步撤销');
const nBeforeSpace = await page.evaluate(() => __studio.layers().length);
await page.keyboard.press('Space');
await page.waitForTimeout(400);
const playing = await page.evaluate(() => ({ playing: __studio.getState().playing, time: __studio.getState().time, n: __studio.layers().length }));
ok(playing.n === nBeforeSpace, '点过工具栏按钮后按空格不会再次触发该按钮');
ok(playing.playing && playing.time > 2100, `空格播放（time=${playing.time}）`);
await page.keyboard.press('Space');
await settle();
ok(!(await page.evaluate(() => __studio.getState().playing)), '再按空格暂停');

// 时间轴：展开 b 图层，点关键帧、Delete 删除
await page.evaluate(() => {
  const s = __studio.getState();
  const b = __studio.layer('b');
  __studio.setState({ expanded: { ...window.__dmOpen(), [b.id]: true }, selLayers: [b.id] });
});
await settle();
const kfCount0 = await page.evaluate(() => __studio.layers().find((l) => l.name === 'b').props.content.keys.length);
const kfEl = page.locator('[data-key*="|content|"]').nth(1);
await kfEl.click();
await page.keyboard.press('Delete');
await settle();
const kfCount1 = await page.evaluate(() => __studio.layers().find((l) => l.name === 'b').props.content.keys.length);
ok(kfCount1 === kfCount0 - 1, `时间轴点选关键帧并删除（${kfCount0} → ${kfCount1}）`);

// 代码面板
await page.locator('.tab', { hasText: '代码' }).click();
await settle();
const codeText = await page.locator('.code-view').innerText();
ok(codeText.includes('def text b') && codeText.includes('then set'), '代码面板显示生成的代码');

// 导入
await page.evaluate(() => __studio.setState({ dialog: 'import' }));
await settle();
await page.locator('.modal textarea').fill('def text hello { content = "你好" fontSize = 5% x = 10% y = 10% }\nset hello { x = 60% } 2s, "ease-out"');
await page.getByRole('button', { name: '作为一条弹幕加入' }).click();
await settle();
const imported = await page.evaluate(() => __studio.layers().find((l) => l.name === 'hello'));
ok(!!imported && imported.props.position.keys?.length === 2, '导入代码追加为图层（含关键帧）');

const e2eProject = await page.evaluate(() => JSON.parse(JSON.stringify(__studio.getState().project)));
console.log('4. 时间轴编辑');
await page.evaluate(() => {
  __studio.setState({ rightTab: 'props', selKeys: [] });
  const a = __studio.layers().find((l) => l.name === 'a');
  __studio.setState({ selLayers: [a.id], expanded: { ...window.__dmOpen(), [a.id]: true }, pxPerSec: 120, viewStart: 0, snap: true });
});
await settle();
{
  const info = await page.evaluate(() => {
    const a = __studio.layers().find((l) => l.name === 'a');
    return { id: a.id, key: a.props.position.keys[1], fps: __studio.getState().project.comp.fps };
  });
  const el = page.locator(`[data-key="${info.id}|position|${info.key.id}"]`);
  await el.evaluate((target) => target.scrollIntoView({ block: 'center' }));
  const box = await el.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await settle();
  const t2 = await page.evaluate(({ id, kid }) => __studio.layers().find((l) => l.id === id).props.position.keys.find((k) => k.id === kid).t, { id: info.id, kid: info.key.id });
  const expect = info.key.t + 500; // 60px ÷ 120px/s
  const fd = 1000 / info.fps;
  ok(Math.abs(t2 - expect) <= fd && Math.abs(t2 / fd - Math.round(t2 / fd)) < 0.02, `拖动关键帧 ${info.key.t}ms → ${t2}ms（吸附到帧）`);

  const bar = page.locator(`[data-layer-bar="${info.id}"]`);
  // 前面的点击会让时间轴滚动，图层条可能被滚到上面看不见
  await bar.scrollIntoViewIfNeeded();
  const bb = await bar.boundingBox();
  const in0 = await page.evaluate((id) => __studio.layers().find((l) => l.id === id).inPoint, info.id);
  await page.mouse.move(bb.x + 3, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bb.x + 3 + 36, bb.y + bb.height / 2, { steps: 5 });
  await page.mouse.up();
  await settle();
  const in1 = await page.evaluate((id) => __studio.layers().find((l) => l.id === id).inPoint, info.id);
  ok(Math.abs(in1 - in0 - 300) <= 34, `拖动图层条左端修改入点 ${in0} → ${in1}`);
}

console.log('5. 父子级');
await page.evaluate(() => {
  const { lib } = __studio;
  const p = lib.createProject('parent');
  const n = lib.createLayer('text', [], 10000, { isNull: true });
  n.name = 'grp';
  n.props.content.v = '框';
  n.props.fontSize.v = 10;
  n.props.position.v = [50, 50];
  n.props.anchor.v = [0.5, 0.5];
  n.props.rotateZ.v = 90;
  n.props.scale.v = 1.5;
  const c = lib.createLayer('text', [], 10000, { props: { content: '子级', fontSize: 4 } });
  c.name = 'kid';
  c.parentId = n.id;
  c.props.position.v = [20, 20];
  const free = lib.createLayer('text', [], 10000, { props: { content: '自由', fontSize: 4, position: [20, 70] } });
  free.name = 'free';
  window.__oneDanmaku(p, [free, c, n]);
  __studio.actions.setTime(500);
});
await settle();
const anchorOf = (name) =>
  page.evaluate((name) => {
    const el = document.querySelector('.bas-danmaku-item--' + name);
    const m = document.createElement('i');
    m.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0';
    el.appendChild(m);
    const r = m.getBoundingClientRect();
    m.remove();
    return [r.left, r.top];
  }, name);
{
  const kidId = await page.evaluate(() => __studio.layers().find((l) => l.name === 'kid').id);
  const a0 = await anchorOf('kid');
  const inner = await page.evaluate(() => {
    const r = document.querySelector('.bas-danmaku-item--kid > .bas-danmaku-item-inner').getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  });
  await page.evaluate((id) => __studio.setState({ selLayers: [id] }), kidId);
  await page.mouse.move(inner[0], inner[1]);
  await page.mouse.down();
  await page.mouse.move(inner[0] + 40, inner[1], { steps: 4 });
  await page.mouse.move(inner[0] + 80, inner[1] + 30, { steps: 4 });
  await page.mouse.up();
  await settle();
  const a1 = await anchorOf('kid');
  ok(Math.abs(a1[0] - a0[0] - 80) < 2 && Math.abs(a1[1] - a0[1] - 30) < 2, `旋转+缩放父级下拖动子级，屏幕位移 (${(a1[0] - a0[0]).toFixed(1)}, ${(a1[1] - a0[1]).toFixed(1)}) ≈ (80, 30)`);

  const freeId = await page.evaluate(() => __studio.layers().find((l) => l.name === 'free').id);
  const grpId = await page.evaluate(() => __studio.layers().find((l) => l.name === 'grp').id);
  const f0 = await anchorOf('free');
  await page.locator(`[data-parent-sel="${freeId}"]`).selectOption(grpId);
  await settle();
  const f1 = await anchorOf('free');
  ok(Math.abs(f1[0] - f0[0]) < 2 && Math.abs(f1[1] - f0[1]) < 2, `设置父级后画面位置保持不变（偏差 ${Math.hypot(f1[0] - f0[0], f1[1] - f0[1]).toFixed(2)}px）`);
  await page.locator(`[data-parent-sel="${freeId}"]`).selectOption('');
  await settle();
  const f2 = await anchorOf('free');
  ok(Math.abs(f2[0] - f0[0]) < 2 && Math.abs(f2[1] - f0[1]) < 2, '取消父级后画面位置保持不变');
}

console.log('6. SVG 导入与大图形性能');
{
  const svgPath = join(tmpDir, 'e2e-test.svg');
  writeFileSync(
    svgPath,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect x="10" y="10" width="80" height="80" rx="10" fill="#fb7299"/><circle cx="150" cy="50" r="40" style="fill:rgb(0,161,214);stroke:#fff;stroke-width:3"/><path d="M0 100 L200 100" stroke="red"/></svg>`,
  );
  const n0 = await page.evaluate(() => __studio.layers().length);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.topbar').getByRole('button', { name: 'SVG', exact: true }).click();
  await (await chooser).setFiles(svgPath);
  await page.waitForFunction((n) => __studio.layers().length > n, n0);
  await settle();
  const svgLayers = await page.evaluate(() =>
    __studio
      .layers()
      .filter((l) => l.type === 'path')
      .map((l) => ({ fill: l.props.fillColor.v, vb: l.props.viewBox.v, bw: l.props.borderWidth.v })),
  );
  ok(svgLayers.length === 3 && svgLayers.some((l) => l.fill === 0xfb7299) && svgLayers.every((l) => l.vb === '0 0 200 100'), `SVG 导入为 ${svgLayers.length} 个图形图层`);
  const svgDm = await page.evaluate(() => {
    const dms = __studio.getState().project.danmakus;
    const d = dms.find((x) => x.layers.some((l) => l.type === 'path'));
    return { name: d.name, start: d.start, n: d.layers.length, total: dms.length };
  });
  ok(svgDm.n === 3 && svgDm.total === 2, `SVG 从工具栏导入后单独成一条弹幕“${svgDm.name}”（出现时间 ${svgDm.start}ms）`);
  const rendered = await page.evaluate(() => document.querySelectorAll('.bas-danmaku-item-path').length);
  ok(rendered === 3, '图形图层被引擎渲染');

  // 300KB 级别的路径：编辑后刷新预览的耗时
  const ms = await page.evaluate(async () => {
    let d = 'M0 0';
    for (let i = 0; i < 16000; i++) d += ` L${(i * 7) % 1000}.${i % 10} ${(i * 13) % 1000}.${i % 7}`;
    const id = __studio.layers().find((l) => l.type === 'path').id;
    __studio.apply((p) => {
      p.danmakus.flatMap((x) => x.layers).find((l) => l.id === id).props.d.v = d;
    });
    const t0 = performance.now();
    __studio.actions.setTime(700);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { ms: performance.now() - t0, kb: d.length / 1024 };
  });
  const t1 = await page.evaluate(async () => {
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) {
      __studio.actions.setTime(800 + i * 50);
      await new Promise((r) => requestAnimationFrame(r));
    }
    return (performance.now() - t0) / 5;
  });
  console.log(`    ${ms.kb.toFixed(0)}KB 路径：编辑后首次刷新 ${ms.ms.toFixed(0)}ms，拖动时间轴每帧约 ${t1.toFixed(0)}ms`);
  ok(ms.ms < 1500 && t1 < 200, '大图形下仍可交互');
}

console.log('6b. 自动保存');
{
  await page.evaluate(() => __studio.apply((p) => void (p.name = '自动保存测试')));
  await page.waitForTimeout(900);
  const n = await page.evaluate(() => __studio.layers().length);
  await page.reload();
  await page.waitForFunction(() => window.__studio && document.querySelector('.stage'));
  const after = await page.evaluate(() => ({ name: __studio.getState().project.name, n: __studio.layers().length }));
  ok(after.name === '自动保存测试' && after.n === n, '刷新页面后工程自动恢复');
}

console.log('7. 复制粘贴与运动路径');
{
  await page.evaluate(() => {
    const { lib } = __studio;
    const p = lib.createProject('clip');
    const kf = (t, v) => ({ id: lib.uid('K'), t, v, ease: { kind: 'linear' } });
    const a = lib.createLayer('text', [], 10000, { props: { content: 'A' } });
    a.name = 'a';
    a.props.position.keys = [kf(0, [10, 10]), kf(1000, [50, 60]), kf(2000, [80, 20])];
    const b = lib.createLayer('text', [], 10000, { props: { content: 'B' } });
    b.name = 'b';
    window.__oneDanmaku(p, [a, b]);
    __studio.setState({ selKeys: a.props.position.keys.slice(1).map((k) => ({ layerId: a.id, propId: 'position', keyId: k.id })), selLayers: [a.id] });
  });
  await page.locator('.stage').click({ position: { x: 5, y: 5 }, trial: true }).catch(() => {});
  await page.keyboard.press('Control+c');
  await page.evaluate(() => {
    const b = __studio.layers().find((l) => l.name === 'b');
    __studio.setState({ selKeys: [], selLayers: [b.id] });
    __studio.actions.setTime(3000);
  });
  await page.keyboard.press('Control+v');
  await settle();
  const bk = await page.evaluate(() => __studio.layers().find((l) => l.name === 'b').props.position.keys?.map((k) => [k.t, ...k.v]));
  ok(JSON.stringify(bk) === JSON.stringify([[3000, 50, 60], [4000, 80, 20]]), `关键帧复制到另一图层、从当前时间开始：${JSON.stringify(bk)}`);
  await page.keyboard.press('Control+v');
  await settle();
  ok((await page.evaluate(() => __studio.layers().find((l) => l.name === 'b').props.position.keys.length)) === 2, '在同一时间重复粘贴会覆盖而不是叠加');
  // 图层复制粘贴
  await page.evaluate(() => __studio.setState({ selKeys: [] }));
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await settle();
  const names = await page.evaluate(() => __studio.layers().map((l) => l.name));
  ok(names.length === 3 && new Set(names).size === 3, `复制粘贴图层，名字自动去重：${names.join(', ')}`);
  // 时间轴里拖动图层行排序：把最上面的 a 拖到最后一行的下半部分
  {
    await page.evaluate(() => __studio.setState({ expanded: window.__dmOpen() }));
    await settle();
    const rows = page.locator('[data-layer-index] .layer-name');
    const first = await rows.nth(0).boundingBox();
    const last = await page.locator('[data-layer-index]').nth(2).boundingBox();
    await page.mouse.move(first.x + 10, first.y + first.height / 2);
    await page.mouse.down();
    await page.mouse.move(first.x + 10, first.y + 30, { steps: 4 });
    await page.mouse.move(first.x + 10, last.y + last.height * 0.75, { steps: 6 });
    await page.mouse.up();
    await settle();
    const order = await page.evaluate(() => __studio.layers().map((l) => l.name));
    const expectOrder = [...names.slice(1), names[0]].join(',');
    ok(order.join(',') === expectOrder, `拖动图层行改变上下顺序：${names.join(', ')} → ${order.join(', ')}`);
    await page.keyboard.press('Control+z');
    await settle();
    const back = await page.evaluate(() => __studio.layers().map((l) => l.name));
    ok(back.join(',') === names.join(','), '排序可以撤销（只占一步）');
  }
  // 运动路径
  await page.evaluate(() => {
    const a = __studio.layers().find((l) => l.name === 'a');
    __studio.setState({ selLayers: [a.id] });
    __studio.actions.setTime(500);
  });
  await settle();
  ok((await page.locator('.overlay polyline').count()) === 1 && (await page.locator('.overlay rect[stroke="#fb7299"]').count()) === 3, '选中图层显示运动路径和 3 个关键帧点');
}

console.log('8. 回归检查（代码审查发现的问题）');
{
  const setup = () =>
    page.evaluate(() => {
      const { lib } = __studio;
      const p = lib.createProject('reg');
      const kf = (t, v) => ({ id: lib.uid('K'), t, v, ease: { kind: 'linear' } });
      const a = lib.createLayer('text', [], 10000, { props: { content: 'A' } });
      a.name = 'a';
      a.inPoint = 1000;
      a.props.alpha.keys = [kf(0, 0), kf(600, 1), kf(1200, 0.5)];
      a.props.position.keys = [kf(200, [20, 20]), kf(500, [30, 30])];
      const n = lib.createLayer('text', [], 10000, { isNull: true });
      n.name = 'par';
      n.props.content.v = '框';
      n.props.fontSize.v = 8;
      const c = lib.createLayer('text', [], 10000, { props: { content: '子', fontSize: 4 } });
      c.name = 'kid';
      c.parentId = n.id;
      c.props.position.v = [10, 10];
      window.__oneDanmaku(p, [a, c, n]);
      __studio.setState({ selLayers: [], selKeys: [], expanded: { ...window.__dmOpen(), [a.id]: true }, pxPerSec: 200, viewStart: 0, snap: true });
      __studio.actions.setTime(2000);
    });
  await setup();
  await settle();
  const L = (name) => page.evaluate((name) => __studio.layers().find((l) => l.name === name), name);

  // Ctrl+D
  await page.evaluate(async () => __studio.setState({ selLayers: [__studio.layers()[0].id] }));
  await page.keyboard.press('Control+d');
  await settle();
  ok((await page.evaluate(() => __studio.layers().length)) === 4, 'Ctrl+D 复制图层');
  await page.keyboard.press('Control+z');
  await settle();

  // 拖动关键帧经过另一个关键帧，不会把它吃掉
  const a = await L('a');
  const k0 = a.props.alpha.keys[0];
  const kEl = page.locator(`[data-key="${a.id}|alpha|${k0.id}"]`);
  const kb = await kEl.boundingBox();
  await page.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(kb.x + kb.width / 2 + i * 15, kb.y + kb.height / 2); // 经过 600ms 处的关键帧
  await page.mouse.up();
  await settle();
  const ak = (await L('a')).props.alpha.keys.map((k) => k.t);
  ok(ak.length === 3 && ak.includes(600), `拖过其它关键帧不会删掉它：${ak.join(', ')}`);
  await page.keyboard.press('Control+z');
  await settle();
  ok((await L('a')).props.alpha.keys.map((k) => k.t).join(',') === '0,600,1200', '整个拖动一步撤销');

  // 属性面板里改名还没回车就点别的图层：不能改到别的图层上
  await page.evaluate(() => __studio.setState({ selLayers: [__studio.layers()[0].id], rightTab: 'props' }));
  await settle();
  const nameInput = page.locator('.insp-head input.txt');
  await nameInput.click();
  await nameInput.fill('renamed');
  const kidRow = page.locator('[data-layer-index="1"] .layer-name');
  await kidRow.click();
  await settle();
  const names = await page.evaluate(() => __studio.layers().map((l) => l.name));
  ok(names.includes('renamed') && names.includes('kid'), `改名提交到原图层而不是新选中的图层：${names.join(', ')}`);

  // 点过撤销按钮后按空格：应该是播放，不是再撤销一次
  const pastLen = await page.evaluate(() => __studio.getState().past.length);
  await page.locator('button[title^="撤销"]').click();
  await settle();
  await page.keyboard.press('Space');
  await page.waitForTimeout(150);
  const afterSpace = await page.evaluate(() => ({ past: __studio.getState().past.length, playing: __studio.getState().playing }));
  ok(afterSpace.past === pastLen - 1 && afterSpace.playing, '点按钮后按空格是播放而不是重复按钮');
  await page.keyboard.press('Space');
  await settle();

  // 父子同时选中拖动：子级只跟着父级动一次
  await page.evaluate(() => {
    const ls = __studio.layers();
    __studio.setState({ selLayers: [ls.find((l) => l.name === 'par').id, ls.find((l) => l.name === 'kid').id] });
    __studio.actions.setTime(2000);
  });
  await settle();
  const kidAnchor = () =>
    page.evaluate(() => {
      const el = document.querySelector('.bas-danmaku-item--kid');
      const m = document.createElement('i');
      m.style.cssText = 'position:absolute;left:0;top:0';
      el.appendChild(m);
      const r = m.getBoundingClientRect();
      m.remove();
      return [r.left, r.top];
    });
  const ka0 = await kidAnchor();
  const parBox = await page.evaluate(() => {
    const r = document.querySelector('.bas-danmaku-item--par > .bas-danmaku-item-inner').getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  });
  await page.mouse.move(parBox[0], parBox[1]);
  await page.mouse.down();
  await page.mouse.move(parBox[0] + 30, parBox[1] + 20, { steps: 3 });
  await page.mouse.move(parBox[0] + 60, parBox[1] + 40, { steps: 3 });
  await page.mouse.up();
  await settle();
  const ka1 = await kidAnchor();
  ok(Math.abs(ka1[0] - ka0[0] - 60) < 2 && Math.abs(ka1[1] - ka0[1] - 40) < 2, `父子一起选中拖动，子级只移动一次（${(ka1[0] - ka0[0]).toFixed(1)}, ${(ka1[1] - ka0[1]).toFixed(1)}）`);

  // Ctrl+点击已选中的图层条（取消选中）再拖：不报错
  const errCount = errors.length;
  const parId = await page.evaluate(() => __studio.layers().find((l) => l.name === 'par').id);
  const bar = await page.locator(`[data-layer-bar="${parId}"]`).boundingBox();
  await page.keyboard.down('Control');
  await page.mouse.move(bar.x + 40, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + 90, bar.y + bar.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Control');
  await settle();
  ok(errors.length === errCount, 'Ctrl+点击取消选中图层条后拖动不报错');

  // 左移图层时入点前的关键帧保持间隔
  await setup();
  await settle();
  await page.evaluate(() => {
    const a = __studio.layers().find((l) => l.name === 'a');
    __studio.setState({ selLayers: [a.id] });
    __studio.actions.setTime(0);
  });
  await page.keyboard.press('[');
  await settle();
  const pk = (await L('a')).props.position.keys.map((k) => k.t);
  ok(pk.join(',') === '200,500', `入点对齐到 0 时关键帧不会挤在一起：${pk.join(', ')}`);

  // 拖动缓动手柄只占一步撤销
  await page.evaluate(() => {
    const a = __studio.layers().find((l) => l.name === 'a');
    const k = a.props.position.keys[0];
    __studio.actions.setKeysEase([{ layerId: a.id, propId: 'position', keyId: k.id }], { kind: 'bezier', x1: 0.33, y1: 0, x2: 0.67, y2: 1 });
    __studio.setState({ selLayers: [a.id], selKeys: [{ layerId: a.id, propId: 'position', keyId: k.id }], rightTab: 'props' });
  });
  await settle();
  const before = await page.evaluate(() => __studio.getState().past.length);
  const handle = page.locator('.ease-svg circle').first();
  const hb = await handle.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(hb.x + hb.width / 2 + i * 3, hb.y + hb.height / 2 - i * 2);
  await page.mouse.up();
  await settle();
  const after = await page.evaluate(() => __studio.getState().past.length);
  ok(after - before === 1, `拖动缓动曲线手柄只记一步撤销（${after - before}）`);
}

console.log('9. 导入空父级下依次显示的图形');
{
  const code = delayedPaths;
  await page.evaluate(() => __studio.setState({ dialog: 'import' }));
  await page.locator('.modal textarea').fill(code);
  await page.locator('.appear-row input').first().fill('0');
  await page.getByRole('button', { name: '导入为新工程' }).click();
  await settle();
  await page.evaluate(() => __studio.setState({ expanded: window.__dmOpen() }));
  // 原代码直接交给自研 CSS 动画引擎渲染，作为对照
  await page.evaluate((code) => {
    const stage = document.querySelector('.stage');
    const box = document.createElement('div');
    box.id = 'rawbox';
    box.style.cssText = `position:fixed;left:0;top:0;width:${stage.clientWidth}px;height:${stage.clientHeight}px;visibility:hidden;overflow:hidden`;
    document.body.appendChild(box);
    window.__raw = __studio.createCssPreview(box, code, 'raw1');
  }, code);
  let mismatch = [];
  for (const t of [100, 300, 399, 401, 450, 499, 501, 650, 790, 810, 1500, 1990]) {
    await page.evaluate((t) => {
      window.__raw.seek(t / 1000 + 0.0001);
      __studio.actions.setTime(t);
    }, t);
    await settle();
    const r = await page.evaluate(() => {
      const names = ['a', 'p', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
      const state = (root, n) => {
        const el = root.querySelector('.bas-danmaku-item--' + n);
        if (!el) return 'gone';
        let o = 1;
        for (let e = el; e && e !== root; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
        return o.toFixed(2);
      };
      const stage = document.querySelector('.stage');
      const raw = document.getElementById('rawbox');
      return names.map((n) => [n, state(stage, n), state(raw, n)]);
    });
    for (const [n, a, b] of r) if (a !== b) mismatch.push(`${n}@${t}: 编辑器 ${a} / 原代码 ${b}`);
  }
  ok(mismatch.length === 0, '导入后每个对象的出现时刻、透明度与原代码一致' + (mismatch.length ? '：' + mismatch.slice(0, 5).join('；') : ''));
  await page.evaluate(() => {
    window.__raw?.destroy();
    document.getElementById('rawbox').remove();
  });

  // 拖动子级（父级文字为空）→ 改为拖动父级，整组一起动
  await page.evaluate(() => __studio.actions.setTime(600));
  await settle();
  const pBefore = await page.evaluate(() => __studio.layers().find((l) => l.name === 'p').props.position.v);
  const p1Before = await page.evaluate(() => __studio.layers().find((l) => l.name === 'p1').props.position.v);
  const glyph = await page.evaluate(() => {
    const r = document.querySelector('.bas-danmaku-item--p1 path').getBoundingClientRect();
    return [r.left + r.width * 0.12, r.top + r.height * 0.5];
  });
  await page.mouse.move(glyph[0], glyph[1]);
  await page.mouse.down();
  await page.mouse.move(glyph[0] + 40, glyph[1] + 20, { steps: 4 });
  await page.mouse.up();
  await settle();
  const pAfter = await page.evaluate(() => __studio.layers().find((l) => l.name === 'p').props.position.v);
  const p1After = await page.evaluate(() => __studio.layers().find((l) => l.name === 'p1').props.position.v);
  const stageW = (await page.locator('.stage').boundingBox()).width;
  ok(
    JSON.stringify(p1After) === JSON.stringify(p1Before) && Math.abs(pAfter[0] - pBefore[0] - (40 / stageW) * 100) < 0.3,
    `拖动空父级下的图形：整组（父级 p）移动 ${pBefore.map((v) => v.toFixed(1))} → ${pAfter.map((v) => v.toFixed(1))}`,
  );
  // 点空对象的小方块能选中它
  await page.evaluate(() => __studio.setState({ selLayers: [] }));
  const handle = await page.evaluate(() => {
    const el = document.querySelector('.bas-danmaku-item--p');
    const m = document.createElement('i');
    m.style.cssText = 'position:absolute;left:0;top:0';
    el.appendChild(m);
    const r = m.getBoundingClientRect();
    m.remove();
    return [r.left, r.top];
  });
  await page.mouse.click(handle[0] + 2, handle[1] + 2);
  await settle();
  const selName = await page.evaluate(() => __studio.layers().find((l) => l.id === __studio.getState().selLayers[0])?.name);
  ok(selName === 'p', `点空对象的小方块选中它（${selName}）`);
}

console.log('10. 导入时填写出现时间（毫秒）');
{
  const importWith = async (code, appear, asNew, name) => {
    await page.evaluate(() => __studio.setState({ dialog: 'import' }));
    await page.locator('.modal textarea').fill(code);
    await page.locator('.appear-row input').first().fill(String(appear));
    if (name) await page.locator('.appear-row input').nth(1).fill(name);
    await page.getByRole('button', { name: asNew ? '导入为新工程' : '作为一条弹幕加入' }).click();
    await settle();
  };
  const dms = () => page.evaluate(() => __studio.getState().project.danmakus.map((d) => [d.name, d.start, d.layers.map((l) => [l.name, l.inPoint])]));

  await importWith('def text A { content = "A" fontSize = 5% } set A { x = 50% } 1s', 14000, true, '十四秒');
  let d = await dms();
  ok(d.length === 1 && d[0][1] === 14000 && d[0][2][0][1] === 0, `导入为新工程：一条弹幕，出现时间 ${d[0]?.[1]}ms`);
  ok((await page.evaluate(() => __studio.getState().time)) === 14000, '时间指针跳到这条弹幕出现的时刻');
  const barLeft = await page.evaluate(() => {
    const s = __studio.getState();
    const el = document.querySelector('[data-dm-bar]');
    return { left: parseFloat(el.style.left), expect: ((14000 - s.viewStart) * s.pxPerSec) / 1000 + 10 };
  });
  ok(Math.abs(barLeft.left - barLeft.expect) < 1, '时间轴上弹幕条画在 14s 处（视频时间）');
  await page.locator('.tab', { hasText: '代码' }).click();
  await settle();
  ok((await page.locator('.code-tools').first().innerText()).length > 0 && (await page.locator('.code-tools').nth(1).innerText()).includes('14000'), '代码页显示这条弹幕的出现时间（毫秒）');

  // 对话框默认填时间指针所在的时刻
  await page.evaluate(() => __studio.actions.setTime(14500));
  await page.evaluate(() => __studio.setState({ dialog: 'import' }));
  ok((await page.locator('.appear-row input').first().inputValue()) === '14500', '对话框默认填时间指针所在的时刻');
  await page.keyboard.press('Escape');

  await importWith('def text B { content = "B" fontSize = 5% } set B { y = 50% } 1s', 15000, false);
  await importWith('def text C { content = "C" fontSize = 5% }', 13000, false, '更早的');
  d = await dms();
  ok(
    d.map((x) => x[1]).join(',') === '13000,14000,15000' && d.every((x) => x[2][0][1] === 0),
    `追加的弹幕各自保留出现时间、按时间排列，原有的不动：${d.map((x) => x[0] + '@' + x[1]).join('，')}`,
  );
  // "时间指针处" 按钮
  await page.evaluate(() => __studio.actions.setTime(700));
  await page.evaluate(() => __studio.setState({ dialog: 'import' }));
  await page.locator('.appear-row input').first().fill('1');
  await page.getByRole('button', { name: '时间指针处' }).click();
  ok((await page.locator('.appear-row input').first().inputValue()) === '700', '“时间指针处”按钮');
  // 非法输入：不导入
  await page.locator('.modal textarea').fill('def text D { content = "D" }');
  await page.locator('.appear-row input').first().fill('abc');
  ok((await page.locator('.appear-hint .err-text').count()) === 1, '出现时间格式不对时有提示');
  await page.getByRole('button', { name: '作为一条弹幕加入' }).click();
  await settle();
  ok(!(await page.evaluate(() => !!__studio.layer('D'))), '格式不对时不会导入');
  await page.keyboard.press('Escape');
  // 弹幕面板里改出现时间（支持 1:23.456 写法）：整条一起移动
  await page.evaluate(() => {
    const dm = __studio.getState().project.danmakus.find((x) => x.name === '十四秒');
    __studio.actions.selectDanmaku(dm.id);
    __studio.setState({ rightTab: 'props' });
  });
  await settle();
  const msInput = page.locator('.insp .row-value input.txt').first();
  await msInput.fill('1:23.456');
  await page.keyboard.press('Enter');
  await settle();
  d = await dms();
  const moved = d.find((x) => x[0] === '十四秒');
  ok(moved[1] === 83456 && moved[2][0][1] === 0, `弹幕面板输入 1:23.456 → 出现时间 ${moved[1]}ms，图层相对时间不变`);
}

console.log('11. 多条弹幕');
{
  // 两条同位置的弹幕：时间靠后的显示在上层；不写 duration
  await page.evaluate(() => {
    const { lib } = __studio;
    const p = lib.createProject('multi');
    const mk = (name, color) => {
      const l = lib.createLayer('text', [], 4000, { props: { content: '██', fontSize: 10, color } });
      l.name = name;
      l.outPoint = 4000;
      return l;
    };
    p.danmakus = [lib.createDanmaku('后', 2000, [mk('x', 0x0000ff)]), lib.createDanmaku('前', 1000, [mk('x', 0xff0000)])];
    __studio.replaceProject(p);
    __studio.setState({ expanded: window.__dmOpen() });
    __studio.actions.setTime(2500);
  });
  await settle();
  const top = await page.evaluate(() => {
    const st = document.querySelector('.stage').getBoundingClientRect();
    const els = document.elementsFromPoint(st.left + st.width / 2, st.top + st.height / 2);
    const wraps = [...document.querySelectorAll('[data-dmid]')];
    return { n: wraps.length, last: wraps[wraps.length - 1]?.querySelector('.bas-danmaku-item')?.style.color ?? '', hit: els.length };
  });
  ok(top.n === 2 && /0, 0, 255|#0000ff/.test(top.last), `出现时间靠后的弹幕画在上层（${top.last}）`);
  const codes = await page.evaluate(() => __studio.getState().project.danmakus.map((d) => __studio.compiledFor(__studio.getState().project, d).result.code));
  ok(codes.every((c) => !/duration\s*=/.test(c)), '生成的代码不写 duration');

  // 只渲染正在显示的弹幕；很多条弹幕时拖动时间轴不卡
  const perf = await page.evaluate(async () => {
    const { lib } = __studio;
    const p = lib.createProject('many');
    p.comp.duration = 120000;
    const kf = (t, v) => ({ id: lib.uid('K'), t, v, ease: { kind: 'linear' } });
    for (let i = 0; i < 40; i++) {
      const layers = [];
      for (let j = 0; j < 25; j++) {
        const l = lib.createLayer(j % 3 ? 'text' : 'path', layers, 3000, { props: {} });
        l.name = 'o' + j;
        l.outPoint = 3000;
        l.props.position.keys = [kf(0, [j * 3, 10]), kf(3000, [j * 3, 90])];
        layers.push(l);
      }
      p.danmakus.push(lib.createDanmaku('d' + i, i * 2500, layers));
    }
    __studio.replaceProject(p);
    __studio.actions.setTime(30000 + 100);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const wraps = document.querySelectorAll('[data-dmid]').length;
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) {
      __studio.actions.setTime(30000 + i * 50);
      await new Promise((r) => requestAnimationFrame(r));
    }
    const scrub = (performance.now() - t0) / 20;
    // 改一条弹幕里的一个图层：只重新编译这一条
    const t1 = performance.now();
    const target = __studio.getState().project.danmakus[12].layers[0].id;
    __studio.actions.setProp(target, 'alpha', 0.5);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const edit = performance.now() - t1;
    return { wraps, scrub, edit };
  });
  ok(perf.wraps <= 2, `1000 个图层（40 条弹幕）里只渲染正在显示的 ${perf.wraps} 条`);
  console.log(`    拖动时间轴每帧约 ${perf.scrub.toFixed(1)}ms，修改一个图层后刷新 ${perf.edit.toFixed(0)}ms`);
  ok(perf.scrub < 60 && perf.edit < 500, '很多条弹幕时仍然流畅');
  // 时间轴默认收起：只占一行
  const rows = await page.evaluate(() => document.querySelectorAll('.tl-left .tl-row').length);
  ok(rows <= 41, `40 条弹幕收起时时间轴只有 ${rows} 行`);
  // 复制的是当前这条弹幕的代码
  await page.evaluate(() => {
    const dm = __studio.getState().project.danmakus[5];
    __studio.actions.selectDanmaku(dm.id);
    __studio.setState({ rightTab: 'code' });
  });
  await settle();
  const codeText = await page.locator('.code-view').innerText();
  ok(codeText.includes('d5 · 出现时间 12500ms') && (codeText.match(/def /g) || []).length === 25, '代码页显示的是当前这条弹幕（25 个对象）');
}

console.log('12. 显示前修改标签层级');
{
  const code = labels;
  await page.evaluate(() => __studio.setState({ dialog: 'import' }));
  await page.locator('.modal textarea').fill(code);
  await page.locator('.appear-row input').first().fill('0');
  await page.getByRole('button', { name: '导入为新工程' }).click();
  await settle();
  const zs = await page.evaluate(() =>
    [0, 1, 2].map((i) => {
      const l = __studio.layers().find((x) => x.name === 'label' + i);
      return l ? [l.props.zIndex.v, l.props.zIndex.keys, l.inPoint] : null;
    }),
  );
  ok(
    zs.every((z, i) => z && z[0] === [3, 6, 2][i] && z[1] === null && z[2] === 1000),
    `隐身阶段 set 的 zIndex 导入为初始值：${zs.map((z) => z && z[0]).join(', ')}`,
  );
  await page.evaluate((code) => {
    const stage = document.querySelector('.stage');
    const box = document.createElement('div');
    box.id = 'rawbox';
    box.style.cssText = `position:fixed;left:0;top:0;width:${stage.clientWidth}px;height:${stage.clientHeight}px;visibility:hidden;overflow:hidden`;
    document.body.appendChild(box);
    window.__raw = __studio.createCssPreview(box, code, 'raw2');
  }, code);
  const mismatch = [];
  const tops = [];
  for (const t of [1600, 2500, 4000, 5600]) {
    await page.evaluate((t) => {
      window.__raw.seek(t / 1000 + 0.0001);
      __studio.actions.setTime(t);
    }, t);
    await settle();
    const r = await page.evaluate(() => {
      const stage = document.querySelector('.stage');
      const raw = document.getElementById('rawbox');
      const z = (root, n) => {
        const el = root.querySelector('.bas-danmaku-item--' + n);
        return el ? getComputedStyle(el).zIndex + '/' + Number(getComputedStyle(el).opacity).toFixed(2) : 'gone';
      };
      const diff = [];
      for (let i = 0; i < 3; i++) {
        const a = z(stage, 'label' + i);
        const b = z(raw, 'label' + i);
        if (a !== b) diff.push(`label${i}: 编辑器 ${a} / 原代码 ${b}`);
      }
      // 画面中心最上面的是哪个标签（临时让弹幕元素可被命中）
      const s = document.createElement('style');
      s.textContent = '.stage .bas-danmaku-item, .stage .bas-danmaku-item-inner { pointer-events: auto !important }';
      document.head.appendChild(s);
      const rc = stage.getBoundingClientRect();
      const hit = document
        .elementsFromPoint(rc.left + rc.width / 2, rc.top + rc.height / 2)
        .map((e) => e.closest('.bas-danmaku-item'))
        .find(Boolean);
      s.remove();
      const top = hit ? [...hit.classList].find((c) => c.startsWith('bas-danmaku-item--')).slice(18) : null;
      return { diff, top };
    });
    mismatch.push(...r.diff.map((d) => `@${t} ${d}`));
    tops.push(r.top);
  }
  await page.evaluate(() => {
    window.__raw?.destroy();
    document.getElementById('rawbox').remove();
  });
  ok(mismatch.length === 0, '每个标签的 zIndex、透明度与原代码在引擎里一致' + (mismatch.length ? '：' + mismatch.slice(0, 4).join('；') : ''));
  ok(tops.every((n) => n === 'label1'), '画面中心最上层始终是 label1');
  const out = await page.evaluate(() => __studio.compiledFor(__studio.getState().project, __studio.getState().project.danmakus[0]).result.code);
  ok(/def text label1 \{[^}]*zIndex = 6/.test(out) && /def text label2 \{[^}]*zIndex = 2/.test(out), '导出保留标签层级');
}

console.log('13. 重叠时优先拖动选区');
{
  const ids = await page.evaluate(() => {
    const { lib } = __studio;
    const project = lib.createProject('drag-selection');
    const make = (name, left = 50) => {
      const layer = lib.createLayer('text', [], 5000, { props: { position: [left, 50], content: 'Overlap', fontSize: 8 } });
      layer.name = name;
      return layer;
    };
    const cover = make('cover');
    const back = make('back');
    const peer = make('peer', 20);
    const frozen = make('frozen', 80);
    frozen.locked = true;
    const lower = lib.createDanmaku('后方', 0, [back, peer, frozen]);
    project.danmakus = [lower, lib.createDanmaku('前方', 1000, [cover])];
    __studio.replaceProject(project);
    __studio.setState({ time: 1500, rightTab: 'props', expanded: window.__dmOpen() });
    return { lower: lower.id, cover: cover.id, back: back.id, peer: peer.id, frozen: frozen.id };
  });
  await settle();
  const stage = await page.locator('.stage').boundingBox();
  const center = [stage.x + stage.width / 2, stage.y + stage.height / 2];
  const dragOverlap = async (vertical = 0) => {
    await page.mouse.move(...center);
    await page.mouse.down();
    await page.mouse.move(center[0] + stage.width / 10, center[1] + vertical, { steps: 6 });
    await page.mouse.up();
    await settle();
    return page.evaluate(() => Object.fromEntries(__studio.layers().map((layer) => [layer.name, layer.props.position.v[0]])));
  };
  await page.locator(`[data-dm-row="${ids.lower}"] .dm-name`).click();
  const fromRow = await dragOverlap();
  ok(Math.abs(fromRow.back - 60) < 0.2 && fromRow.cover === 50 && fromRow.peer === 20, '选中弹幕条后，优先拖动这条弹幕内命中的图层');
  await page.evaluate(() => __studio.undo());
  await settle();
  await page.mouse.click(...center);
  ok(await page.evaluate((id) => __studio.getState().selLayers[0] === id, ids.cover), '单击不拖动，仍能选中盖在上面的图层');
  await page.locator(`[data-layer-id="${ids.back}"] .layer-name`).click();
  const single = await dragOverlap();
  ok(Math.abs(single.back - 60) < 0.2 && single.cover === 50, '拖动重叠区优先移动已选的下层，不改上层');
  await page.evaluate(() => __studio.undo());
  await settle();
  for (const id of [ids.peer, ids.frozen]) await page.locator(`[data-layer-id="${id}"] .layer-name`).click({ modifiers: ['Control'] });
  await page.keyboard.down('Shift');
  const group = await dragOverlap(24);
  await page.keyboard.up('Shift');
  const selection = await page.evaluate(() => __studio.getState().selLayers);
  ok(Math.abs(group.back - 60) < 0.2 && Math.abs(group.peer - 30) < 0.2 && group.frozen === 80 && group.cover === 50 && selection.length === 3, '重叠区拖动保持多选，移动量相同，锁定图层不动');
  ok(await page.evaluate(() => __studio.layer('back').props.position.v[1] === 50 && __studio.layer('peer').props.position.v[1] === 50), '按住 Shift 起拖沿主方向移动，不切换选区');
  await page.evaluate(() => __studio.undo());
  ok(await page.evaluate(() => __studio.layer('back').props.position.v[0] === 50 && __studio.layer('peer').props.position.v[0] === 20), '多选拖动一步撤销');
}

console.log('14. 单对象贝塞尔曲线');
{
  const second = await page.evaluate(() => {
    const { lib } = __studio;
    const frame = (time, value) => ({ id: lib.uid('K'), t: time, v: value, ease: { kind: 'linear' } });
    const target = lib.createLayer('text', [], 4000);
    target.name = 'targetLayer';
    target.props.position.keys = [frame(0, [20, 50]), frame(1000, [50, 50]), frame(2000, [80, 50])];
    target.props.alpha.keys = [frame(0, 0.3), frame(2000, 1)];
    target.props.zIndex.keys = [frame(0, 1), frame(2200, 2)];
    const other = lib.createLayer('button', [], 4000);
    other.name = 'other';
    other.props.alpha.keys = [frame(0, 1), frame(2000, 0)];
    window.__oneDanmaku(lib.createProject('object-ease'), [target, other], 3000);
    __studio.actions.setTime(3500);
    __studio.actions.selectLayer(target.id);
    return target.props.position.keys[1].id;
  });
  await settle();
  const heading = page.getByRole('button', { name: /贝塞尔曲线/ });
  if ((await heading.getAttribute('aria-expanded')) === 'false') await heading.click();
  const segments = page.getByLabel('属性和动画段');
  ok((await segments.locator('option').count()) === 3 && (await segments.locator('option:checked').innerText()).includes('0:03.000'), '不用选关键帧，按视频时间列出可渐变段，排除 zIndex 和末帧');
  await segments.selectOption(second);
  const handle = page.locator('.ease-svg circle').first();
  await handle.scrollIntoViewIfNeeded();
  const bounds = await handle.boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 30, bounds.y - 20, { steps: 6 });
  await page.mouse.up();
  const readCurves = () => page.evaluate(() => {
    const state = __studio.getState();
    const props = __studio.layer('targetLayer').props;
    const compiled = __studio.compiledFor(state.project, state.project.danmakus[0]);
    return {
      history: state.past.length, position: props.position.keys.map((key) => key.ease), alpha: props.alpha.keys[0].ease,
      zIndex: props.zIndex.keys[0].ease, other: __studio.layer('other').props.alpha.keys[0].ease,
      parsed: compiled.parsed.ok, code: compiled.result.code,
    };
  });
  const edited = await readCurves();
  ok(edited.history === 1 && edited.position[1].kind === 'bezier' && edited.position[0].kind === 'linear' && edited.alpha.kind === 'linear' && edited.other.kind === 'linear', '线性段可直接拖成曲线，一次拖动只改所选段且只记一步');
  const editCoord = async (index, value) => {
    const field = page.locator('.ease-coords .num').nth(index);
    await field.locator('.scrub').click();
    await field.locator('input').fill(value);
    await field.locator('input').press('Enter');
  };
  await editCoord(0, '1.2');
  await editCoord(1, '-0.56');
  const numeric = await readCurves();
  ok(numeric.position[1].x1 === 1 && numeric.position[1].y1 === -0.56 && numeric.parsed && numeric.code.includes('cubic-bezier(1,-0.56,'), '控制点 X 限制在 0~1，Y 能回弹，生成的曲线可由原引擎解析');
  const graph = await page.locator('.ease-svg').boundingBox();
  const back = await handle.boundingBox();
  ok(back.y + back.height <= graph.y + graph.height && back.y >= graph.y, '超出 0~1 的回弹控制点仍可见可拖');
  await page.locator('.ease-apply').click();
  const applied = await readCurves();
  ok(applied.history === numeric.history + 1 && applied.position[0].y1 === -0.56 && applied.alpha.y1 === -0.56 && applied.position[2].kind === 'linear' && applied.zIndex.kind === 'linear' && applied.other.kind === 'linear', '整对象应用只影响本层有效段，不改末帧、定格属性和其他图层');
  await page.evaluate(() => __studio.undo());
  ok((await readCurves()).code === numeric.code, '整对象套用可一步撤销，导出内容恢复');
  const selected = await page.evaluate(() => {
    const layer = __studio.layer('targetLayer');
    const keys = layer.props.position.keys;
    const ref = { layerId: layer.id, propId: 'position', keyId: keys[0].id };
    __studio.actions.setKeyTimes([{ ref: { ...ref, keyId: keys[1].id }, t: 10 }]);
    __studio.setState({ expanded: { ...window.__dmOpen(), [layer.id]: true }, pxPerSec: 100, snap: false });
    __studio.actions.selectKeys([ref]);
    return ref;
  });
  await settle();
  const selectedKey = page.locator(`[data-key="${selected.layerId}|position|${selected.keyId}"]`);
  await selectedKey.scrollIntoViewIfNeeded();
  const keyBox = await selectedKey.boundingBox();
  await page.mouse.move(keyBox.x + keyBox.width / 2, keyBox.y + keyBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(keyBox.x + keyBox.width / 2 + 25, keyBox.y + keyBox.height / 2, { steps: 4 });
  await page.mouse.up();
  const moved = await page.evaluate(() => __studio.layer('targetLayer').props.position.keys);
  ok(moved[0].t === 10 && moved[1].id === selected.keyId && moved[1].t === 250, '时间轴关键帧重叠时优先拖动已选关键帧');
  await page.locator(`[data-layer-id="${selected.layerId}"] .layer-name`).click();
  ok(await heading.isVisible() && await page.evaluate(() => __studio.getState().selKeys.length === 0), '选过关键帧后单击图层名可切回本对象曲线');
  await heading.click();
}

console.log('15. 关键帧调时和固定标尺');
{
  const layerId = await page.evaluate(() => {
    const { lib } = __studio;
    const project = lib.createProject('调时');
    project.comp.fps = 25;
    const layers = Array.from({ length: 28 }, (_, index) => {
      const item = lib.createLayer('text', [], 5000);
      item.name = `timing${index}`;
      return item;
    });
    const layer = layers[15];
    const frame = (t, v) => ({ id: lib.uid('K'), t, v, ease: { kind: 'linear' } });
    layer.props.position.keys = [frame(500, [10, 20]), frame(900, [50, 40])];
    layer.props.alpha.keys = [frame(500, 0), frame(1000, 1)];
    window.__oneDanmaku(project, layers, 1000);
    __studio.setState({ pxPerSec: 200, viewStart: 0, snap: false, time: 2200 });
    return layer.id;
  });
  await settle();
  const keyIds = await page.evaluate(() => {
    const { position, alpha } = __studio.layer('timing15').props;
    return [position.keys[0].id, alpha.keys[0].id, position.keys[1].id, alpha.keys[1].id];
  });
  const times = () => page.evaluate((ids) => {
    const { position, alpha } = __studio.layer('timing15').props;
    const keys = [...position.keys, ...alpha.keys];
    return ids.map((id) => keys.find((key) => key.id === id)?.t).join(',');
  }, keyIds);
  const markers = page.locator(`[data-layer-bar="${layerId}"] ~ .kf-group`);
  await markers.first().evaluate((target) => target.scrollIntoView({ block: 'center' }));
  const ruler = await page.locator('.ruler').boundingBox();
  const scroll = await page.locator('.tl-scroll').boundingBox();
  const head = await page.locator('.cti-head').boundingBox();
  ok(await page.locator('.tl-scroll').evaluate((el) => el.scrollTop > 100) && ruler.y === scroll.y && head.y === ruler.y + 12, '长列表滚动后标尺与时间指针头部固定在顶部');
  await page.mouse.click(ruler.x + 10 + 500, ruler.y + 12);
  ok(await page.evaluate(() => __studio.getState().time === 2500), '滚动后点击标尺仍可定位');
  await markers.first().click();
  const field = page.locator('.key-time input');
  ok((await field.inputValue()) === '1500' && await page.evaluate(() => __studio.getState().selKeys.length === 2), '收起图层的菱形选中同一时间的所有属性');
  await field.fill('+80');
  await field.press('Enter');
  ok((await times()) === '580,580,900,1000', '用带符号的毫秒数整体平移');
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('Alt+Shift+ArrowLeft');
  ok((await times()) === '220,220,900,1000', 'Alt 方向键移一帧，加 Shift 移十帧');
  await page.locator('.key-time button', { hasText: '+1帧' }).click();
  ok((await times()) === '260,260,900,1000', '调时按钮按工程帧率微调');
  await field.fill('1.6s');
  await field.press('Enter');
  await field.fill('2000');
  await field.press('Escape');
  ok((await times()) === '600,600,900,1000', '视频时间转换为弹幕局部时间，Esc 放弃草稿');
  await markers.nth(1).click({ modifiers: ['Shift'] });
  await page.locator('.key-time button', { hasText: '对齐指针' }).click();
  ok((await times()) === '1500,1500,1800,1000', '不同时间的关键帧对齐指针时保留间距');
  await page.keyboard.press('Control+z');
  ok((await times()) === '600,600,900,1000', '整组调时可一步撤销');
  await markers.first().click();
  const marker = await markers.first().boundingBox();
  await page.mouse.move(marker.x + 5, marker.y + 5);
  await page.mouse.down();
  await page.mouse.move(marker.x + 35, marker.y + 5, { steps: 5 });
  await page.mouse.up();
  ok((await times()) === '750,750,900,1000', '拖动收起图层的菱形同步移动多个属性');
}

const resultsDir = resolve(rootDir, 'test-results');
mkdirSync(resultsDir, { recursive: true });

await page.evaluate((proj) => {
  __studio.replaceProject(__studio.lib.normalizeProject(proj));
  __studio.setState({ rightTab: 'props', expanded: window.__dmOpen() });
  __studio.actions.setTime(1800);
  const a = __studio.layers().find((l) => l.name === 'a');
  __studio.setState({ selLayers: [a.id], expanded: { ...window.__dmOpen(), [a.id]: true }, viewStart: 0 });
}, e2eProject);
await settle();
await page.screenshot({ path: resolve(resultsDir, 'e2e-screenshot.png') });
console.log('  截图：test-results/e2e-screenshot.png');

ok(errors.length === 0, '页面没有报错' + (errors.length ? '：' + errors.slice(0, 3).join(' | ') : ''));
try {
  await editorChecks(browser, url, ok);
} finally {
  await cleanup();
}
console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
process.exit(failed ? 1 : 0);
