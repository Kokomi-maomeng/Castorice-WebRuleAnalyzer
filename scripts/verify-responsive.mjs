import assert from 'node:assert/strict';
import path from 'node:path';

const close = (page, label) => page.getByRole('button', { name: label, exact: true });
const dialog = (page, label) => page.getByRole('dialog', { name: label, exact: true });
const zoomFactors = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

export async function verifyWheelZoom(page) {
  const percentage = page.locator('.titlebar-zoom-value');
  const viewport = () => page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]);
  const original = await viewport();
  await page.mouse.move(240, 170);
  await page.keyboard.down('Control');
  try {
    for (const [dy, percent] of [[-120, 110], [120, 100]]) {
      await page.mouse.wheel(0, dy);
      await percentage.filter({ hasText: percent + '%' }).waitFor();
      assert.equal(await percentage.getAttribute('aria-expanded'), 'true');
      assert.equal(await page.evaluate(() => Number(getComputedStyle(document.body).zoom)), percent / 100);
      assert.deepEqual(await viewport(), original, 'Host page zoom must stay unchanged');
    }
  } finally {
    await page.keyboard.up('Control');
  }
  await page.keyboard.press('Control+0');
  await page.locator('.titlebar-zoom-value[aria-expanded="false"]').waitFor();
}

async function setZoom(page, steps) {
  await page.keyboard.press('Control+0');
  for (let step = 0; step < Math.abs(steps); step++) {
    await page.keyboard.press(steps < 0 ? 'Control+-' : 'Control+=');
  }
  await page.waitForFunction(factor =>
    Number(document.documentElement.style.getPropertyValue('--app-zoom')) === factor,
    zoomFactors[4 + steps]);
}

async function reachable(control) {
  await control.scrollIntoViewIfNeeded();
  await control.click({ trial: true });
  const bounds = await control.boundingBox();
  assert(bounds && bounds.width > 0 && bounds.height > 0);
}

export async function verifyPageFind(page, output) {
  const search = page.getByRole('search', { name: '页面查找' });
  const input = search.getByRole('textbox', { name: '查找页面文字' });
  const toggle = close(page, '页面查找');
  await toggle.click();
  await input.waitFor();
  await toggle.click();
  await search.waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+f');
  await input.waitFor();
  const initial = await search.boundingBox();
  const viewport = page.viewportSize();
  assert(Math.abs(initial.x + initial.width / 2 - viewport.width / 2) < 4 && initial.y < viewport.height / 4,
    'Page find opens at the upper center');
  assert(await input.evaluate(el => el === document.activeElement), 'Page find focuses its input');
  await input.fill('重置工作区');
  await search.getByText('1 / 1', { exact: true }).waitFor();
  await input.fill('NO-UI-MATCH.example.invalid');
  await search.getByText('无匹配', { exact: true }).waitFor();
  await input.fill('重置工作区');
  await search.getByText('1 / 1', { exact: true }).waitFor();
  const handle = await close(search, '移动查找栏').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 135, handle.y + handle.height / 2 + 120, { steps: 10 });
  await page.mouse.up();
  // WebKit may deliver the last pointer move before React commits its position.
  await page.waitForFunction(({x, y}) => {
    const moved = document.querySelector('.page-find-bar')?.getBoundingClientRect();
    return moved && moved.x > x + 95 && moved.y > y + 85;
  }, initial, {timeout: 3000});
  await page.setViewportSize({ width: 320, height: 260 });
  const small = await search.boundingBox();
  assert(small.x >= 0 && small.y >= 0 && small.x + small.width <= 320 && small.y + small.height <= 260, 'Dragged search stays within resized viewport');
  if (output) await page.screenshot({ path: path.join(output, 'page-find-compact.png') });
  await page.keyboard.press('Escape');
  await search.waitFor({ state: 'hidden' });
  await page.setViewportSize(viewport);
}

