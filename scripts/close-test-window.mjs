// Only operates on an explicitly instrumented local acceptance window.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { verifyDefaultsLayout, verifyWheelZoom } from './verify-responsive.mjs';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright-core');
const port = Number(process.env.CASTORICE_DESKTOP_TEST_PORT || 19230);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid test port');
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
try {
 const pages = browser.contexts().flatMap(c => c.pages());
 const candidates = [];
 for (const page of pages) {
  if (/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(page.url()) && await page.evaluate(() => typeof window.__castoriceTestClose === 'function')) candidates.push(page);
 }
 if (candidates.length !== 1) throw new Error('Expected one explicitly instrumented application window');
 const page = candidates[0];
 await page.getByRole('button', { name: '关闭窗口', exact: true }).waitFor();
 if (process.env.CASTORICE_DESKTOP_SCREENSHOT) {
  await page.reload();
  await page.getByText('等待首次发现', { exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: '要分析的网站' }).inputValue(), '');
  const systemDark = await page.evaluate(() => window.castoriceWindow.systemDark);
  assert.equal(typeof systemDark, 'boolean', 'Native Windows app theme must be passed to WebView2');
  await page.getByRole('button', { name: '软件设置' }).click();
  const settings = page.getByRole('dialog', { name: '软件设置' });
  const scan = settings.getByRole('button',{name:'扫描配置',exact:true});
  assert.equal(await scan.getAttribute('aria-expanded'),'false');
  await page.waitForFunction(() => {
    const dialog = document.querySelector('.software-settings-dialog .MuiDialog-container');
    return dialog && getComputedStyle(dialog).opacity === '1';
  });
  await settings.screenshot({path:process.env.CASTORICE_DESKTOP_SCREENSHOT.replace(/\.png$/, '-collapsed.png')});
  await scan.press('Enter');
  const quick = settings.getByRole('tab', { name: '快速', exact: true });
  await quick.click();
  const duration = settings.getByRole('textbox', { name: '总时长 / 秒' });
  const field = await duration.elementHandle();
  const original = await duration.inputValue();
  await duration.press('ArrowUp');
  assert.equal(await duration.inputValue(), original);
  await quick.press('ArrowRight');
  assert.equal(await settings.getByRole('tab', {name: '深度'}).getAttribute('aria-selected'), 'true');
  await page.keyboard.press('ArrowRight');
  assert.equal(await settings.getByRole('tab', {name: '自行交互'}).getAttribute('aria-selected'), 'true');
  await page.keyboard.press('Home');
  assert.equal(await quick.getAttribute('aria-selected'), 'true');
  assert(await field.evaluate(input => input.isConnected), 'Mode changes preserve common fields');
  await settings.getByRole('button', { name: '扫描配置', exact: true }).click();
  const appearance = settings.getByRole('button', { name: '主题风格' });
  await appearance.click();
  await page.waitForTimeout(380);
  assert.equal(await settings.locator('.settings-content').evaluate(node => node.scrollTop), 0);
  await settings.screenshot({ path: process.env.CASTORICE_DESKTOP_SCREENSHOT.replace(/\.png$/, '-theme.png') });
  await appearance.press('Enter');
  await settings.getByRole('button', { name: '数据与日志' }).click();
  await settings.locator('.defaults-group').first().waitFor();
  assert.equal(await settings.locator('.defaults-group .settings-field').count(), 4);
  await page.waitForTimeout(340);
  await page.mouse.move(1,1);
  await settings.locator('.settings-defaults').scrollIntoViewIfNeeded();
  await verifyDefaultsLayout(page, false);
  const paths = settings.locator('.storage-path-value');
  assert.deepEqual(await paths.allTextContents(), await page.evaluate(() =>
    [window.castoriceDesktop.dataDir, window.castoriceDesktop.exportDir]));
  for (const name of ['打开数据目录', '打开导出目录', '复制数据目录路径', '复制导出目录路径']) {
    assert(await settings.getByRole('button', {name, exact:true}).isEnabled());
  }
  assert(await paths.evaluateAll(nodes => {
    const [first, second] = nodes.map(node => node.getBoundingClientRect());
    return Math.abs(first.x - second.x) < 1 && second.y >= first.bottom - 1 &&
      nodes.every(node => node.scrollWidth <= node.clientWidth + 1);
  }), 'Desktop path values align and wrap inside their column');
  await settings.screenshot({path:process.env.CASTORICE_DESKTOP_SCREENSHOT.replace(/\.png$/, '-defaults.png')});
  assert.deepEqual(await settings.locator('.defaults-hint').allTextContents(),[
   '仅用于 Clash / Mihomo YAML', '0 保留全部'
  ]);
  assert.equal(await settings.getByRole('spinbutton').count(), 0);
  await settings.getByRole('button', { name: '数据与日志' }).click();
  await appearance.click();
  for (const [section, option] of [['显示模式', '跟随系统'], ['主题色彩', '海湾蓝']]) {
   const toggle = settings.getByRole('button', { name: section, exact: true });
   assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
   await toggle.click();
   const group = settings.getByRole('radiogroup', { name: section, exact: true });
   await group.getByRole('radio', { name: option, exact: true }).check();
  }
  assert.equal(await settings.getByRole('link', {name: 'GitHub 项目'}).getAttribute('href'), 'https://github.com/Kokomi-maomeng/Castorice-WebRuleAnalyzer');
  await settings.getByRole('button', { name: '保存设置' }).click();
  await settings.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).colorScheme), systemDark ? 'dark' : 'light');
  await page.reload();
  await page.getByText('等待首次发现', { exact: true }).waitFor();
  assert.equal(await page.locator('.titlebar-brand svg').evaluate(node => getComputedStyle(node).color), systemDark ? 'rgb(163, 201, 245)' : 'rgb(56, 97, 140)');
  await verifyWheelZoom(page);
  const zoom = (percent) => page.getByRole('button', { name: new RegExp(`^缩放 ${percent}%，`) });
  await zoom(100).click();
  await page.getByRole('button', { name: '放大', exact: true }).click();
  await zoom(110).waitFor();
  await page.keyboard.press('Control+=');
  await zoom(125).waitFor();
  await page.keyboard.press('Control+-');
  await zoom(110).waitFor();
  await zoom(110).click();
  await zoom(100).waitFor();
  await page.getByRole('button', { name: '扫描历史', exact: true }).click();
  await page.getByRole('button', { name: /^打开历史 / }).first().click();
  await page.getByRole('button',{name:'帮助',exact:true}).click();
  const help = page.getByRole('region',{name:'帮助'});
  await help.getByText('页面和资源均已加载').waitFor();
  await help.getByRole('radio',{name:'图片超时'}).check();
  await help.getByText('页面已打开，只有图片超时').waitFor();
  await help.getByRole('radio',{name:'主文档超时'}).check();
  await help.getByText('已访问 0 页',{exact:true}).waitFor();
  await help.getByRole('radio',{name:'正常加载'}).check();
  await help.getByText('已访问 1 页',{exact:true}).waitFor();
  await help.locator('img').evaluate(img => img.decode());
  await help.evaluate(el => Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));
  await page.screenshot({path:process.env.CASTORICE_DESKTOP_SCREENSHOT.replace(/\.png$/, '-help.png')});
  await page.getByRole('button',{name:'帮助',exact:true}).click();
  await help.waitFor({state:'hidden'});
  await page.getByRole('tab',{name:/已访问页面/}).click();
  const visited=page.getByRole('table',{name:'已访问页面'});
  await visited.getByText('首次访问').waitFor();
  const first=await visited.locator('time').first().getAttribute('datetime');
  assert(first, 'Saved visit has a timestamp');
  await page.getByRole('tab',{name:/网络请求/}).click();
  await page.locator('#analysis-requests time[datetime="'+first+'"]').first().waitFor();
  await candidates[0].getByRole('button', { name: '预览与导出规则', exact: true }).click();
  const dialog = candidates[0].getByRole('dialog');
  const filename = dialog.getByRole('textbox', { name: '文件名称', exact: true });
  const save = dialog.getByRole('button', { name: '保存到软件目录', exact: true });
  assert.equal(await filename.inputValue(), 'castorice-rules');
  await filename.fill('');
  assert(await save.isDisabled(), 'The desktop save action must require a filename');
  await filename.fill('castorice-rules');
  await save.click();
  const exportDir = await candidates[0].evaluate(() => window.castoriceDesktop.exportDir);
  const file = path.join(exportDir, 'castorice-rules.yaml');
  for (let attempt = 0; attempt < 30; attempt++) {
   try { if ((await fs.readFile(file, 'utf8')).includes('DOMAIN,example.com')) break; }
   catch { /* Wait for the real desktop export request. */ }
   if (attempt === 29) throw new Error('Native UI export file missing');
   await new Promise(resolve => setTimeout(resolve, 100));
  }
  const saved = page.locator('.MuiSnackbar-root').filter({ hasText: '已保存至' });
  await saved.waitFor({ state: 'visible', timeout: 7000 });
  await saved.waitFor({ state: 'hidden', timeout: 7000 });
  assert(await dialog.evaluate(node => {
    const container = node.closest('.MuiDialog-container');
    return container && getComputedStyle(container).opacity === '1';
  }), 'Export dialog is fully opaque once open');
  await candidates[0].screenshot({ path: process.env.CASTORICE_DESKTOP_SCREENSHOT.replace(/\.png$/, '-export.png') });
  const clash=dialog.getByRole('radio',{name:'Clash / Mihomo YAML'});
  await clash.click();
  const menu = dialog.getByRole('region',{name:'Clash 输出选项'});
  assert.equal(await menu.getByLabel('策略组名称').inputValue(),'桌面验证组');
  await page.waitForTimeout(300);
  await page.screenshot({path:process.env.CASTORICE_DESKTOP_SCREENSHOT.replace(/\.png$/, '-clash.png')});
  await page.keyboard.press('Escape');
  const txt=dialog.getByRole('radio',{name:'纯域名 TXT'});
  await txt.check();
  await dialog.getByRole('tab',{name:'文件内容'}).click();
  await dialog.locator('.preview-file-text').filter({hasText:/^example\.com$/}).waitFor();
  await txt.click();
  await dialog.getByRole('checkbox',{name:'仅保留主域名'}).check();
  await page.waitForTimeout(350);
  await page.screenshot({path:process.env.CASTORICE_DESKTOP_SCREENSHOT.replace(/\.png$/, '-domains.png')});
  await page.keyboard.press('Escape');
  await save.click();
  await saved.waitFor({state:'visible',timeout:7000});
  assert.equal(await fs.readFile(path.join(exportDir,'castorice-rules.txt'),'utf8'),'example.com\n');
  await dialog.getByRole('button', { name: '关闭导出', exact: true }).click();
  await candidates[0].getByRole('button', { name: '重置工作区', exact: true }).click();
  await candidates[0].getByText('等待首次发现', { exact: true }).waitFor();
  await candidates[0].reload();
  await candidates[0].getByText('等待首次发现', { exact: true }).waitFor();
  assert(await candidates[0].getByRole('button', { name: '预览与导出规则', exact: true }).isDisabled());
  await candidates[0].screenshot({ path: process.env.CASTORICE_DESKTOP_SCREENSHOT });
  console.log(`Native UI theme (${systemDark ? 'dark' : 'light'}), keyboard, settings layout, saved visit time and request match, zoom, export, reset and reload: PASS`);
 }
 await page.getByRole('button', { name: '关闭窗口', exact: true }).evaluate(button => {
  setTimeout(() => button.click(), 100);
 });
} finally { await browser.close(); }
