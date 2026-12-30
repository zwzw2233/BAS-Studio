import { readFile } from 'node:fs/promises';

// 无声的单声道 8 位 PCM 测试文件，无需仓库样本或真实媒体。
function silentWav(seconds) {
  const bytes = seconds * 8000;
  const buffer = Buffer.alloc(44 + bytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + bytes, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(8000, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(bytes, 40);
  buffer.fill(128, 44);
  return { name: 'reference.wav', mimeType: 'audio/wav', buffer };
}

/** 使用独立的临时浏览器上下文，不读写个人的项目或剪贴板。 */
export async function editorChecks(browser, url, ok) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  context.on('page', (p) => {
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  });
  context.setDefaultTimeout(6500);
  const page = await context.newPage();
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const top = page.locator('.topbar');
  const modal = page.getByRole('dialog');
  const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60)))));
  const download = async (trigger) => {
    const [file] = await Promise.all([page.waitForEvent('download'), trigger()]);
    return readFile(await file.path(), 'utf8');
  };
  const state = () => page.evaluate(() => {
    const s = __studio.getState();
    return { time: s.time, playing: s.playing, range: s.range, project: s.project, sel: s.selLayers, dialog: s.dialog, status: s.saveStatus };
  });
  const load = async () => {
    await page.goto(url);
    await page.waitForSelector('.stage');
    await settle();
  };

  try {
    console.log('16. 直接编辑、预览和文件');
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (s) => { window.__copy = s; } } });
    });
    await load();
    const title = page.locator('.bas-danmaku-item--title .bas-danmaku-item-inner');
    ok(await title.isVisible() && (await state()).time > 1200, '首次打开即看到示例中的内容');
    const box = await title.boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    const content = page.locator('.main-content textarea');
    ok(await content.evaluate((e) => e === document.activeElement && e.selectionStart === 0 && e.selectionEnd === e.value.length), '双击舞台文字直接选中内容');
    await page.keyboard.insertText('编辑器测试');
    const json = JSON.parse(await download(() => page.keyboard.press('Control+s')));
    ok(json.danmakus[0].layers[0].props.content.v === '编辑器测试', '文字框内 Ctrl+S 下载刚输入的内容');
    await page.locator('.viewer-foot input[type="file"]').setInputFiles(silentWav(10));
    await page.waitForFunction(() => __studio.getState().video.duration === 10000);
    ok((await state()).project.comp.duration === 10000 && await page.locator('.stage video').evaluate((el) => el.hidden),
      '载入较长的纯音频会延长时间轴并保留工程背景');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => document.querySelector('.stage video').currentTime > 2);
    await page.keyboard.press('Control+z');
    await settle();
    const undone = await state();
    ok(!undone.playing && !undone.project.video.fileName && undone.project.comp.duration === json.comp.duration
      && !await page.locator('.stage video').count(), '播放中撤销载入，一步释放参考音频并还原时长');
    await page.waitForFunction(() => __studio.getState().saveStatus === 'saved');
    await page.evaluate(() => __studio.replaceProject(__studio.lib.createProject('空工程'), true));
    await button('添加文本').click();
    ok(await content.evaluate((e) => e === document.activeElement && e.getBoundingClientRect().top < innerHeight), '空工程新建文字时可直接输入');
    await page.keyboard.insertText('Demo A');
    await page.keyboard.press('Escape');
    await page.evaluate(() => __studio.actions.setProp(__studio.layers()[0].id, 'position', [25, 70]));
    await settle();
    await page.getByTitle('水平和垂直居中').click();
    await settle();
    const centered = (await state()).project.danmakus[0].layers[0].props.position.v;
    ok(centered.every((v) => Math.abs(v - 50) < 0.4), '图层按画面实际边界居中');
    await page.getByRole('button', { name: /快捷动效/ }).click();
    await page.getByLabel('动效阶段').selectOption('both');
    await button('淡化').click();
    const motion = (await state()).project.danmakus[0].layers[0].props.alpha.keys;
    ok(motion.map((k) => k.t).join() === '0,400,2600,3000', '入场和退场生成普通关键帧');
    await page.keyboard.press('Control+z');
    ok(!(await state()).project.danmakus[0].layers[0].props.alpha.keys, '整组动效可一步撤销');
    const originalSize = await page.locator('.stage').boundingBox();
    await page.keyboard.press('f');
    await settle();
    ok((await page.locator('.stage').boundingBox()).width > originalSize.width && await page.getByLabel('预览进度').isVisible(), 'F 最大化预览并保留播放进度控制');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Escape');
    await settle();
    ok((await state()).project.danmakus[0].layers.length === 1 && await page.locator('.timeline').isVisible(), '最大化期间防止误删，Esc 恢复编辑布局');
    await page.getByTitle('锁定图层', { exact: true }).click();
    await page.keyboard.press('Delete');
    ok(await content.isDisabled() && (await state()).project.danmakus[0].layers.length === 1, '锁定图层时禁用属性，Delete 不会删除');
    await button('解锁', page.locator('.insp')).click();
    ok(await content.isEnabled(), '在属性面板解锁后可继续编辑');
    await page.getByTitle('展开属性', { exact: true }).click();
    await page.getByTitle('展开图层时只显示已有关键帧的属性').click();
    ok(await page.locator('.prop-left').count() === 0, '只显示已动画的属性时隐藏静态属性');
    await page.getByTitle('展开图层时只显示已有关键帧的属性').click();
    await page.getByTitle('展开属性', { exact: true }).click();
    await page.keyboard.press('Shift+Space');
    await page.waitForFunction(() => __studio.getState().playing);
    ok((await state()).range.end === 3000, '快捷键预览选中图层');
    await page.keyboard.press('Space');
    await page.keyboard.press('Alt+o');
    ok(!(await state()).range, '清除预览区间不改变工程');
    await page.evaluate(() => __studio.actions.setTime(500));
    await page.keyboard.press('i');
    await page.evaluate(() => __studio.actions.setTime(900));
    await page.keyboard.press('o');
    await page.keyboard.press('Space');
    await page.waitForTimeout(550);
    const looping = await state();
    ok(looping.playing && looping.time >= 500 && looping.time < 900, '播放经过终点后仍在 I / O 区间内');
    await page.evaluate(() => __studio.setState({ loop: false }));
    await page.waitForFunction(() => !__studio.getState().playing);
    ok((await state()).time === 900, '取消循环后在区间终点停止');

    console.log('17. 多条字幕、查找和逐条复制');
    await button('导入', top).click();
    const source = modal.locator('textarea');
    await source.fill('[00:01.20]内容 A\n[00:02.50]内容 B\n[01:00.33]内容 C');
    await modal.getByText('已识别 3 条弹幕').waitFor();
    await modal.getByLabel('整体平移').fill('200');
    await button('导入为新工程', modal).click();
    const batch = await state();
    ok(batch.project.danmakus.map((d) => d.start).join() === '1400,2700,60530' && !batch.range, '歌词批量导入使用修改后的偏移，替换后清空旧区间');
    await page.keyboard.press('Control+f');
    await modal.getByLabel('查找内容').fill('内容 C');
    await page.keyboard.press('Enter');
    await settle();
    ok((await state()).time === 60530 && await content.inputValue() === '内容 C' && await page.locator('.cti').isVisible(), '查找结果自动滚动时间轴并选中图层');
    const fit = page.getByTitle('整个时间轴放进视野');
    await fit.click();
    await settle();
    const clip = page.locator('.layer-bar.sel');
    const fullWidth = (await clip.boundingBox()).width;
    await fit.click({ modifiers: ['Shift'] });
    await settle();
    const zoomed = await clip.boundingBox();
    const track = await page.locator('.tl-right').boundingBox();
    ok(zoomed.width > fullWidth * 3 && zoomed.x >= track.x && zoomed.x + zoomed.width <= track.x + track.width + 1,
      'Shift 点击适配放大所选片段，保留完整起止位置');
    await fit.click();
    await settle();
    ok(Math.abs((await clip.boundingBox()).width - fullWidth) < 1 && (await state()).time === 60530, '再次适配恢复整个时间轴且不移动播放头');
    await button('查找').click();
    await modal.getByLabel('查找内容').fill('内容');
    await button('替换文字', modal).click();
    await modal.getByLabel('替换成').fill('测试');
    page.once('dialog', (d) => d.accept());
    await modal.getByRole('button', { name: /全部替换/ }).click();
    ok((await state()).project.danmakus.every((d) => d.layers[0].props.content.v.startsWith('测试')), '批量替换多条正文');
    await page.keyboard.press('Control+z');
    ok((await state()).project.danmakus.every((d) => d.layers[0].props.content.v.startsWith('内容')), '批量替换一步撤销');
    await button('清单', top).click();
    const first = modal.locator('.queue-item').first();
    await first.locator('.copy-ms').click();
    ok(await page.evaluate(() => window.__copy === '1400'), '清单只复制毫秒数');
    await first.locator('.copy-bas').click();
    ok(await page.evaluate(() => window.__copy.includes('内容 A') && !window.__copy.includes('内容 B')), '清单只复制单条代码');
    await modal.getByText('隐藏已复制').click();
    ok(await modal.locator('.queue-item').count() === 2, '时间和代码均复制成功后可隐藏');
    const all = await download(() => button('全部导出 TXT', modal).click());
    await button('完成', modal).click();
    await button('导入', top).click();
    await source.fill(all);
    await modal.getByText('已识别 3 条弹幕').waitFor();
    await button('导入为新工程', modal).click();
    const again = await state();
    ok(again.project.danmakus.map((d) => d.start).join() === '1400,2700,60530' && again.project.danmakus[1].layers[0].props.content.v === '内容 B',
      '全部导出的 TXT 可重新作为多条弹幕导入');
    await button('导入', top).click();
    await source.fill('[00:02.00]A\n格式错误');
    await button('批量加入', modal).click();
    ok(await modal.getByRole('alert').isVisible() && (await state()).project.danmakus.length === 3, '含坏行的导入没有写入半个批次');
    await page.keyboard.press('Escape');

    console.log('18. 窄屏工作区和草稿保护');
    for (const [width, height] of [[1366, 768], [1024, 768], [900, 620], [800, 560], [844, 390], [568, 320], [390, 844], [320, 568]]) {
      await page.setViewportSize({ width, height });
      await settle();
      const layout = await page.evaluate(() => {
        const fit = (selector) => {
          const el = document.querySelector(selector);
          return el.scrollWidth <= el.clientWidth + 2;
        };
        const stage = document.querySelector('.stage');
        return { fit: ['.app', '.topbar', '.tl-toolbar'].every(fit), width: stage.clientWidth, height: stage.clientHeight };
      });
      ok(layout.fit && layout.width > 145 && layout.height > 80, width + 'px 工作区适配 ' + JSON.stringify(layout));
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await button('文本', top).click();
    await content.fill('窄屏编辑');
    await button('代码', page.locator('.tabs')).click();
    ok(await page.locator('.code-view').isVisible() && await page.locator('.stage').isVisible(), '窄屏可以直接切换到代码并保留舞台');
    await button('时间轴', page.locator('.tabs')).click();
    ok(await page.locator('.timeline').isVisible(), '窄屏可回到时间轴');
    await page.setViewportSize({ width: 1220, height: 800 });
    await page.evaluate(() => {
      const f = new File(['// A · 出现时间 3075ms · BAS Studio 生成\ndef text a { content = "A" }'], 'test.bas.txt');
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(f);
      document.querySelector('.app').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    });
    ok(await modal.getByLabel('出现时间').inputValue() === '3075' && await modal.getByLabel('弹幕名字').inputValue() === 'A', '拖入单条导出文件时恢复名称与出现毫秒');
    await page.keyboard.press('Escape');
    await button('导入', top).click();
    ok(await source.inputValue() === '', '再次手动导入时不复用已关闭的文件');
    await page.keyboard.press('Escape');
    await page.evaluate(() => __studio.actions.setTime(2631));
    await page.waitForFunction(() => __studio.getState().saveStatus === 'saved');
    await page.reload();
    await page.waitForSelector('.stage');
    ok((await state()).time === 2631 && await content.inputValue() === '窄屏编辑', '刷新保留当前工程的播放头与选中图层');
    await page.locator('.save-indicator').click();
    const history = modal.locator('.list-row', { hasText: '空工程' }).filter({ hasText: 'Demo A' });
    await history.first().getByText('恢复').click();
    ok((await state()).project.danmakus[0].layers[0].props.content.v === 'Demo A', '切换前的工程可以从本地备份恢复');
    await page.waitForFunction(() => __studio.getState().saveStatus === 'saved');
    const second = await context.newPage();
    await second.goto(url);
    await second.waitForSelector('.stage');
    await second.locator('.proj-name').fill('另一页的新版本');
    await page.waitForFunction(() => __studio.getState().saveStatus === 'conflict');
    await page.locator('.proj-name').fill('旧页面');
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.waitForTimeout(740);
    ok(await second.evaluate(() => JSON.parse(localStorage.getItem('bas-studio-public:autosave')).name === '另一页的新版本'), '旧页面的后续编辑不会顶掉新草稿');
    await second.close();

    const old = await browser.newContext();
    const migration = await old.newPage();
    await migration.addInitScript(() => {
      localStorage.setItem('bas-studio-public:autosave', JSON.stringify({
        format: 'bas-studio-project', version: 1, name: '旧格式', video: { offset: 14000 },
        layers: [{ type: 'text', name: 'old', props: { content: { v: '迁移检查' } }, inPoint: 0, outPoint: 3000 }],
      }));
    });
    await migration.goto(url);
    await migration.waitForSelector('.bas-danmaku-item--old');
    ok(await migration.evaluate(() => __studio.getState().time === 14000 && __studio.getState().project.danmakus[0].start === 14000),
      '旧版单弹幕草稿在原始偏移时刻可见');
    await old.close();

    const long = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const timeline = await long.newPage();
    timeline.setDefaultTimeout(8000);
    await timeline.goto(url);
    await button('导入', timeline.locator('.topbar')).click();
    const lines = Array.from({ length: 300 }, (_, i) =>
      '[' + String(Math.floor(i / 5)).padStart(2, '0') + ':' + String(i % 5 * 12).padStart(2, '0') + '.250]字幕测试 ' + i);
    await timeline.locator('.import-source').fill(lines.join('\n'));
    await timeline.getByText('已识别 300 条弹幕', { exact: true }).waitFor();
    await button('导入为新工程', timeline).click();
    await timeline.getByTitle('整个时间轴放进视野').click();
    ok(await timeline.locator('.dm-bar.short').count() === 300, '近一小时的 300 条字幕可以全部缩入视野');
    await timeline.keyboard.press('Control+f');
    await timeline.getByLabel('查找内容').fill('字幕测试 290');
    await timeline.keyboard.press('Enter');
    await timeline.getByTitle('整个时间轴放进视野').click({ modifiers: ['Shift'] });
    await timeline.waitForFunction(() => __studio.getState().saveStatus === 'saved');
    await timeline.reload();
    await timeline.waitForSelector('.main-content textarea');
    await timeline.waitForSelector('.cti');
    ok(await timeline.evaluate(() => {
      const track = document.querySelector('.tl-scroll').getBoundingClientRect();
      const row = document.querySelector('.tl-row.sel')?.getBoundingClientRect();
      return __studio.getState().time === 3480250 && document.querySelector('.main-content textarea').value === '字幕测试 290'
        && row && row.top >= track.top + 25 && row.bottom <= track.bottom + 1;
    }), '长工程刷新后，播放头、选中层和列表同时回到第 291 条');
    const jump = timeline.locator('.dm-start').nth(289);
    await jump.click();
    ok(await jump.innerText() === '57:48.250' && await timeline.evaluate(() => __studio.getState().time === 3468250),
      '长工程的行时间与播放头格式一致，点击可精确跳转');
    await long.close();

    const isolated = await browser.newContext();
    const blocked = await isolated.newPage();
    await blocked.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new Error('storage denied'); } });
    });
    await blocked.goto(url);
    await blocked.waitForSelector('.stage');
    await blocked.locator('.topbar').getByRole('button', { name: '文本', exact: true }).click();
    ok(await blocked.locator('.main-content textarea').isVisible() && await blocked.locator('.save-indicator').innerText() === '未保存',
      '浏览器阻止存储时仍可编辑并给出可见警告');
    await isolated.close();
    ok(!errors.length, '新流程无浏览器报错' + errors.slice(0, 3).join(' | '));
  } finally {
    await context.close();
  }
}