export async function verifyModes(page) {
  const group = page.getByRole('radiogroup', { name: '扫描模式' });
  const address = page.getByRole('textbox', { name: '要分析的网站' });
  const [groupBounds, addressBounds] = await Promise.all([group.boundingBox(), address.boundingBox()]);
  assert(groupBounds.x + groupBounds.width < addressBounds.x, 'Scan mode precedes address on desktop');
  const quick = group.getByRole('radio', { name: '快速' });
  const depth = group.getByRole('radio', { name: '深度' });
  const hint = page.getByRole('tooltip').filter({ hasText: '同源链接' });
  await depth.hover();
  await hint.waitFor();
  assert(await quick.isChecked(), 'Hover does not change mode');
  const saved = mode => page.waitForResponse(r => r.url().endsWith('/api/settings/scan-mode') &&
    r.ok() && r.request().postDataJSON().mode === mode);
  const rememberDepth = saved('explore');
  await depth.click();
  await page.mouse.move(0, 0);
  await hint.waitFor();
  assert(await depth.isChecked(), 'Click selects the mode and pins its hint');
  await address.click();
  await hint.waitFor({ state: 'hidden' });
  await rememberDepth;
  await page.reload();
  await depth.waitFor();
  assert(await depth.isChecked(), 'The last selection survives a reload without a scan');
  assert.equal(await address.inputValue(), '');
  const rememberQuick = saved('quick');
  await quick.click();
  await rememberQuick;
  await address.click();
}

export async function verifyEmptyWorkspace(page) {
  const viewport = page.viewportSize();
  const layouts = [];
  async function measure() {
    const boxes = await page.locator('.workspace-empty').evaluateAll(nodes => nodes.map(node => {
      const center = el => {
        const r = el.getBoundingClientRect();
        return r.top + r.height / 2;
      };
      return { icon: center(node.querySelector('svg')), text: center(node.lastElementChild) };
    }));
    const [left, right] = boxes;
    assert(left.icon && right.icon && Math.abs(left.icon - right.icon) < 1 &&
      Math.abs(left.text - right.text) < 1, 'Blank panel alignment: ' + JSON.stringify(boxes));
    return { icon: Math.abs(left.icon - right.icon), text: Math.abs(left.text - right.text) };
  }
  for (const [index, zoom] of zoomFactors.entries()) {
    const width = Math.ceil((index % 2 ? 854 : 1440) * zoom);
    const height = Math.ceil((index % 3 ? 720 : 480) * zoom);
    await page.setViewportSize({ width, height });
    await setZoom(page, index - 4);
    layouts.push({ width, height, zoom, delta: await measure() });
  }
  await setZoom(page, 0);
  await page.setViewportSize({ width: 851, height: 530 });
  await close(page, '搜索域名').click();
  await measure();
  await close(page, '关闭域名搜索').click();
  await page.setViewportSize({ width: 390, height: 700 });
  await close(page, '实时分析').click();
  const flow = page.locator('#analysis-flow');
  assert(await flow.evaluate(node => {
    const panel = node.getBoundingClientRect();
    const prompt = node.querySelector('.workspace-empty').getBoundingClientRect();
    return prompt.height > 0 && Math.abs(panel.top + panel.height / 2 - prompt.top - prompt.height / 2) < 1;
  }), 'The single visible analysis prompt stays centered');
  await page.setViewportSize(viewport);
  await measure();
  return layouts;
}

