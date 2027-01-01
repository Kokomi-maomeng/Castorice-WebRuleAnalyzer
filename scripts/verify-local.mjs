import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { verifyDefaultsLayout, verifyEmptyWorkspace, verifyModes, verifyPageFind, verifyResponsive, verifyRuleLibrary, verifySettings, verifyWheelZoom } from './verify-responsive.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium, firefox, webkit } = require('playwright-core');
const browserOptions = {
  chromium: [chromium, {}],
  chrome: [chromium, { channel: 'chrome' }],
  msedge: [chromium, { channel: 'msedge' }],
  firefox: [firefox, {}],
  webkit: [webkit, {}],
};
const requested = process.argv.slice(2);
const engines = requested.length ? requested : ['chromium'];
for (const engine of engines) assert(Object.hasOwn(browserOptions, engine), 'Use chromium, chrome, msedge, firefox or webkit.');
const runtime = path.join(root, '.runtime');
await mkdir(runtime, { recursive: true });
const stage = await mkdtemp(path.join(runtime, 'local-acceptance-'));
const processes = [];
const report = { browsers: [], passed: false };
let base;

function run(command, args, options) {
  return spawn(command, args, { cwd: root, windowsHide: true, ...options });
}

async function build(name) {
  const exe = path.join(stage, name + (process.platform === 'win32' ? '.exe' : ''));
  const command = run('go', ['-C', 'backend', 'build', '-o', exe, './cmd/' + name], { stdio: 'inherit' });
  const [code] = await once(command, 'exit');
  assert.equal(code, 0, `Go build failed for ${name}`);
  return exe;
}

