const {test, expect} = require('/opt/node_modules/@playwright/test');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {errors, browserMemory, reveal, dismiss} = require('./storage.cjs');
const RATE = 60.0087172527;
// Requests that would start the game or touch OPFS through a worker.
function runtime(page) {
  const urls = [];
  page.on('request', r => { if (/\/(dw1\.(js|wasm)|io_worker\.js|seed_worker\.js)/.test(r.url())) urls.push(r.url()); });
  page.on('worker', w => urls.push(w.url()));
  return urls;
}
async function missing(page, url, expected) {
  const failures = errors(page), started = runtime(page);
  await page.goto(url);
  await expect(page.locator('#capabilities')).toBeVisible();
  const names = await page.locator('#capabilities li').evaluateAll(items => items.map(i => i.dataset.capability));
  expect(names).toEqual(expected);
  await expect(page.locator('#status')).toHaveText('El juego no puede arrancar en este navegador.');
  await expect(page.locator('#launcher')).toBeHidden();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => typeof Module)).toBe('undefined');
  expect(started).toEqual([]); expect(failures).toEqual([]);
}
test('without cross-origin isolation the Shell names it and loads nothing', async ({page}) => {
  // Browsers also withhold SharedArrayBuffer without isolation.
  await missing(page, '/isolated-off/', ['isolation', 'shared-memory']);
});
test('OPFS that refuses access counts as missing', async ({page}) => {
  await page.addInitScript(() => {
    StorageManager.prototype.getDirectory = () => Promise.reject(new DOMException('denied', 'SecurityError'));
  });
  await missing(page, '/', ['storage']);
});
test('without SharedArrayBuffer the Shell names it and loads nothing', async ({page}) => {
  await page.addInitScript(() => { delete globalThis.SharedArrayBuffer; });
  await missing(page, '/', ['shared-memory']);
});
test('without OPFS the Shell names it and loads nothing', async ({page}) => {
  await page.addInitScript(() => { delete StorageManager.prototype.getDirectory; });
  await missing(page, '/', ['storage']);
});
test('without Web Locks the Shell names it and loads nothing', async ({page}) => {
  await page.addInitScript(() => { delete Navigator.prototype.locks; });
  await missing(page, '/', ['locks']);
});
test('a second tab waits for the dw1-game lock without starting anything', async ({page, context}) => {
  const failures = errors(page);
  await page.goto('/');
  await expect(page.locator('#launcher')).toBeVisible();
  await expect(page.locator('#welcome')).toBeVisible();
  await expect(page.locator('#legal')).toContainText('No se distribuye ningún dato del juego');
  await expect(page.locator('#welcome')).toContainText('SLUS-01032');
  // The first time there is only the request for the disc; Memory cards and data are in Opciones.
  await expect(page.locator('#drop-zone')).toBeVisible();
  await expect(page.locator('#play')).toBeDisabled();
  for (const id of ['#play', '#title', '#logo']) await expect(page.locator(id)).toBeHidden();
  for (const id of ['#cards h3', '#clear']) await expect(await reveal(page, id)).toBeVisible();
  await dismiss(page);
  const second = await context.newPage();
  const secondFailures = errors(second), started = runtime(second);
  await second.goto('/');
  await expect(second.locator('#instance')).toBeVisible();
  await expect(second.locator('#instance')).toContainText('otra pestaña');
  await expect(second.locator('#launcher')).toBeHidden();
  await second.waitForTimeout(1000);
  expect(await second.evaluate(() => typeof Module)).toBe('undefined');
  expect(started).toEqual([]);
  await page.close();
  await expect(second.locator('#instance')).toBeHidden();
  await expect(second.locator('#launcher')).toBeVisible();
  await expect(second.locator('#pack-status')).toHaveText('Pack ausente');
  expect(failures).toEqual([]); expect(secondFailures).toEqual([]);
});