// Keep both pairs of settings aligned and their scope hints readable.
export async function verifyDefaultsLayout(page, resize = true) {
  const original = page.viewportSize();
  const groups = page.locator('.software-settings-dialog .defaults-group');
  await groups.first().waitFor();
  try {
    for (const width of resize ? [1264, 790, 705, 670, 620, 390, 320] : [null]) {
      if (resize) await page.setViewportSize({ width, height: 792 });
      const pair = await groups.evaluateAll(nodes => nodes.map(group => {
        const rect = el => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return { x, y, width, height, center: y + height / 2 };
        };
        const content = group.closest('.settings-content');
        const style = getComputedStyle(content);
        const available = content.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return {
          available,
          card: rect(group),
          hint: group.querySelector('.defaults-hint').innerText,
          labels: [...group.querySelectorAll('label')].map(n => n.scrollWidth - n.clientWidth),
          fields: Array.from(group.querySelectorAll('.MuiFilledInput-root'), rect),
        };
      }));
      assert.equal(pair.length, 2);
      const [a, b] = pair;
      const equal = (left, right, name) =>
        assert(Math.abs(left - right) < 1, [width || 'native', name, left, right].join(' '));
      for (const c of pair) {
        assert.equal(c.fields.length, 2);
        assert(c.labels.every(px => px <= 1), 'Clipped label ' + JSON.stringify(c));
        if (c.available < 480) {
          equal(c.fields[0].x, c.fields[1].x, 'stacked fields');
          assert(c.fields[1].y >= c.fields[0].y + c.fields[0].height);
        } else {
          equal(c.fields[0].y, c.fields[1].y, 'paired fields');
          assert(c.fields[0].x + c.fields[0].width < c.fields[1].x);
        }
      }
      assert(a.card.y + a.card.height < b.card.y);
      assert(a.hint.includes('Clash / Mihomo YAML') && b.hint.includes('0'));
      for (const i of [0, 1]) {
        equal(a.fields[i].x, b.fields[i].x, 'field left ' + i);
        equal(a.fields[i].width, b.fields[i].width, 'field width ' + i);
        equal(a.fields[i].height, b.fields[i].height, 'field height ' + i);
      }
    }
  } finally {
    if (resize) await page.setViewportSize(original);
  }
}