async function start(exe, args) {
  const process = run(exe, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  processes.push(process);
  let output = '';
  process.stdout.on('data', (chunk) => { output += chunk.toString(); });
  process.stderr.on('data', (chunk) => { output += chunk.toString(); });
  process.on('error', (error) => { output += error.message; });
  for (let i = 0; i < 150; i++) {
    const url = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (url) return url;
    if (process.exitCode !== null) break;
    await delay(100);
  }
  throw new Error(`Could not start isolated ${path.basename(exe)}:\n${output}`);
}

async function request(endpoint, options) {
  const response = await fetch(base + '/api' + endpoint, { ...options, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`${endpoint}: HTTP ${response.status}`);
  return (await response.json()).data;
}

async function waitFor(fn, message, timeout = 20000) {
  const until = Date.now() + timeout;
  do {
    if (await fn()) return;
    await delay(120);
  } while (Date.now() < until);
  throw new Error(message);
}

async function verifyScanTimes(page, task) {
  const trigger = page.getByRole('button', { name: '扫描完成', exact: true });
  const card = page.getByRole('region', { name: '采集时间详情' });
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  await trigger.click();
  await card.waitFor();
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await card.locator('time').evaluateAll(list => list.map(item => item.dateTime)),
    [task.started_at, task.ended_at]);
  assert.equal(await page.locator('.analysis-scan-info').count(), 0);
  assert(await card.locator('.scan-record').evaluate(line => {
    const style = getComputedStyle(line);
    return line.textContent.startsWith('本次 · 快速 · ') && line.textContent.includes('独立临时 Profile') &&
      line.getBoundingClientRect().top >= line.previousElementSibling.getBoundingClientRect().bottom - 1 &&
      line.clientHeight <= parseFloat(style.lineHeight) + parseFloat(style.paddingTop) +
        parseFloat(style.paddingBottom) + 1 && line.scrollWidth <= line.clientWidth + 1;
  }), 'The saved configuration fits on one line below the two timestamps');
  const [button, panel] = await Promise.all([trigger.boundingBox(), card.boundingBox()]);
  assert(panel.y >= button.y + button.height && panel.y < button.y + button.height + 10);
  assert(Math.abs(panel.x + panel.width / 2 - button.x - button.width / 2) < 2);
  await trigger.click();
  await card.waitFor({ state: 'hidden' });

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // Sample both rows during entry, when a scale/translate animation would
  // displace the second timestamp even if the settled position looks correct.
  const frames = await trigger.evaluate(async button => {
    const positions = [];
    button.click();
    const start = performance.now();
    do {
      await new Promise(requestAnimationFrame);
      const rows = document.querySelectorAll('#scan-times dd');
      if (rows.length === 2) positions.push(Array.from(rows, row => row.getBoundingClientRect().top));
    } while (performance.now() - start < 330);
    return positions;
  });
  assert(frames.length > 1 && frames.every(row => row.every((y, i) => Math.abs(y - frames[0][i]) < 0.5)),
    'Time rows must stay still while the card opens');
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'hidden' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
}

async function verifyHistoryLayout(page, baseTask) {
  const route = /\/api\/scans\/history\?/;
  const rows = Array.from({ length: 67 }, (_, i) => ({
    ...baseTask, id: 'history-fixture-' + i, target_url: `entry-${i}.example.com`, status: 'completed',
  }));
  await page.route(route, async (request) => {
    const params = new URL(request.request().url()).searchParams;
    const start = Number(params.get('offset'));
    const query = params.get('q') ?? '';
    const matches = rows.filter(row => row.target_url.includes(query));
    if (query) await new Promise(resolve => setTimeout(resolve, 270));
    return request.fulfill({ json: { data: {
      items: matches.slice(start, start + 30), total: matches.length, finished_count: rows.length,
    } } });
  });
  try {
    await page.getByRole('button', { name: '扫描历史' }).click();
    const dialog = page.getByRole('dialog', { name: /扫描历史/ });
    const footer = dialog.locator('.history-footer');
    const list = dialog.locator('.history-content');
    const next = dialog.getByRole('button', { name: '下一页历史' });
    await footer.getByText('1–30 / 67').waitFor();
    const search = dialog.getByRole('textbox', { name: '搜索历史地址' });
    assert(await search.evaluate(input => {
      const wrapper = input.closest('.MuiFormControl-root');
      const field = wrapper.querySelector('.MuiOutlinedInput-root').getBoundingClientRect();
      const label = wrapper.querySelector('label').getBoundingClientRect();
      return Math.abs((field.top + field.height / 2) - (label.top + label.height / 2)) <= 1.5;
    }), 'History text field label is vertically centered');
    const first = dialog.getByRole('button', { name: '打开历史 entry-0.example.com' });
    await first.press('ArrowDown');
    assert(await dialog.getByRole('button', { name: '打开历史 entry-1.example.com' }).evaluate(e => e === document.activeElement));
    await page.keyboard.press('Home');
    assert(await first.evaluate(e => e === document.activeElement));
    const removeHistory = dialog.locator('.history-toolbar button');
    assert.equal(await removeHistory.innerText(), '删除所有记录');
    const searchBounds = await search.boundingBox();
    await first.click({ modifiers: ['Control'] });
    assert.equal(await removeHistory.innerText(), '删除所选(1)');
    await dialog.getByRole('button', { name: '打开历史 entry-4.example.com' }).click({ modifiers: ['Shift'] });
    assert.equal(await dialog.locator('.history-content input:checked').count(), 5, 'Shift includes every visible record in the range');
    assert.equal(await removeHistory.innerText(), '删除所选(5)');
    await page.keyboard.press('Control+a');
    assert.equal(await dialog.locator('.history-content input:checked').count(), 30, 'Ctrl+A selects the current history page');
    assert.equal(await removeHistory.innerText(), '删除所选(30)');
    assert.deepEqual(await search.boundingBox(), searchBounds, 'Selecting history rows keeps the search box still');
    assert(await first.evaluate(row => {
      const badge = row.querySelector('.MuiChip-root');
      const badgeRect = badge.getBoundingClientRect();
      const time = row.querySelector('time').getBoundingClientRect();
      return badge.classList.contains('MuiChip-colorPrimary') && badge.classList.contains('MuiChip-filled') && badgeRect.right <= time.left && badgeRect.top <= time.top;
    }), 'Completed history badge is filled and sits before the timestamp');
    const normalBounds = await dialog.boundingBox();
    const queryRequest = page.waitForRequest(req => new URL(req.url()).searchParams.get('q') === 'entry-66');
    await search.fill('entry-66');
    await queryRequest;
    assert(await first.isVisible(), 'Search retains displayed rows while waiting for results');
    await dialog.getByRole('button', { name: '打开历史 entry-66.example.com' }).waitFor();
    assert.deepEqual(await dialog.boundingBox(), normalBounds, 'Filtering leaves dialog geometry unchanged');
    assert(await search.evaluate(input => document.activeElement === input), 'Filtering preserves search focus');
    await search.clear();
    await first.waitFor();
    for (const [width, height] of [[1220, 800], [640, 360], [320, 256]]) {
      await page.setViewportSize({ width, height });
      await list.evaluate(node => { node.scrollTop = 0; });
      const before = await footer.boundingBox();
      assert(before && before.y >= 0 && before.y + before.height <= height, 'History footer fits viewport');
      assert(await dialog.getByRole('button', { name: '删除历史 entry-0.example.com' }).evaluate(node => {
        const rect = node.getBoundingClientRect();
        return rect.width >= 43 && rect.height >= 43;
      }), 'History delete retains its hit area at narrow widths');
      assert(await next.evaluate(node => {
        const rect = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }), 'History next page button is reachable without scrolling');
      const scroll = await list.evaluate(node => (node.scrollTop = node.scrollHeight, node.scrollTop));
      assert(scroll > 0, 'History list scrolls');
      assert.deepEqual(await footer.boundingBox(), before, 'History footer stays fixed while records scroll');
    }
    const compactBounds = await search.boundingBox();
    await next.click();
    await footer.getByText('31–60 / 67').waitFor();
    await dialog.getByText('entry-30.example.com', { exact: true }).waitFor();
    assert.equal(await removeHistory.innerText(), '删除所选(30)');
    assert.deepEqual(await search.boundingBox(), compactBounds, 'Changing pages keeps the compact search box still');
    assert.equal(await list.evaluate(node => node.scrollTop), 0);
    await dialog.getByRole('button', { name: '关闭历史' }).click();
    await dialog.waitFor({ state: 'hidden' });
  } finally {
    await page.unroute(route);
    await page.setViewportSize({ width: 1220, height: 800 });
  }
}

async function expandScanOptions(page) {
  const options = page.getByRole('dialog', { name: '软件设置' }).getByRole('button', { name: '扫描配置', exact: true });
  if (await options.getAttribute('aria-expanded') !== 'true') await options.click();
}

async function verifyLiveHistory(page, fixturePort, screenshots) {
  const button = name => page.getByRole('button', { name, exact: true });
  const target = page.getByRole('textbox', { name: '要分析的网站' });
  const field = page.locator('.scan-address');
  const progress = field.getByRole('progressbar', { name: '采集进行中' });
  const back = field.getByRole('button', { name: '返回运行中的采集' });
  const settings = await request('/settings');
  async function observation(seconds, quiet) {
    await button('软件设置').click();
    const dialog = page.getByRole('dialog', { name: '软件设置' });
    await expandScanOptions(page);
    await dialog.getByRole('textbox', { name: '每页最长观察 / 秒' }).fill(String(seconds));
    await dialog.getByRole('textbox', { name: '静默等待 / 毫秒' }).fill(String(quiet));
    await button('保存设置').click();
    await dialog.waitFor({ state: 'hidden' });
  }
  const history = async () => {
    await button('扫描历史').click();
    const dialog = page.getByRole('dialog', { name: '扫描历史' });
    await dialog.getByRole('button', { name: '打开历史 scan.test', exact: true }).first().click();
    await dialog.waitFor({ state: 'hidden' });
    await back.waitFor();
    assert.equal(await target.inputValue(), 'api.scan.test');
    assert.equal(await page.getByText('另一个任务正在采集').count(), 0);
    assert(await progress.isVisible());
  };
  await observation(30, 30000);
  await target.fill(`http://api.scan.test:${fixturePort}`);
  await button('开始采集').click();
  await progress.waitFor();
  await page.locator('.analysis-status').getByText('正在采集').waitFor();
  const top = (await page.locator('.workspace').boundingBox()).y;
  await button('帮助').click();
  const overlay = page.getByRole('region', {name: '帮助'});
  await overlay.getByRole('radio', { name: '图片超时' }).check();
  assert(await page.locator('main').evaluate(main => main.inert));
  assert.equal((await request('/scans/active')).status, 'running');
  await page.keyboard.press('Escape');
  await overlay.waitFor({state:'hidden'});
  assert(await progress.isVisible() && await button('停止采集').isEnabled());
  assert.equal((await page.locator('.workspace').boundingBox()).y, top);
  await history();
  assert.equal((await page.locator('.workspace').boundingBox()).y, top);
  const widths = [1220, 851, 560, 491, 390, 320, 256];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 740 });
    const [input, action, frame, line] = await Promise.all([target, back, field, progress].map(el => el.boundingBox()));
    assert(input.width > 24 && input.x + input.width <= action.x + 1, 'Input and return button overlap at ' + width);
    assert(action.x + action.width <= frame.x + frame.width && action.y >= frame.y &&
      action.y + action.height <= frame.y + frame.height, 'Return button outside address at ' + width);
    assert(line.y + line.height <= frame.y + frame.height + 1 && line.y >= frame.y + frame.height - 5);
    if (screenshots && [1220, 491, 320].includes(width))
      await page.screenshot({ path: path.join(screenshots, 'live-history-' + width + '.png') });
  }
  await page.setViewportSize({ width: 1220, height: 800 });
  await back.click();
  await back.waitFor({ state: 'hidden' });
  await page.locator('.analysis-status').getByText('正在采集').waitFor();
  assert(await progress.isVisible() && await button('停止采集').isEnabled());
  await history();
  await button('停止采集').click();
  await progress.waitFor({ state: 'hidden' });
  assert.equal(await target.inputValue(), 'scan.test');
  assert(await button('重新采集').isEnabled() && !await back.count());
  await observation(settings.scan.observe_seconds, settings.scan.quiet_millis);
  await button('重置工作区').click();
  await page.getByText('等待首次发现').waitFor();
  return widths;
}