const sample = page => page.evaluate(() => ({t: performance.now(), ...Module.control()}));
async function running(page) {
  await page.goto('/?frames=1000000');
  await expect.poll(() => page.evaluate(() => window.Module?.control?.().vblanks ?? 0), {timeout:30000}).toBeGreaterThan(60);
  await expect(page.locator('#pause')).toHaveText('Pausa');
}
// VBlanks per second of wall time between two samples; frames end on whole VBlanks.
function rate(a, b) { return (b.vblanks - a.vblanks) * 1000 / (b.t - a.t); }
async function expectPaced(page, label, result) {
  const a = await sample(page);
  await page.waitForTimeout(2000);
  const b = await sample(page);
  result[label] = rate(a, b);
  expect(Math.abs(result[label] - RATE) / RATE, `${label}: ${result[label]} VBlank/s`).toBeLessThan(0.05);
}
async function expectHeld(page, result, label) {
  await expect.poll(() => page.evaluate(() => Module.control().held)).toBe(1);
  const a = await sample(page);
  await page.waitForTimeout(2000);
  const b = await sample(page);
  expect(b.vblanks).toBe(a.vblanks);
  expect(b.held).toBe(1);
  result[label] = {vblanks: a.vblanks, ms: b.t - a.t};
}
function hide(page, hidden) {
  return page.evaluate(hidden => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => hidden ? 'hidden' : 'visible'});
    Object.defineProperty(document, 'hidden', {configurable: true, get: () => hidden});
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}
function evidence(info, name, data) {
  fs.writeFileSync(path.join(process.env.DW1_WEB_BUILD, `shell-${name}-${info.project.name}.json`), JSON.stringify(data, null, 2));
}
test('Pausa freezes VBlanks and resumes without owing the paused wall time', async ({page}, info) => {
  test.setTimeout(120000);
  const failures = errors(page), result = {};
  await running(page);
  await expectPaced(page, 'rate_before', result);
  await page.locator('#pause').click();
  await expect(page.locator('#pause')).toHaveText('Reanudar');
  await expectHeld(page, result, 'paused');
  await page.locator('#pause').click();
  await expect(page.locator('#pause')).toHaveText('Pausa');
  await expect.poll(() => page.evaluate(() => Module.control().held)).toBe(0);
  await expectPaced(page, 'rate_after', result);
  const end = await sample(page);
  expect(end.resynchronizations).toBe(0);
  expect(end.pauses).toBe(1);
  expect(failures).toEqual([]);
  evidence(info, 'pause', {...result, end});
});
test('a hidden tab pauses; showing it resumes unless Pausa is active', async ({page}, info) => {
  test.setTimeout(120000);
  const failures = errors(page), result = {};
  await running(page);
  await hide(page, true);
  await expectHeld(page, result, 'hidden');
  await hide(page, false);
  await expect.poll(() => page.evaluate(() => Module.control().held)).toBe(0);
  await expectPaced(page, 'rate_after_visible', result);
  await page.locator('#pause').click();
  await hide(page, true);
  await hide(page, false);
  await expectHeld(page, result, 'manual_after_visible');
  await page.locator('#pause').click();
  await expectPaced(page, 'rate_after_manual', result);
  const end = await sample(page);
  expect(end.resynchronizations).toBe(0);
  expect(end.pauses).toBe(2);
  expect(failures).toEqual([]);
  evidence(info, 'visibility', {...result, end});
});
test('a frame later than 4 VBlanks resynchronizes once, without a catch-up burst', async ({page}, info) => {
  test.setTimeout(120000);
  const failures = errors(page), result = {};
  await running(page);
  const {late} = await sample(page);
  await page.evaluate(() => Module.stall(500));
  await expect.poll(async () => (await sample(page)).late, {message: 'the stalled frame counts as late'}).toBeGreaterThan(late);
  await expect.poll(() => page.evaluate(() => Module.control().resynchronizations)).toBe(1);
  await expectPaced(page, 'rate_after_stall', result);
  const end = await sample(page);
  expect(end.resynchronizations).toBe(1);
  expect(end.pauses).toBe(0);
  expect(failures).toEqual([]);
  evidence(info, 'stall', {...result, end});
});
async function seedSynthetic(page) {
  const pack = fs.readFileSync(path.join(process.env.DW1_WEB_BUILD, 'synthetic.pack'));
  const sha = crypto.createHash('sha256').update(pack).digest('hex');
  await page.route('**/__fixture/us.pack.sha256', r => r.fulfill({status: 404, body: ''}));
  await page.goto('/seed.html');
  await page.evaluate(sha => new Promise((resolve, reject) => {
    const worker = new Worker('/seed_worker.js');
    worker.onmessage = ({data}) => {
      if (data.step || data.progress !== undefined) return;
      worker.terminate(); data.error ? reject(Error(data.error)) : resolve();
    };
    worker.postMessage({url: '/__fixture/synthetic.pack', sha256: sha});
  }), sha);
}
// Another worker keeps us.pack locked, as a page that ran the game does while it tears down.
function holdPack(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const code = `(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('dw1');
      await (await dir.getFileHandle('us.pack')).createSyncAccessHandle();
      postMessage('held');
    })().catch(e => postMessage(e.name));`;
    window.holder = new Worker(URL.createObjectURL(new Blob([code], {type: 'text/javascript'})));
    holder.onmessage = ({data}) => data === 'held' ? resolve() : reject(Error(data));
  }));
}
test('Jugar is the only gesture: game on this page with a running AudioContext', async ({page}, info) => {
  const failures = errors(page);
  await seedSynthetic(page);
  // Returning with a Pack offers "Jugar" directly, without the welcome.
  await page.goto('/');
  await expect(page.locator('#pack-status')).toHaveText('Listo para jugar');
  await expect(page.locator('#launcher')).toBeVisible();
  await expect(page.locator('#welcome')).toBeHidden();
  await expect(page.locator('#play')).toBeEnabled();
  await expect(page.locator('#disc')).toBeEnabled();
  // Playwright's evaluations grant user activation, so nothing touches the Shell before the click:
  // an init script records the transient activation at each AudioContext construction, and a probe
  // context made at load without a gesture is the negative control (autoplay blocked).
  await page.addInitScript(() => {
    const Native = AudioContext;
    window.audioLog = [];
    window.audioStates = [];
    window.AudioContext = class extends Native {
      constructor(...args) {
        super(...args); audioLog.push(navigator.userActivation.isActive);
        this.addEventListener('statechange', () => audioStates.push(this.state));
      }
    };
    addEventListener('load', () => {
      const probe = new Native();
      setTimeout(() => { window.probe = {state: probe.state, activated: navigator.userActivation.hasBeenActive}; probe.close(); }, 300);
    });
  });
  await page.goto('/');
  await page.waitForTimeout(1500);
  const url = page.url();
  await page.locator('#play').click();
  const probe = await page.evaluate(() => window.probe);
  expect(probe).toEqual({state: 'suspended', activated: false});
  expect(await page.evaluate(() => window.audioLog)).toEqual([true]);
  await expect(page.locator('#launcher')).toBeHidden();
  await expect(page.locator('#game')).toBeVisible();
  await expect.poll(() => page.evaluate(() => audioStates.includes('running'))).toBe(true);
  expect(page.url()).toBe(url);
  // callMain prepends the program name to Module.arguments when main starts.
  expect((await page.evaluate(() => Module.arguments)).slice(-11)).toEqual(['--frames', '0', '--pack', 'dw1/us.pack', '--record-inputs', 'record.txt', '--digest', 'digest.txt', '--digest-sparse', '--state-ranges', 'dw1.ranges']);
  // The synthetic Pack reaches the game's C (via the I/O worker), which rejects its Manifest;
  // reaching the title is the class B Escena (title.spec.cjs).
  await expect.poll(() => page.evaluate(() => Module.finished)).toBe(1);
  await expect.poll(() => page.evaluate(() => Module.audioContext.state)).toBe('suspended');
  await expect(page.locator('#status')).toContainText('Manifest');
  await expect(page.locator('#pause')).toBeHidden();
  // "Borrar datos" brings back the welcome and the own-copy notice.
  await page.goto('/');
  await (await reveal(page, '#clear')).click();
  await expect.poll(() => page.evaluate(() => [document.querySelector('#pack-status').textContent, document.querySelector('#status').textContent])).toEqual(['Pack ausente', '']);
  await expect(page.locator('#welcome')).toBeVisible();
  await expect(page.locator('#legal')).toBeVisible();
  expect(failures).toEqual([]);
  evidence(info, 'play', {probe_without_gesture: probe, audio_context: 'running then suspended at finish', navigations: 0});
});
test('Borrar datos waits for a held Pack and reports a handle that stays held', async ({page}) => {
  test.setTimeout(120000);
  await seedSynthetic(page);
  await page.goto('/');
  await expect(page.locator('#pack-status')).toHaveText('Listo para jugar');
  await holdPack(page);
  await (await reveal(page, '#clear')).click();
  await page.waitForTimeout(1000);
  await expect(page.locator('#pack-status')).toHaveText('Listo para jugar');
  await page.evaluate(() => holder.terminate());
  await expect(page.locator('#pack-status')).toHaveText('Pack ausente', {timeout: 10000});
  await seedSynthetic(page);
  await page.goto('/');
  await expect(page.locator('#pack-status')).toHaveText('Listo para jugar');
  await holdPack(page);
  await (await reveal(page, '#clear')).click();
  await expect(page.locator('#status')).not.toHaveText('', {timeout: 10000});
  await expect(page.locator('#pack-status')).toHaveText('Listo para jugar');
});
test('a failed game download says so', async ({page}) => {
  await page.route('**/dw1.js*', r => r.abort());
  await page.goto('/?frames=1');
  await expect(page.locator('#status')).toHaveText('No se pudo descargar el juego. Recargá la página para reintentar.');
  await expect(page.locator('#game-error')).toBeVisible();
  await expect(page.locator('#game-error p')).toContainText('No se pudo descargar el juego');
});
test('frames reach the screen while the game thread runs', async ({page}) => {
  await page.goto('/?frames=100000&pattern=1');
  await expect.poll(() => page.evaluate(() => window.Module?.control?.().vblanks ?? 0), {timeout: 30000}).toBeGreaterThan(30);
  const read = () => page.evaluate(() => {
    const copy = document.createElement('canvas');
    copy.width = 320; copy.height = 240;
    const ctx = copy.getContext('2d', {willReadFrequently: true});
    ctx.drawImage(document.querySelector('#screen'), 0, 0);
    return Array.from(ctx.getImageData(0, 0, 320, 1).data).join();
  });
  const first = await read();
  await expect.poll(read).not.toBe(first);
  expect(await page.evaluate(() => Module.finished)).toBeUndefined();
});
// Frames sent to the main thread as ImageBitmap leaked one per frame in Chromium (spec 4.5).
test('a running game does not grow the browser', async ({page}) => {
  test.setTimeout(120000);
  const failures = errors(page);
  await page.goto('/?frames=0&pattern=1');
  await expect.poll(() => page.evaluate(() => window.Module?.frames?.shown ?? 0), {timeout: 30000}).toBeGreaterThan(300);
  const before = browserMemory(), shown = await page.evaluate(() => Module.frames.shown);
  await page.waitForTimeout(30000);
  expect(browserMemory() - before).toBeLessThan(100);
  expect(await page.evaluate(() => Module.frames.shown)).toBeGreaterThan(shown + 300);
  expect(failures).toEqual([]);
});