export async function verifySettings(page) {
  const settings = dialog(page, '软件设置');
  const section = name => close(settings, name);
  const radio = name => settings.getByRole('radio', { name, exact: true });
  const cards = settings.locator('.scan-grid .settings-field');
  const accent = () => page.locator('.titlebar-brand svg').evaluate(node => getComputedStyle(node).color);
  async function checkThemeIcons() {
    const expected = await accent();
    for (const name of ['显示模式', '主题色彩']) {
      assert.equal(await section(name).locator('svg').first().evaluate(node => getComputedStyle(node).color), expected);
    }
  }
  const original = await accent();
  await close(page, '软件设置').click();
  await settings.waitFor();
  assert.equal(await section('扫描配置').getAttribute('aria-expanded'), 'false');
  assert.equal(await settings.getByRole('tablist').count(), 0);
  await section('扫描配置').click();
  const quick = settings.getByRole('tab', { name: '快速', exact: true });
  const deep = settings.getByRole('tab', { name: '深度', exact: true });
  await quick.click();
  const duration = settings.getByRole('textbox', { name: '总时长 / 秒' });
  const input = await duration.elementHandle();
  const initial = await duration.inputValue();
  assert.equal(await settings.getByRole('spinbutton').count(), 0);
  assert.equal(await duration.getAttribute('inputmode'), 'numeric');
  for (const key of ['ArrowUp', 'ArrowDown']) {
    await duration.press(key);
    assert.equal(await duration.inputValue(), initial);
  }
  await quick.press('ArrowRight');
  assert.equal(await deep.getAttribute('aria-selected'), 'true');
  await deep.press('ArrowLeft');
  assert.equal(await quick.getAttribute('aria-selected'), 'true');
  const pane = settings.locator('.settings-content');
  const scrollTop = () => pane.evaluate(node => node.scrollTop);
  const top = await scrollTop();
  await section('主题风格').click();
  await page.waitForTimeout(350);
  assert.equal(await scrollTop(), top, 'Expanding a visible section leaves the viewport in place');
  const [parent, child] = await Promise.all([section('主题风格').boundingBox(), section('显示模式').boundingBox()]);
  assert(child.x > parent.x && child.width < parent.width, 'Theme subsections are indented');
  await section('主题风格').click();
  let firstRowOffset;
  for (const [name, numbers] of [['快速', 4], ['深度', 7], ['自行交互', 3]]) {
    const tab = settings.getByRole('tab', { name, exact: true });
    if (!await tab.isEnabled()) continue;
    await tab.click();
    assert(await input.evaluate(node => node.isConnected), name + ' retains common fields');
    const boxes = await cards.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
    assert.equal(boxes.length, numbers + 3);
    const [dns, provider, proxy, first, second, third] = boxes;
    const near = (a, b) => Math.abs(a - b) < 1;
    firstRowOffset ??= first.y - dns.y;
    assert(near(first.y - dns.y, firstRowOffset), 'Changing scan mode keeps common rows in place');
    assert(boxes.slice(3, 3 + Math.min(4, numbers)).every(b => near(b.y, first.y)), name + ' first row');
    assert(dns.bottom < first.y && near(dns.y, proxy.y) && near(dns.y, provider.y));
    assert(near(dns.x, first.x) && near(provider.x, second.x) && near(proxy.x, third.x));
    assert(near(dns.width, first.width) && near(provider.width, first.width) && near(dns.height, first.height));
    assert(near(proxy.width, second.right - first.left), name + ' double-width proxy');
  }
  await section('扫描配置').click();
  await section('浏览器与会话').click();
  const picker = settings.getByRole('combobox', {name: '采集浏览器'});
  const [select, clear] = await Promise.all([picker.boundingBox(), section('清理残留会话').boundingBox()]);
  assert(clear.x > select.x + select.width && Math.abs(clear.y - select.y) < 5, 'Session cleanup next to browser picker');
  await section('主题风格').click();
  await section('显示模式').click();
  await section('主题色彩').click();
  assert.equal(await settings.getByRole('radiogroup', {name: '主题色彩'}).getByRole('radio').count(), 10);
  await radio('深色').check();
  await radio('深海青').check();
  assert.equal(await accent(), 'rgb(77, 218, 217)');
  await checkThemeIcons();
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#4ddad9');
  await radio('浅色').check();
  assert.equal(await accent(), 'rgb(0, 106, 106)');
  await checkThemeIcons();
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#006a6a');
  await section('数据与日志').click();
  await verifyDefaultsLayout(page);
  const groups = settings.locator('.defaults-group');
  assert.deepEqual(await groups.evaluateAll(nodes => nodes.map(n =>
    [n.getAttribute('aria-label'), n.querySelectorAll('.settings-field').length]
  )), [['导出', 2], ['日志', 2]]);
  const format = settings.getByRole('combobox', { name:'默认导出格式' });
  await format.click();
  await page.getByRole('option', { name:'纯域名 TXT', exact:true }).click();
  const policy = settings.getByRole('textbox', { name:'策略组名称', exact:true });
  assert(await policy.isEditable());
  assert.equal(await groups.first().locator('.defaults-hint').innerText(), '仅用于 Clash / Mihomo YAML');
  await settings.getByRole('combobox', { name:'默认显示日志级别', exact:true }).waitFor();
  assert.equal(await format.innerText(), '纯域名 TXT');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 650 });
    await reachable(radio('岩灰蓝'));
    await reachable(settings.getByRole('link', {name: 'GitHub 项目'}));
    assert(await settings.locator('.settings-content').evaluate(n => n.scrollWidth <= n.clientWidth + 1));
  }
  await section('取消').click();
  await settings.waitFor({state:'hidden'});
  assert.equal(await accent(), original, 'Cancel restores the workspace palette');
  await page.setViewportSize({width: 1220, height: 800});
}