async function verifyLanguage(page, browser) {
  const button = name => page.getByRole('button', { name, exact: true });
  const choose = name => page.getByRole('radio', { name, exact: true }).check();
  const settings = page.getByRole('dialog');
  const close = async name => {
    await button(name).click();
    await settings.waitFor({ state: 'hidden' });
  };
  assert.equal((await request('/settings')).language, 'system');
  const other = await browser.newPage({locale:'fr-FR'});
  try {
    await other.goto(base);
    await other.getByRole('button', {name:'Start scan', exact:true}).waitFor();
    assert.equal(await other.locator('html').getAttribute('lang'),'en');
  } finally {
    await other.close();
  }
  await button('软件设置').click();
  await button('语言').click();
  assert(await page.getByRole('radio', {name:'跟随系统', exact:true}).isChecked());
  await choose('English');
  await close('Cancel');
  assert.equal((await request('/settings')).language, 'system');
  await button('软件设置').click();
  assert.equal(await button('语言').getAttribute('aria-expanded'),'true');
  await choose('English');
  await close('Save settings');
  await page.reload();
  await button('Settings').click();
  assert.equal(await button('Language').getAttribute('aria-expanded'),'false');
  await button('Data and logs').click();
  await verifyDefaultsLayout(page);
  await button('Data and logs').click();
  await button('Language').click();
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert(await page.getByRole('radio', {name:'English', exact:true}).isChecked());
  await choose('Follow system');
  await button('语言').click();
  await close('保存设置');
  await button('软件设置').waitFor();
  assert.equal((await request('/settings')).language, 'system');
}