// Story 10.7: the screens of the Shell. No art of the disc: the title picture here is noise of this test.
// The synthetic Pack with a second file at the path of the title picture: an 8-bit TIM of the given width.
function titlePack(width) {
  const pack = fs.readFileSync(path.join(process.env.DW1_WEB_BUILD, 'synthetic.pack'));
  const tim = Buffer.alloc(20 + 512 + 12 + width * 240);
  tim.writeUInt32LE(16, 0); tim.writeUInt32LE(9, 4); tim.writeUInt32LE(524, 8);
  for (let i = 0; i < 256; i++) tim.writeUInt16LE(i * 129 & 0x7FFF, 20 + 2 * i);
  tim.writeUInt16LE(width / 2, 8 + 524 + 8); tim.writeUInt16LE(240, 8 + 524 + 10);
  for (let i = 8 + 524 + 12; i < tim.length; i++) tim[i] = i * 7;
  const offset = Math.ceil(pack.length / 2048) * 2048, result = Buffer.alloc(offset + tim.length);
  pack.copy(result); tim.copy(result, offset);
  result.writeUInt32LE(2, 12);
  const entry = result.subarray(64 + 128, 64 + 256);
  entry.write('\\ETCNA\\TITLE256.TIM;1');
  [100, Math.ceil(tim.length / 2048), 1, tim.length, offset].forEach((value, i) => entry.writeUInt32LE(value, 64 + 4 * i));
  crypto.createHash('sha256').update(tim).digest().copy(entry, 84);
  return result;
}
async function seedTitle(page, width) {
  await seedSynthetic(page);
  await page.evaluate(async base64 => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('dw1');
    const writable = await (await directory.getFileHandle('us.pack')).createWritable();
    await writable.write(Uint8Array.from(atob(base64), c => c.charCodeAt(0)));
    await writable.close();
  }, titlePack(width).toString('base64'));
}
test('the title is the picture in the Pack of the player, or text without it', async ({page}) => {
  const failures = errors(page);
  await seedTitle(page, 320);
  await page.goto('/');
  await expect(page.locator('#logo')).toBeVisible();
  await expect(page.locator('#title')).toBeHidden();
  // The pixel at 52,26 of the picture, through its palette.
  const index = (8 + 524 + 12 + 26 * 320 + 52) * 7 & 255, color = index * 129 & 0x7FFF;
  const pixel = await page.evaluate(() => [...document.querySelector('#logo').getContext('2d').getImageData(0, 0, 1, 1).data]);
  [color & 31, color >> 5 & 31, color >> 10 & 31].forEach((part, i) => expect(Math.abs(pixel[i] - part * 8.23)).toBeLessThanOrEqual(1));
  await seedTitle(page, 256); // another TIM
  await page.goto('/');
  await expect(page.locator('#title')).toBeVisible();
  await expect(page.locator('#logo')).toBeHidden();
  await seedSynthetic(page); // no such file
  await page.goto('/');
  await expect(page.locator('#title')).toBeVisible();
  await expect(page.locator('#logo')).toBeHidden();
  expect(failures).toEqual([]);
});
test('the home shows the last game of this build, and says when it is of another', async ({page}) => {
  const failures = errors(page);
  await seedSynthetic(page);
  await page.goto('/');
  await expect(page.locator('#play')).toHaveText('Jugar');
  await expect(page.locator('#last')).toBeHidden();
  const put = other => page.evaluate(async other => {
    const build = other ? '0'.repeat(64) : stateBuild(await (await fetch('/dw1.js')).text());
    const shot = document.createElement('canvas').toDataURL();
    await dwStore('states', 'readwrite', states => states.put({build, saved: Date.now(), shot, partner: 'Compañero'}, 'auto'));
  }, other);
  await put(false);
  await page.reload();
  await expect(page.locator('#last')).toContainText('Compañero');
  await expect(page.locator('#last-shot')).toBeVisible();
  await expect(page.locator('#continue')).toBeVisible();
  await expect(page.locator('#play')).toHaveText('Iniciar el juego');
  await put(true);
  await page.reload();
  await expect(page.locator('#state-warning')).toContainText('otra versión');
  await expect(page.locator('#play')).toHaveText('Iniciar el juego');
  for (const id of ['#continue', '#last', '#last-shot']) await expect(page.locator(id)).toBeHidden();
  await put(false);
  await page.reload();
  await expect(page.locator('#last')).toBeVisible();
  await (await reveal(page, '#clear')).click();
  await expect(page.locator('#pack-status')).toHaveText('Pack ausente');
  for (const id of ['#continue', '#last', '#last-shot']) await expect(page.locator(id)).toBeHidden();
  expect(failures).toEqual([]);
});
test('a disc that is not valid is reported on the home', async ({page}) => {
  await page.goto('/');
  await expect(page.locator('#disc')).toBeEnabled();
  await page.locator('#disc').setInputFiles({name: 'other.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(4096)});
  await expect(page.locator('#status')).not.toHaveText('');
  await expect(page.locator('#status')).toBeVisible();
});
test('only a testing host has the Debug section', async ({page}) => {
  await page.goto('/');
  await reveal(page, '#volume');
  await expect(page.locator('[data-tab=debug]')).toBeHidden();
  await page.route('**/sessions/', r => r.fulfill({status: 200, headers: {'Cross-Origin-Embedder-Policy': 'require-corp'}}));
  await page.reload();
  await expect(await reveal(page, '#debug-overlay')).toBeVisible();
  await expect(page.locator('#version')).toBeVisible();
});
// The Shell's own start of a game: the island, the menus and the history are those of a player.
async function play(page) {
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => isleFrames)).toBeGreaterThan(3);
  await page.evaluate(() => boot(['--frames', '100000', '--pattern']));
  await expect.poll(() => page.evaluate(() => window.Module?.control?.().vblanks ?? 0), {timeout: 30000}).toBeGreaterThan(60);
}
test('leaving the game takes two separate clicks; a failure closes the menu and says why', async ({page}) => {
  test.setTimeout(60000);
  await play(page);
  const leave = page.locator('#leave'), playing = () => page.evaluate(() => gameStarted);
  await page.locator('#pause').click();
  await leave.dblclick();
  await expect(leave).toHaveText('¿Salir del juego?');
  await page.keyboard.press('Escape'); // closing the menu forgets the question
  await page.locator('#pause').click();
  await expect(leave).toHaveText('Volver al inicio');
  await leave.click();
  await page.waitForTimeout(600);
  expect(await playing()).toBe(true);
  await leave.click();
  await expect(page.locator('#launcher')).toBeVisible();
  await play(page);
  await page.locator('#pause').click();
  await page.evaluate(() => { gameFailed('Primera causa'); gameFailed('Otra'); });
  await expect(page.locator('#hud.open')).toHaveCount(0);
  await expect(page.locator('#game-error p')).toHaveText('Primera causa');
});
test('the buttons fade while only playing; Debug shows its data over the game', async ({page}) => {
  test.setTimeout(60000);
  await page.route('**/sessions/**', r => r.fulfill({status: 200, headers: {'Cross-Origin-Embedder-Policy': 'require-corp'}}));
  await play(page);
  await expect(page.locator('#game')).toHaveClass(/idle/, {timeout: 8000});
  await page.mouse.move(300, 300);
  await expect(page.locator('#game')).not.toHaveClass(/idle/);
  await (await reveal(page, '#debug-overlay')).check();
  await dismiss(page);
  await expect(page.locator('#dbg')).toContainText(/VBlank +\d+[^]*Commit/);
});
test('the island is not drawn during the game', async ({page}) => {
  test.setTimeout(60000);
  await play(page);
  const frames = await page.evaluate(() => isleFrames);
  await page.waitForTimeout(10000);
  expect(await page.evaluate(() => isleFrames)).toBe(frames);
});
test('a menu pauses the game; Escape and the back button go one level up', async ({page}) => {
  const failures = errors(page);
  await play(page);
  const url = page.url(), held = value => expect.poll(() => page.evaluate(() => Module.control().held)).toBe(value);
  await page.keyboard.press('Escape');
  await expect(page.locator('#hud.open')).toBeVisible();
  await held(1);
  await page.locator('[data-open=options]').filter({visible: true}).click();
  await expect(page.locator('#options')).toBeVisible();
  await page.locator('[data-tab=controls]').click();
  await expect(page.locator('#controls .remap').first()).toBeHidden();
  await page.locator('[data-tab=data]').click();
  await expect(page.locator('#clear')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('#options')).toBeHidden();
  await expect(page.locator('#hud.open')).toBeVisible();
  await held(1);
  await page.goBack();
  await expect(page.locator('#hud.open')).toHaveCount(0);
  await held(0);
  await page.locator('#pause').click();
  await page.locator('#pause').click();
  await held(0);
  expect(page.url()).toBe(url);
  expect(await page.evaluate(() => Module.control().resynchronizations)).toBe(0);
  expect(failures).toEqual([]);
});
for (const [width, height] of [[1280, 760], [390, 800], [800, 384]]) test(`nothing overlaps or scrolls sideways at ${width}x${height}`, async ({page}, info) => {
  test.setTimeout(90000);
  await page.setViewportSize({width, height});
  // Buttons in sight that are over another one or out of the window's width, and containers wider than it.
  const problems = () => page.evaluate(() => {
    const menu = document.querySelector('.sheet.open') || document.querySelector('#hud.open');
    const root = menu || document.querySelector('#game:not([hidden])') || document.querySelector('#launcher');
    const boxes = [...root.querySelectorAll('button, select, input, label')].filter(e => !e.closest('[role=tablist]') && e.checkVisibility() &&
      !(e.tagName === 'INPUT' && e.closest('label'))).map(e => [e.id || e.textContent.trim(), e.getBoundingClientRect()]);
    const over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    return [...boxes.flatMap(([name, a], i) => [...boxes.slice(i + 1).filter(([, b]) => over(a, b)).map(([other]) => name + ' / ' + other),
      ...a.left < 0 || a.right > innerWidth ? [name + ' outside'] : []]),
      ...[document.documentElement, root, ...root.querySelectorAll('.scroll')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.id + ' scrolls')];
  });
  const check = async name => {
    expect(await problems(), name).toEqual([]);
    await page.screenshot({path: path.join(process.env.DW1_WEB_BUILD, `shell-${width}x${height}-${name}-${info.project.name}.png`)});
  };
  await page.goto('/');
  await expect(page.locator('#welcome')).toBeVisible();
  await check('first');
  await seedTitle(page, 320);
  await page.goto('/');
  await expect(page.locator('#logo')).toBeVisible();
  await check('home');
  for (const id of ['#scale', '#volume', '#autosave', '#controls', '#clear']) { await reveal(page, id); await check('options-' + id.slice(1)); }
  await dismiss(page);
  await page.evaluate(() => boot(['--frames', '100000', '--pattern']));
  await expect.poll(() => page.evaluate(() => window.Module?.frames?.shown ?? 0), {timeout: 30000}).toBeGreaterThan(10);
  await check('game');
  await page.locator('#pause').click();
  await check('pause');
  await page.locator('[data-open=slots]').filter({visible: true}).click();
  await check('slots');
});