export async function verifyRuleLibrary(page, output) {
  const source = {
    id: 'v2fly', name: 'v2fly', status: 'ready', loaded_count: 1, category_count: 1,
    version: '0123456789abcdef', license: 'MIT',
    repository: 'https://github.com/v2fly/domain-list-community',
  };
  const raw = '# QA\ndomain:example.com\nfull:search.example.com\n';
  const category = {
    id: 'v2fly:example', source: source.id, name: 'Example', format: 'text',
    path: 'data/example', version: source.version, loaded: true, rule_count: 2, raw, warnings: [],
  };
  let cleared = 0;
  const routes = [
    [/\/api\/rules\/sources(?:\?compact=true)?$/, () => [{ ...source, status: cleared ? 'not_initialized' : 'ready', category_count: cleared ? 0 : 1 }]],
    [/\/api\/rules\/categories\?/, () => cleared ? [] : [category]],
    [/\/api\/rules\/content\?/, () => category],
    [/\/api\/rules\/cache$/, (request) => {
      assert.equal(request.method(), 'DELETE');
      cleared++;
      return { cleared: true };
    }],
  ];
  for (const [url, respond] of routes) await page.route(url, route => route.fulfill({ json: { data: respond(route.request()) } }));

  const library = dialog(page, '开源规则库');
  const settings = library.getByRole('complementary', { name: '规则库设置' });
  const editor = library.getByRole('textbox', { name: '规则原文编辑区' });
  const openPanel = () => close(library.locator('.rule-reader-toolbar'), '展开规则库设置');
  const emptyAction = close(library.locator('.category-list'), '展开规则库设置');
  const closePanel = () => close(library, '收起规则库设置');
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await close(page, '开源规则库').click();
    await library.getByRole('button', { name: /Example/ }).click();
    await editor.waitFor();
    const filter = close(library, '规则来源筛选');
    const card = close(library, '筛选 v2fly');
    const sampling = await library.evaluateHandle(root => {
      const state = { frames: 0, scroll: false, done: false };
      function sample() {
        if (state.done) return;
        state.frames++;
        for (const el of root.querySelectorAll('.library-filter, .library-filter *')) {
          const style = getComputedStyle(el);
          if ((/auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight)
            || (/auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth)) state.scroll = true;
        }
        requestAnimationFrame(sample);
      }
      sample();
      return state;
    });
    await filter.click();
    const checkbox = library.getByRole('checkbox', { name: 'v2fly', exact: true });
    await checkbox.check();
    assert.equal(await card.getAttribute('aria-pressed'), 'true');
    await close(library, '取消所有筛选').click();
    assert(!await checkbox.isChecked());
    await page.keyboard.press('Escape');
    assert.equal(await filter.getAttribute('aria-expanded'), 'false');
    await card.click();
    await filter.click();
    assert(await checkbox.isChecked());
    await library.locator('.library-toolbar').click();
    assert.equal(await filter.getAttribute('aria-expanded'), 'false');
    await page.waitForTimeout(360);
    assert(await sampling.evaluate(state => {
      state.done = true;
      return state.frames > 1 && !state.scroll;
    }), 'Filter animation exposed a scroll bar');
    await sampling.dispose();
    await card.click();
    assert.equal(await card.getAttribute('aria-pressed'), 'false');
    const divider = library.getByRole('separator', { name: '调整规则分类列表宽度' });
    const [reader, panel, copy, toggle] = await Promise.all([
      editor.boundingBox(), settings.boundingBox(), close(library, '复制').boundingBox(), closePanel().boundingBox(),
    ]);
    assert(panel.x >= reader.x + reader.width && toggle.x >= copy.x + copy.width, 'Settings and their toggle are to the right');
    assert.equal(await library.getByRole('dialog', { name: '规则库设置' }).count(), 0);
    const initialWidth = Number(await divider.getAttribute('aria-valuenow'));
    const grab = await divider.boundingBox();
    await page.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2);
    await page.mouse.down();
    await page.mouse.move(grab.x + 100, grab.y + grab.height / 2, { steps: 10 });
    await page.mouse.up();
    await page.waitForFunction(width => Number(document.querySelector('.library-divider')?.getAttribute('aria-valuenow')) > width + 60, initialWidth);
    await divider.press('Home');
    assert.equal(await divider.getAttribute('aria-valuenow'), await divider.getAttribute('aria-valuemin'));
    assert((await editor.boundingBox()).width > 320, 'The rule reader has room at the minimum category width');
    await divider.press('End');
    assert.equal(await divider.getAttribute('aria-valuenow'), await divider.getAttribute('aria-valuemax'));
    assert((await editor.boundingBox()).width > 320, 'The rule reader has room at the maximum category width');
    await divider.dblclick();
    await page.waitForFunction((width) => Number(document.querySelector('.library-divider')?.getAttribute('aria-valuenow')) === width, initialWidth);
    if (output) await page.screenshot({ path: path.join(output, 'rule-library-wide.png') });
    await editor.fill(raw + '# draft\n');
    await editor.press('Control+a');
    assert(await editor.evaluate(input => input.selectionStart === 0 && input.selectionEnd === input.value.length));
    await editor.press('Control+f');
    const search = page.getByRole('search', { name: '页面查找' });
    const find = search.getByRole('textbox', { name: '查找页面文字' });
    await find.fill('example.com');
    await search.getByText('1 / 2', { exact: true }).waitFor();
    await find.press('Enter');
    await search.getByText('2 / 2', { exact: true }).waitFor();
    await page.locator('.page-find-marker').first().waitFor();
    await find.press('Shift+Enter');
    await search.getByText('1 / 2', { exact: true }).waitFor();
    await find.press('Escape');
    await search.waitFor({ state: 'hidden' });
    assert(await editor.evaluate(input => document.activeElement === input), 'Escape restores editor focus without closing the rule library');
    const widths = await library.locator('.library-workspace').evaluate(workspace => {
      const drawer = workspace.querySelector('.library-settings-panel');
      const startingWidth = drawer.getBoundingClientRect().width;
      workspace.querySelector('.rule-settings-toggle').click();
      return new Promise(resolve => {
        const frames = [];
        const start = performance.now();
        function sample(time) {
          frames.push(drawer.getBoundingClientRect().width);
          if (time - start < 300) requestAnimationFrame(sample);
          else resolve({
            startingWidth, frames,
            wide: workspace.dataset.wide,
            open: workspace.dataset.settingsOpen,
            reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
            transitions: getComputedStyle(drawer).transitionDuration,
          });
        }
        requestAnimationFrame(sample);
      });
    });
    assert(widths.frames.some(width => width > 1 && width < widths.startingWidth - 1),
      'The wide settings panel closes through intermediate widths: ' + JSON.stringify(widths));
    await settings.waitFor({ state: 'hidden' });
    await page.waitForFunction((width) => document.querySelector('.rule-editor')?.getBoundingClientRect().width > width + 120, reader.width);
    assert((await editor.boundingBox()).width > reader.width + 120);
    await openPanel().click();
    await settings.focus();
    await setZoom(page, 3);
    await openPanel().waitFor();
    assert(await openPanel().evaluate(button => button === document.activeElement), 'Automatic collapse restores focus');
    await setZoom(page, 0);
    await closePanel().waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await openPanel().waitFor();
    await divider.waitFor({ state: 'hidden' });
    assert((await editor.boundingBox()).width > 300, 'Editor uses the available phone width');
    if (output) await page.screenshot({ path: path.join(output, 'rule-library-portrait.png') });
    await openPanel().click();
    await editor.waitFor({ state: 'hidden' });
    await closePanel().click();
    assert.equal(await editor.inputValue(), raw + '# draft\n');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert(await library.locator('.library-settings-panel').evaluate(panel =>
      getComputedStyle(panel).transitionDuration.split(',').every(value => parseFloat(value) === 0)),
    'The sidebar respects reduced motion');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await openPanel().click();
    await close(settings, '清除所有规则库').click();
    const confirmation = dialog(page, '清除所有规则库');
    await close(confirmation, '取消').click();
    assert.equal(cleared, 0);
    const sourceCard = await settings.locator('.library-source').first().elementHandle();
    await close(settings, '清除所有规则库').click();
    await close(confirmation, '确认清除').click();
    await confirmation.waitFor({ state: 'hidden' });
    assert(await sourceCard.evaluate(el => el.isConnected && el.offsetHeight > 0),
      'Clearing the library unmounted its source cards');
    await sourceCard.dispose();
    assert.equal(cleared, 1);
    await settings.getByRole('button', {name:'全部下载'}).waitFor();
    assert(await close(settings, '清除所有规则库').isDisabled());
    assert.equal(await emptyAction.count(), 0);
    await closePanel().click();
    assert.equal(await emptyAction.count(), 0);
    await library.getByText('0 个分类', {exact:true}).waitFor();
    assert.equal(await library.locator('.category-list').innerText(), '0 个分类');
    await editor.waitFor({ state: 'hidden' });
    assert.equal(await openPanel().innerText(), '展开规则库设置');
    await openPanel().click();
    await closePanel().waitFor();
    assert.equal(await closePanel().innerText(), '收起规则库设置');
    await settings.waitFor();
    await close(library, '关闭规则库').click();
    await library.waitFor({ state: 'hidden' });
  } finally {
    for (const [url] of routes) await page.unroute(url);
    await setZoom(page, 0);
    await page.setViewportSize({ width: 1220, height: 800 });
  }
}