async function verify(name, fixturePort) {
  const [engine, options] = browserOptions[name];
  const browser = await engine.launch({ ...options, headless: true });
  try {
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1220, height: 800 }, reducedMotion: 'reduce' });
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(base);
    const target = page.getByRole('textbox', { name: '要分析的网站' });
    await target.waitFor();
    assert.equal(await target.inputValue(), '', 'Blank workspace');
    await verifyLanguage(page, browser);
    assert.equal(await page.getByText(/从站点首页开始/).count(), 0);
    assert.equal(await page.getByRole('button', {name:'开源规则库'}).innerText(), '开源规则库');
    await verifyModes(page);
    const emptyLayouts = await verifyEmptyWorkspace(page);
    await verifySettings(page);
    await target.fill('example.com');
    await target.press('Control+a');
    assert(await target.evaluate(input => input.selectionStart === 0 && input.selectionEnd === input.value.length), 'Address text keeps native select-all');
    const help = page.getByRole('button', { name: '查看地址问题' });
    for (const [raw, hint] of [
      ['hostname', /域名后缀/],
      ['example。com', /英文点/],
      ['example.zzzzzz', /顶级域名/],
    ]) {
      await target.fill(raw);
      await target.press('Tab');
      await help.waitFor();
      await help.hover();
      await page.getByRole('tooltip').filter({ hasText: hint }).waitFor();
      assert.equal(await target.getAttribute('aria-invalid'), 'true');
      assert.equal(await page.locator('main').getByRole('alert').count(), 0);
      await help.click();
      await page.mouse.move(0, 0);
      await page.getByRole('tooltip').filter({ hasText: hint }).waitFor();
      await page.keyboard.press('Escape');
      await page.getByRole('tooltip').filter({ hasText: hint }).waitFor({ state: 'hidden' });
    }
    await target.fill('');
    await page.getByRole('button', { name: '软件设置' }).click();
    await expandScanOptions(page);
    const settings = page.getByRole('dialog', { name: '软件设置' });
    const browserSection = settings.getByRole('button', { name: '浏览器与会话' });
    assert.equal(await browserSection.getAttribute('aria-expanded'),'true');
    const picker = page.getByRole('combobox', { name: '采集浏览器' });
    await picker.waitFor();
    if (await picker.isEnabled()) {
      await picker.click();
      await page.getByRole('option').nth(1).click();
      assert.notEqual(await picker.innerText(), '自动选择');
      await picker.click();
      await page.getByRole('option', {name: '自动选择'}).click();
      assert.equal(await picker.innerText(), '自动选择');
    }
    await page.getByRole('textbox', { name: '每页最长观察 / 秒' }).fill('1');
    await page.getByRole('button', { name: '保存设置' }).click();
    await settings.waitFor({ state: 'hidden' });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' });
    await page.getByRole('button', { name: '软件设置' }).click();
    await expandScanOptions(page);
    assert.equal(await browserSection.getAttribute('aria-expanded'),'true');
    // WebKit returns empty innerText while the section still has zero height.
    await picker.waitFor();
    if (await picker.isEnabled()) {
      await waitFor(async () => (await picker.innerText()) === '自动选择', 'Saved automatic browser selection');
    }
    const appearance = settings.getByRole('button', { name: '主题风格' });
    assert.equal(await appearance.getAttribute('aria-expanded'),'true');
    const system = settings.getByRole('radio', { name: '跟随系统' });
    await system.check();
    assert.equal(await system.locator('..').locator('svg').count(), 1, 'Theme value has an icon');
    await settings.getByRole('button', { name: '查看扫描配置生效范围' }).click();
    await page.getByRole('tooltip').filter({ hasText: '保存后的配置用于之后启动的扫描' }).waitFor();
    await settings.getByRole('button', { name: '保存设置' }).click();
    await waitFor(() => page.locator('body').evaluate(node => getComputedStyle(node).colorScheme === 'dark'), 'Follow system theme');
    await settings.waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('button', { name: '切换主题' }).count(), 0);

    if (engine === chromium) await verifyWheelZoom(page);
    const zoom = (percent) => page.getByRole('button', { name: new RegExp(`^缩放 ${percent}%，`) });
    assert(!(await page.getByRole('button', { name: '放大', exact:true }).isVisible()));
    await zoom(100).click();
    await page.getByRole('button',{name:'放大',exact:true}).click({trial:true});
    const originalWidth = (await page.getByRole('button', { name: '放大', exact: true }).boundingBox()).width;
    await page.getByRole('button', { name: '放大', exact: true }).click();
    await zoom(110).waitFor();
    assert((await page.getByRole('button', { name: '放大', exact: true }).boundingBox()).width > originalWidth);
    await page.keyboard.press('Control+=');
    await zoom(125).waitFor();
    await page.getByRole('button', { name: '软件设置' }).click();
    await expandScanOptions(page);
    const provider = settings.getByRole('combobox', { name: '安全 DNS 服务' });
    await provider.waitFor();
    await provider.scrollIntoViewIfNeeded();
    const providerHandle = await provider.elementHandle();
    await provider.click();
    const providerOption = page.getByRole('option', { name: 'Cloudflare' });
    await providerOption.waitFor();
    await delay(180);
    const anchor = await providerHandle.evaluate(node => node.parentElement.getBoundingClientRect().toJSON());
    const menu = await providerOption.evaluate(node => node.closest('.MuiPopover-paper').getBoundingClientRect().toJSON());
    assert(
      Math.abs(anchor.left + anchor.width / 2 - menu.left - menu.width / 2) < 5 &&
      Math.abs(anchor.bottom - menu.top) < 5,
      `DNS menu remains anchored at 125% zoom: ${JSON.stringify({ anchor, menu })}`,
    );
    await waitFor(() => providerHandle.evaluate(node => !!node.closest('.MuiCollapse-entered')), 'Scan settings finish expanding');
    const settled = await providerHandle.evaluate(node => node.parentElement.getBoundingClientRect().bottom);
    assert(Math.abs(settled - menu.top) < 5, `DNS menu moved during expansion: ${JSON.stringify({ settled, menu })}`);
    await page.keyboard.press('Escape');
    await settings.getByRole('button', { name: '关闭设置' }).click();
    await settings.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+-');
    await zoom(110).waitFor();
    await zoom(110).click();
    await zoom(100).waitFor();

    await page.getByRole('button', { name: '软件设置' }).click();
    await expandScanOptions(page);
    assert.equal(await page.getByRole('textbox', { name: '每页最长观察 / 秒' }).inputValue(), '1');
    await page.getByRole('button', { name: '关闭设置' }).click();
    await page.getByRole('button', { name: '网络诊断' }).click();
    const network = page.getByRole('dialog', { name: '网络诊断' });
    await network.waitFor();
    await network.getByRole('button', { name: '关闭网络诊断' }).click();
    await page.locator('[data-dialog-motion="exit"]').filter({ has: page.getByText('网络诊断', { exact: true }) }).waitFor();
    await network.waitFor({ state: 'hidden' });
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    let domainReads = 0;
    const releaseDomains = Promise.withResolvers();
    await page.route(/\/api\/scans\/[^/]+\/domains$/, async (route) => {
      if (++domainReads === 1) {
        const first = await route.fetch();
        await releaseDomains.promise;
        await route.fulfill({ response: first });
      } else {
        await route.continue();
      }
    });
    await target.fill(String.raw`https\://http\://scan.test:${fixturePort}/discard-this?lang=zh#ignored`);
    const created = page.waitForResponse((r) => r.url() === base + '/api/scans' && r.status() === 201);
    await page.getByRole('button', { name: '开始采集' }).click();
    const { data: scan } = await (await created).json();
    const { id } = scan;
    assert.equal(scan.target_url, 'scan.test');
    assert.equal(scan.target_scheme, 'http');
    assert.equal(scan.target_port, fixturePort);
    await waitFor(async () => (await target.inputValue()) === 'scan.test', 'Normalized host appeared in the address field');
    try {
      await page.locator('.scan-address').getByRole('progressbar', { name: '采集进行中' }).waitFor();
      assert.equal(await page.locator('.analysis-panel [role="progressbar"]').count(), 0);
      assert(await target.evaluate(el => el.readOnly));
      await page.getByText('已自动清除前缀、路径或参数').waitFor();
      await page.getByText('正在补取最终采集结果…').waitFor({ timeout: 25000 });
      const finished = await request(`/scans/${id}`);
      assert.equal(finished.status, 'completed', finished.error || finished.end_reason);
    } finally {
      releaseDomains.resolve();
    }
    await page.getByRole('button', { name: 'api.scan.test', exact: true }).waitFor();
    await waitFor(() => domainReads >= 2, 'Fetch again after terminal update');
    await page.getByText('正在补取最终采集结果…').waitFor({ state: 'hidden' });
    const rescan = page.getByRole('button', { name: '重新采集', exact: true });
    await rescan.waitFor();
    await verifyScanTimes(page, await request(`/scans/${id}`));
    assert.equal(await page.locator('.scan-address [role="progressbar"]').count(), 0);
    await page.getByRole('radio', { name: '深度' }).click();
    assert(await page.getByRole('button', { name: '开始采集', exact: true }).isEnabled());
    await page.getByRole('radio', { name: '快速' }).click();
    assert(await rescan.isEnabled());
    await target.click();
    await target.fill('other.example.com');
    assert(await page.getByRole('button', { name: '开始采集', exact: true }).isEnabled());
    await target.fill('scan.test');
    assert(await rescan.isEnabled());
    const all = await request(`/scans/${id}/requests?limit=200`);
    const exact = await request(`/scans/${id}/requests?host=scan.test&exact_host=true&limit=200`);
    assert(all.total > exact.total && exact.total > 0 && exact.items.every(({ hostname }) => hostname === 'scan.test'));
    assert(all.items.some(({ url }) => url === `http://scan.test:${fixturePort}/`), 'Scan started from the site root');
    assert(!JSON.stringify(await request(`/scans/${id}`)).includes('discard-this'), 'Pasted path did not enter the record');
    const tabs = await page.getByRole('tablist', { name: '采集分析视图' }).getByRole('tab').allTextContents();
    assert.deepEqual(tabs.map(label => label.replace(/\s*\(\d+\)$/, '')), ['运行记录', '网络请求', '已访问页面', '运行日志']);
    await page.getByRole('tab', { name: /已访问页面/ }).click();
    const pages = page.getByRole('table', { name: '已访问页面' });
    await pages.getByText('访问次数').waitFor();
    await pages.getByText('首次访问').waitFor();
    assert.equal(await pages.getByText('最近状态').count(),0);
    const firstVisit = pages.locator('tbody tr').first().locator('time');
    const firstDocument = all.items.find(r => r.resource_type === 'Document' && r.url === 'http://scan.test:' + fixturePort + '/');
    assert.equal(await firstVisit.getAttribute('datetime'), firstDocument.time);
    const firstTime = await firstVisit.innerText();
    assert.equal(await pages.locator('tbody tr').first().locator('td').last().innerText(), '1');
    await page.getByRole('tab', { name: /网络请求/ }).click();
    const widths = await page.locator('.request-filters > *').evaluateAll(fields => fields.map(field => field.clientWidth));
    assert(widths[0] > widths[1] && widths[1] === widths[2] && widths[2] === widths[3], 'Request dropdowns leave room for the host');
    const requestIndex = all.items.findIndex(item => item.url.endsWith('/api/data?token=fixture-secret'));
    assert(requestIndex >= 0);
    const requests = page.locator('#analysis-requests tbody tr');
    assert.equal(await requests.nth(all.items.indexOf(firstDocument)).locator('time').innerText(), firstTime);
    await requests.first().press('ArrowDown');
    assert(await requests.nth(1).evaluate(e => e === document.activeElement));
    await requests.nth(requestIndex).press('Enter');
    const detail = page.getByRole('dialog', {name:'请求详情'});
    await detail.getByText(all.items[requestIndex].url, {exact:true}).waitFor();
    assert.equal(await detail.getByText(/任务 ID|URL（脱敏）/).count(), 0);
    await detail.getByRole('button', {name:'关闭请求详情'}).click();
    await page.getByRole('tab', { name: '运行记录' }).click();
    const domainSort = page.getByRole('combobox', { name: '域名排序' });
    for (const choice of ['请求次数', '发现时间', '字母顺序']) {
      await domainSort.click();
      await page.getByRole('option', { name: choice, exact: true }).click();
      assert.equal(await domainSort.innerText(), choice);
      assert(await domainSort.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const style = getComputedStyle(element);
        return range.getBoundingClientRect().width <= element.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd) + 1;
      }), `${choice} fits in the sort field`);
    }
    const row = page.locator('.domain-row').filter({ has: page.getByRole('button', { name: 'scan.test', exact: true }) });
    const checkbox = row.getByRole('checkbox', { name: '选择 scan.test' });
    const selectTarget = await checkbox.evaluate(input => {
      const {width, height} = input.closest('.domain-row-action').getBoundingClientRect();
      return {width, height};
    });
    const copyTarget = await row.getByRole('button', { name: '复制 scan.test' }).boundingBox();
    assert(selectTarget.width >= 44 && selectTarget.height >= 44);
    assert.equal(copyTarget.width, selectTarget.width);
    assert.equal(copyTarget.height, selectTarget.height);
    await checkbox.click();
    assert.equal(await page.getByRole('tab', { name: '网络请求' }).getAttribute('aria-selected'), 'false');
    assert.equal(await checkbox.isChecked(), false, 'Row checkbox toggles selection');
    await page.keyboard.press('Control+a');
    assert(await checkbox.isChecked(), 'Ctrl+A selects the domains when focus is in the list');
    await checkbox.click();
    await page.keyboard.press('Meta+a');
    assert(await checkbox.isChecked(), 'Command+A selects the domains when focus is in the list');
    const details = row.getByText(/次 ·/);
    await details.scrollIntoViewIfNeeded();
    const detailsBounds = await details.boundingBox();
    assert(detailsBounds, 'Domain metadata is visible');
    await page.mouse.click(detailsBounds.x + detailsBounds.width / 2, detailsBounds.y + detailsBounds.height / 2);
    assert.equal(await page.getByRole('textbox', { name: '精确主机' }).inputValue(), 'scan.test');
    await page.getByRole('tab', { name: '运行记录' }).click();
    const recent = page.getByRole('region', { name: '最近采集事件' });
    await recent.focus();
    assert(await recent.evaluate((node) => node === document.activeElement), 'Keyboard can focus recent events');

    await page.setViewportSize({ width: 320, height: 256 });
    await page.getByRole('button', { name: '域名', exact: true }).click();
    const workspace = page.getByRole('main', { name: '扫描工作区' });
    await workspace.evaluate((node) => { node.scrollTop = 0; });
    await workspace.focus();
    await page.keyboard.press('Control+a');
    assert.equal(await page.evaluate(() => getSelection().toString()), '', 'Select-all does not highlight application text');
    await page.keyboard.press('PageDown');
    await waitFor(() => workspace.evaluate((node) => node.scrollTop > 0), 'Keyboard work area cannot scroll');
    await workspace.evaluate((node) => { node.scrollTop = 0; });
    await page.mouse.move(150, 110);
    await page.mouse.wheel(0, 480);
    await waitFor(() => workspace.evaluate((node) => node.scrollTop > 0), 'Wheel work area cannot scroll');
    await page.getByRole('button', { name: '预览与导出规则' }).click();
    const preview = page.getByRole('dialog', { name: '预览与导出规则', exact: true });
    const observedRow = preview.locator('.preview-row').first();
    const restore = preview.getByRole('button', { name: '恢复全选', exact: true });
    assert(await restore.isDisabled());
    await observedRow.locator('code').click();
    assert(await restore.isEnabled());
    const observedCheckbox = observedRow.getByRole('checkbox');
    assert.equal(await observedCheckbox.isChecked(), false);
    await page.keyboard.press('Control+a');
    assert(await observedCheckbox.isChecked(), 'Ctrl+A selects preview entries after clicking the row text');
    assert.equal(await preview.getByText(/^抓取 \d+ 个域名$/).count(), 0);
    const files = [];
    for (const [i, format] of ['Clash / Mihomo', 'Rule Provider', 'sing-box', '纯域名 TXT'].entries()) {
      if (i === 1) await page.setViewportSize({ width: 1220, height: 800 });
      if (i > 0) {
        await page.getByRole('radiogroup', { name: '输出格式', exact: true }).getByRole('radio', { name: new RegExp(format, 'i') }).check();
      }
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: '下载文件', exact: true }).click();
      const output = await download;
      const content = await readFile(await output.path(), 'utf8');
      assert(content.includes('scan.test'), `${format} contains observations`);
      if (format === 'sing-box') assert.equal(JSON.parse(content).version, 3);
      if (format === 'Rule Provider') assert(content.includes('payload:'));
      if (format === '纯域名 TXT') {
        assert.equal(output.suggestedFilename(), 'castorice-rules.txt');
        assert.equal(content, 'api.scan.test\nassets.scan.test\nscan.test\n');
        assert.equal(await preview.getByRole('checkbox', {name:/DOMAIN-SUFFIX/}).count(),0);
        const txt = preview.getByRole('radio', {name:format});
        await txt.click();
        const roots = preview.getByRole('checkbox', {name:'仅保留主域名'});
        await roots.check();
        await page.keyboard.press('Escape');
        await roots.waitFor({state:'hidden'});
        await preview.getByRole('tab', {name:'文件内容'}).click();
        await preview.locator('.preview-file-text').filter({hasText:/^scan\.test$/}).waitFor();
        const event = page.waitForEvent('download');
        await preview.getByRole('button', {name:'下载文件'}).click();
        const rootFile = await event;
        assert.equal(await readFile(await rootFile.path(), 'utf8'), 'scan.test\n');
      }
      files.push(format);
    }
    await page.getByRole('button', { name: '关闭导出', exact: true }).click();
    await preview.waitFor({ state: 'hidden' });
    const reopen = async () => {
      await page.getByRole('button', { name: '预览与导出规则', exact: true }).click();
      await preview.waitFor();
    };
    const exportSettings = preview.getByRole('button', { name: '导出设置', exact: true });
    const suffix = preview.getByRole('checkbox', { name: '域名范围使用 DOMAIN-SUFFIX' });
    const scope = preview.getByRole('radio', { name: '抓取结果+开源规则库' });
    await reopen();
    assert.equal(await exportSettings.getAttribute('aria-expanded'), 'true');
    assert(!(await suffix.isChecked()));
    await scope.check();
    await suffix.check();
    await exportSettings.click();
    await preview.getByRole('button', { name: '关闭导出' }).click();
    await preview.waitFor({ state: 'hidden' });
    await reopen();
    assert.equal(await exportSettings.getAttribute('aria-expanded'), 'false');
    assert(await suffix.isChecked());
    await preview.getByRole('button', {name: '选择分类以合并导出'}).click();
    await preview.getByRole('combobox', { name: '规则分类' }).waitFor();
    assert(await scope.isChecked());
    await preview.getByRole('radio', { name: '抓取结果', exact: true }).check();
    await suffix.uncheck();
    await preview.getByRole('button', { name: '关闭导出' }).click();
    await preview.waitFor({ state: 'hidden' });
    const screenshots = name === 'chrome' ? stage : undefined;
    const layouts = await verifyResponsive(page, screenshots);
    await verifyPageFind(page, screenshots);
    await verifyRuleLibrary(page, screenshots);
    await verifyHistoryLayout(page, await request(`/scans/${id}`));
    await page.getByRole('button', { name: '扫描历史' }).click();
    await page.getByRole('button', { name: /^打开历史 / }).first().press('Enter');
    await page.getByRole('dialog', { name: '扫描历史' }).waitFor({ state: 'hidden' });
    assert.equal(await target.inputValue(), 'scan.test');
    assert(await rescan.isEnabled());
    await page.getByRole('button', { name: '重置工作区' }).click();
    await page.getByText('等待首次发现').waitFor();
    assert(await page.getByRole('button', { name: '开始采集', exact: true }).isDisabled());
    const liveHistoryWidths = await verifyLiveHistory(page, fixturePort, screenshots);
    if (name === 'chrome') {
      const touchPage = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
        deviceScaleFactor: 2, reducedMotion: 'reduce',
      });
      try {
        await touchPage.goto(base);
        const depth = touchPage.getByRole('radio', { name: '深度' });
        await depth.tap();
        assert(await depth.isChecked());
        await touchPage.getByRole('tooltip').filter({ hasText: '同源链接' }).waitFor();
        await touchPage.getByRole('button', { name: '开源规则库', exact: true }).tap();
        const drawer = touchPage.locator('.rule-settings-toggle');
        await drawer.waitFor();
        if (await drawer.getAttribute('aria-expanded') === 'false') await drawer.tap();
        await touchPage.getByRole('complementary', { name: '规则库设置' }).waitFor();
        await touchPage.getByRole('button', { name: '收起规则库设置' }).tap();
        await drawer.tap();
        await waitFor(async () => !(await request('/settings')).rule_panel_collapsed, 'Restore library settings');
        await touchPage.getByRole('button', { name: '关闭规则库' }).tap();
        await touchPage.getByRole('radio', { name: '快速' }).tap();
        await waitFor(async () => (await request('/settings')).scan.mode === 'quick', 'Restore quick mode');
      } finally {
        await touchPage.close();
      }
    }
    assert.deepEqual(pageErrors, []);
    return { engine: name, requests: all.total, exact: exact.total, exports: files, viewport: [320, 256], layouts, emptyLayouts, liveHistoryWidths, historyRows: 67, inlineAddressChecks: 3, rootAddress: true, weakNetworkReads: domainReads, passed: true };
  } catch (error) {
    await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(stage, name + '-failure.png'), timeout: 5000 }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}

try {
  await readFile(path.join(root, 'backend/internal/webui/dist/index.html'));
  const [fixture, analyzer] = await Promise.all([build('testsite'), build('castorice')]);
  const target = await start(fixture, ['--listen', '127.0.0.1:0', '--mapped-hosts']);
  const port = new URL(target).port;
  const mappings = ['scan.test', 'api.scan.test', 'assets.scan.test'].map((host) => `${host}:${port}=127.0.0.1`).join(',');
  const data = path.join(stage, 'data');
  base = await start(analyzer, ['--server', '--no-open', '--listen', '127.0.0.1:0', '--data-dir', data, '--test-map-loopback', mappings, ...(process.env.CASTORICE_TEST_BROWSER ? ['--browser-path', process.env.CASTORICE_TEST_BROWSER] : [])]);
  const health = await request('/health');
  assert(health.browser_available, 'Install a Chromium-family browser on the service host.');
  report.version = health.version;
  for (const engine of engines) {
    const result = await verify(engine, port);
    report.browsers.push(result);
    console.log(JSON.stringify(result));
  }
  report.passed = true;
} catch (error) {
  report.error = error.message;
  throw error;
} finally {
  if (base) {
    try {
      const task = await request('/scans/active');
      if (task) {
        const { token } = await request('/session');
        await request(`/scans/${task.id}/stop`, { method: 'POST', headers: { 'X-Castorice-Token': token } });
        await waitFor(async () => !(await request('/scans/active')), 'Scan has not stopped', 8000);
      }
    } catch { /* The process is still stopped below if the service has exited. */ }
  }
  for (const child of processes.reverse()) {
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      const exited = once(child, 'exit');
      child.kill();
      await Promise.race([exited, delay(5000, undefined, { ref: false })]);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
  }
  const output = path.join(stage, 'acceptance.json');
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(path.relative(root, output));
}