async function verifyWorkspaceLayout(page) {
  const original = page.viewportSize();
  for (const [width, height] of [[1080, 635], [1091, 642], [851, 664], [858, 664], [851, 420]]) {
    await page.setViewportSize({width, height});
    const layout = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const bar = rect('.app-top'), form = rect('.scan-controls');
      const left = rect('.domain-panel'), right = rect('.analysis-panel');
      const tabs = [...document.querySelectorAll('.analysis-tab-row [role="tab"]')];
      return {
        gaps: [form.left, innerWidth - form.right, form.top - bar.bottom, left.top - form.bottom,
          right.left - left.right, left.left, innerWidth - right.right],
        oneRow: tabs.length === 4 && tabs.every(tab => Math.abs(tab.getBoundingClientRect().top -
          tabs[0].getBoundingClientRect().top) < 1 && tab.scrollWidth <= tab.clientWidth + 1) &&
          tabs[3].getBoundingClientRect().right <= right.right,
        fullName: rect('.library-label').width > 0,
      };
    });
    assert(layout.oneRow && layout.fullName && layout.gaps.every(n => Math.abs(n - 12) < 1),
      'Stable workspace margins, labels and tabs: ' + JSON.stringify({width, height, layout}));
  }
  await page.setViewportSize(original);
}

export async function verifyResponsive(page, output) {
  await verifyWorkspaceLayout(page);
  const layouts = [];
  const cases = [
    [1920, 1080, 0], [1280, 720, 0], [1024, 600, 0],
    [667, 375, 0], [390, 844, 0], [320, 568, 0],
    [1100, 720, 5], [640, 360, 5], [390, 844, 3], [1024, 600, -4],
  ];
  const main = page.getByRole('main', { name: '扫描工作区' });
  for (const [width, height, zoom] of cases) {
    await page.setViewportSize({ width, height });
    await setZoom(page, zoom);
    await reachable(close(page, '重置工作区'));
    const state = await main.evaluate(node => ({
      wide: node.clientWidth, scroll: node.scrollWidth,
      zoom: getComputedStyle(node).getPropertyValue('--app-zoom').trim(),
    }));
    const compact = width / Number(state.zoom) <= 850;
    assert(state.scroll <= state.wide + 2, 'Workspace does not scroll horizontally: ' + JSON.stringify({ width, height, state }));
    if (compact) await close(page, '实时分析').click();
    for (const label of [/网络请求/, /已访问页面/, /运行日志/, /^帮助$/, /运行记录/]) {
      const tab = page.getByRole(label.test('帮助') ? 'button' : 'tab', { name: label });
      await tab.click();
      await page.getByRole(label.test('帮助') ? 'region':'tabpanel', { name: label }).waitFor();
      if (label.source === '网络请求') {
        const table = page.getByRole('region', { name: '网络请求列表' });
        assert(await table.evaluate(node => node.scrollWidth <= node.clientWidth + 1),
          `Request rows fit without horizontal scrolling at ` + JSON.stringify({ width, height, zoom }));
        const request = table.getByRole('row').nth(1);
        if (await request.count() && await request.getAttribute('tabindex') === '0') {
          await request.press('Enter');
          await close(dialog(page, '请求详情'), '关闭请求详情').click();
        }
      }
      if (label.source === '运行日志') await reachable(close(page, '复制日志'));
      if (label.test('帮助')) {
        const help = page.getByRole('region', {name: '帮助'});
        assert(await help.getByRole('radio').first().isChecked());
        assert(await help.getByRole('radio', {name:'正常加载'}).isChecked());
        const [sheet, bar] = await Promise.all([help.boundingBox(), page.locator('.app-top').boundingBox()]);
        assert(Math.abs(sheet.y - bar.y - bar.height) < 1 && Math.abs(sheet.y + sheet.height - height) < 1 &&
          Math.abs(sheet.width - width) < 1, 'Help covers only the workspace at ' + JSON.stringify({width, height, zoom, sheet, bar}));
        await help.getByRole('radio', {name:'主文档超时'}).check();
        await help.getByText('已访问 0 页', {exact:true}).waitFor();
        await help.getByRole('radio', {name:'正常加载'}).check();
        await help.getByText('已访问 1 页', {exact:true}).waitFor();
        assert(await help.locator('.help-scroll').evaluate(n=>n.scrollWidth<=n.clientWidth+2), 'Help fits the workspace');
        if (width === 1280) {
          const handle = await help.locator('.help-handle').boundingBox();
          const pull = async distance => {
            const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x, y + distance, { steps: 6 });
            await page.mouse.up();
          };
          await pull(22);
          assert(await help.isVisible(), 'A short drag should snap back');
          await pull(150);
        } else await tab.click();
        await help.waitFor({state:'hidden'});
        assert(await page.getByRole('tab', {name: '运行日志'}).getAttribute('aria-selected') === 'true');
      }
    }
    if (compact) await close(page, '域名').click();
    await reachable(close(page, '预览与导出规则'));
    for (const [open, title, action, dismiss] of [
      ['软件设置', '软件设置', '保存设置', '关闭设置'],
      ['网络诊断', '网络诊断', '用于下次扫描', '关闭网络诊断'],
      ['扫描历史', '扫描历史', '关闭历史', '关闭历史'],
      ['开源规则库', '开源规则库', '关闭规则库', '关闭规则库'],
      ['预览与导出规则', '预览与导出规则', '下载文件', '关闭导出'],
    ]) {
      if (['软件设置', '网络诊断', '扫描历史'].includes(open) && !await close(page, open).isVisible()) {
        await close(page, '更多工具').click();
      }
      await close(page, open).click();
      const panel = dialog(page, title);
      await panel.waitFor();
      await reachable(close(panel, action));
      const bounds = await panel.boundingBox();
      assert(bounds.x >= -1 && bounds.y >= -1 && bounds.x + bounds.width <= width + 1 &&
        bounds.y + bounds.height <= height + 1, 'Dialog fits: ' + JSON.stringify({ title, width, height, bounds }));
      if (title === '预览与导出规则') {
        await panel.getByRole('tab', { name: '文件内容' }).click();
        await reachable(close(panel, '编辑文件内容'));
      }
      if (output && title === '预览与导出规则' && width === 390 && zoom === 0) {
        await page.screenshot({ path: path.join(output, 'preview-portrait.png') });
      }
      await close(panel, dismiss).click();
      await panel.waitFor({ state: 'hidden' });
    }
    layouts.push({ width, height, zoom: Number(state.zoom) * 100 });
  }
  await setZoom(page, 0);
  await page.setViewportSize({ width: 1220, height: 800 });
  return layouts;
}
