const {test, expect} = require('/opt/node_modules/@playwright/test');
const fs = require('fs');
const path = require('path');
const {errors, store, reveal, dismiss} = require('./storage.cjs');
const {padRead, input, running, expectLatched, fakePad, setPad} = require('./input_helpers.cjs');
const CROSS = 1 << 14, CIRCLE = 1 << 13, SQUARE = 1 << 15;
// docs/port/controls.md, as the current PortSettings.
const DEFAULTS = {schema_version: 13, volume: 1, scale: 0, speed: 1, autosave: 60, video: {resolution: 1, smooth: false, wide: false}, partner_panel: false, guide: false, guide_hide_unseen: false, game: {short_fades: false}, rewind: false, stick_dpad: false, controls: {
  keyboard: {select: ['Backspace'], start: ['Enter'], up: ['ArrowUp', 'KeyW'], right: ['ArrowRight', 'KeyD'],
    down: ['ArrowDown', 'KeyS'], left: ['ArrowLeft', 'KeyA'], l2: ['Digit1'], r2: ['Digit3'], l1: ['KeyQ'],
    r1: ['KeyE'], triangle: ['KeyI'], circle: ['KeyL'], cross: ['KeyK'], square: ['KeyJ'], fast: ['KeyF']},
  gamepad: {select: [8], start: [9], up: [12], right: [15], down: [13], left: [14], l2: [6], r2: [7], l1: [4],
    r1: [5], triangle: [3], circle: [1], cross: [0], square: [2], fast: [11]}}};
async function seed(page, value) { await page.goto('/seed.html'); await store(page, value); }
async function record(page) { await page.goto('/seed.html'); return store(page); }
async function options(page) {
  await page.goto('/');
  await expect(page.locator('#launcher')).toBeVisible();
  await reveal(page, '#controls');
  await expect(page.locator('#controls tbody tr')).toHaveCount(15);
}
const cell = (page, button, kind) => page.locator(`#controls tr[data-button=${button}] .${kind}`);
async function expectKey(page, key, value) {
  await page.keyboard.down(key);
  await expectLatched(page, (await input(page)).seq, padRead(value));
  await page.keyboard.up(key);
  await expectLatched(page, (await input(page)).seq, 0);
}
function evidence(info, name, data) {
  fs.writeFileSync(path.join(process.env.DW1_WEB_BUILD, `settings-${name}-${info.project.name}.json`), JSON.stringify(data, null, 2));
}

test('a reassigned key survives a reload and reaches PadRead', async ({page}, info) => {
  test.setTimeout(120000);
  const failures = errors(page);
  await options(page);
  await page.locator('#controls tr[data-button=cross] .remap').click();
  await expect(page.locator('#remap-status')).toContainText('Cross');
  await page.keyboard.press('z');
  await expect(cell(page, 'cross', 'keys')).toHaveText('KeyZ');
  await expect.poll(async () => (await store(page))?.controls.keyboard.cross).toEqual(['KeyZ']);
  await page.reload();
  await reveal(page, '#controls');
  await expect(cell(page, 'cross', 'keys')).toHaveText('KeyZ');
  const stored = await record(page);
  expect(stored.schema_version).toBe(13);
  expect(stored.controls.keyboard.cross).toEqual(['KeyZ']);
  await running(page);
  await expectKey(page, 'z', CROSS);
  await expectKey(page, 'k', 0);
  expect(failures).toEqual([]);
  evidence(info, 'keyboard', stored);
});
test('a reassigned gamepad button survives a reload and reaches PadRead', async ({page}) => {
  test.setTimeout(120000);
  const failures = errors(page);
  await options(page);
  await fakePad(page);
  await page.locator('#controls tr[data-button=circle] .remap').click();
  await setPad(page, {buttons: {16: 1}});
  await expect(cell(page, 'circle', 'pads')).toHaveText('16');
  await setPad(page, {buttons: {16: 0}});
  await expect.poll(async () => (await store(page))?.controls.gamepad.circle).toEqual([16]);
  await page.reload();
  await running(page);
  await fakePad(page);
  await setPad(page, {buttons: {16: 1}});
  await expectLatched(page, (await input(page)).seq + 1, padRead(CIRCLE));
  await setPad(page, {buttons: {16: 0, 1: 1}});
  await expectLatched(page, (await input(page)).seq + 1, 0);
  await setPad(page, {buttons: {1: 0}});
  // Any assigned index follows the trigger rule, whatever the browser reports as `pressed`.
  await setPad(page, {buttons: {16: {pressed: true, value: 0.5}}});
  await expectLatched(page, (await input(page)).seq + 1, 0);
  await setPad(page, {buttons: {16: {pressed: false, value: 0.6}}});
  await expectLatched(page, (await input(page)).seq + 1, padRead(CIRCLE));
  expect(failures).toEqual([]);
});
test('a gamepad button taken by another button leaves its old button', async ({page}) => {
  test.setTimeout(120000);
  const failures = errors(page);
  await options(page);
  await fakePad(page);
  await page.locator('#controls tr[data-button=circle] .remap').click();
  await setPad(page, {buttons: {0: 1}});
  await expect(cell(page, 'circle', 'pads')).toHaveText('0');
  await expect(cell(page, 'cross', 'pads')).toHaveText('—');
  await setPad(page, {buttons: {0: 0}});
  await expect.poll(async () => (await store(page))?.controls.gamepad.cross).toEqual([]);
  await running(page);
  await fakePad(page);
  await setPad(page, {buttons: {0: 1}});
  await expectLatched(page, (await input(page)).seq + 1, padRead(CIRCLE));
  expect(failures).toEqual([]);
});
test('Tab and shortcuts pass through a capture', async ({page}) => {
  const failures = errors(page);
  await options(page);
  await page.locator('#controls tr[data-button=start] .remap').click();
  const cancelled = init => page.evaluate(init => !dispatchEvent(new KeyboardEvent('keydown', {cancelable: true, ...init})), init);
  expect(await cancelled({code: 'Tab'})).toBe(false);
  expect(await cancelled({code: 'KeyZ', ctrlKey: true})).toBe(false);
  await expect(page.locator('#remap-status')).toContainText('Start');
  await expect(cell(page, 'start', 'keys')).toHaveText('Enter');
  expect(failures).toEqual([]);
});
for (const [name, write, warning] of [['a change', true, 'No se pudieron guardar'], ['a migration', false, 'No se pudo guardar']]) {
  test(`a failed write of ${name} warns and keeps the mapping in memory`, async ({page}) => {
    test.setTimeout(120000);
    const failures = errors(page);
    const v1 = {schema_version: 1, stick_dpad: false, keyboard: {KeyK: 'cross'}};
    if (!write) await seed(page, v1);
    await page.addInitScript(() => {
      IDBObjectStore.prototype.put = () => { throw new DOMException('blocked for the test', 'QuotaExceededError'); };
    });
    await options(page);
    if (write) {
      await page.locator('#controls tr[data-button=cross] .remap').click();
      await page.keyboard.press('z');
      await expect(cell(page, 'cross', 'keys')).toHaveText('KeyZ');
    }
    await expect(page.locator('#settings-warning')).toContainText(warning);
    await page.evaluate(() => boot(['--frames', '0']));
    await expect.poll(() => page.evaluate(() => window.Module?.control?.().vblanks ?? 0), {timeout: 30000}).toBeGreaterThan(120);
    if (write) await expectKey(page, 'z', CROSS);
    else await expectKey(page, 'k', CROSS);
    if (!write) expect(await record(page)).toEqual(v1);
    expect(failures).toEqual([]);
  });
}
test('a v1 record with an unknown button is never overwritten', async ({page}) => {
  const failures = errors(page);
  const v1 = {schema_version: 1, stick_dpad: false, keyboard: {KeyZ: 'bogus'}};
  await seed(page, v1);
  await options(page);
  await expect(page.locator('#settings-warning')).toContainText('no se pueden leer');
  expect(await record(page)).toEqual(v1);
  expect(failures).toEqual([]);
});
test('a gamepad button held when the capture starts does not count', async ({page}) => {
  test.setTimeout(120000);
  const failures = errors(page);
  await options(page);
  await fakePad(page);
  await setPad(page, {buttons: {0: 1}});
  await page.locator('#controls tr[data-button=circle] .remap').click();
  await page.waitForTimeout(300);
  await expect(cell(page, 'circle', 'pads')).toHaveText('1');
  await setPad(page, {buttons: {16: 1}});
  await expect(cell(page, 'circle', 'pads')).toHaveText('16');
  await expect(cell(page, 'cross', 'pads')).toHaveText('0');
  expect(failures).toEqual([]);
});
test('modifiers, Tab and autorepeat are not captured; a pending capture ends with the game', async ({page}) => {
  test.setTimeout(120000);
  const failures = errors(page);
  await options(page);
  await page.locator('#controls tr[data-button=start] .remap').click();
  for (const key of ['Control', 'Alt', 'Tab']) await page.keyboard.press(key);
  await page.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', {code: 'KeyZ', repeat: true})));
  await expect(page.locator('#remap-status')).toContainText('Start');
  await expect(cell(page, 'start', 'keys')).toHaveText('Enter');
  // Stealing K from Cross reports it unbound.
  await page.keyboard.press('k');
  await expect(cell(page, 'start', 'keys')).toHaveText('KeyK');
  await expect(page.locator('#remap-status')).toContainText('Sin asignar en teclado: Cross');
  // A capture still open when the game boots does not take the game's first key.
  await page.locator('#controls tr[data-button=square] .remap').click();
  await page.evaluate(() => boot(['--frames', '0']));
  await expect.poll(() => page.evaluate(() => window.Module?.control?.().vblanks ?? 0), {timeout: 30000}).toBeGreaterThan(120);
  await page.keyboard.down('k');
  await expectLatched(page, (await input(page)).seq, padRead(1 << 3));
  await page.keyboard.up('k');
  await expect(cell(page, 'square', 'keys')).toHaveText('KeyJ');
  expect(failures).toEqual([]);
});
test('without IndexedDB the game boots with the defaults and a warning', async ({page}) => {
  test.setTimeout(120000);
  const failures = errors(page);
  await page.addInitScript(() => {
    IDBFactory.prototype.open = function () { throw new DOMException('blocked for the test', 'SecurityError'); };
  });
  await options(page);
  await expect(page.locator('#settings-warning')).toContainText('No se pudieron leer las opciones');
  await running(page);
  await expectKey(page, 'k', CROSS);
  expect(failures).toEqual([]);
});
test('a key taken by another button leaves its old button; Escape cancels', async ({page}) => {
  test.setTimeout(120000);
  const failures = errors(page);
  await options(page);
  await page.locator('#controls tr[data-button=triangle] .remap').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#remap-status')).toHaveText('');
  await expect(cell(page, 'triangle', 'keys')).toHaveText('KeyI');
  await page.locator('#controls tr[data-button=square] .remap').click();
  await page.keyboard.press('k');
  await expect(cell(page, 'square', 'keys')).toHaveText('KeyK');
  await expect(cell(page, 'cross', 'keys')).toHaveText('—');
  // The write is asynchronous; a navigation right after it would abort it.
  await expect.poll(async () => (await store(page))?.controls.keyboard.square).toEqual(['KeyK']);
  await running(page);
  await expectKey(page, 'k', SQUARE);
  await expectKey(page, 'j', 0);
  expect(failures).toEqual([]);
});
test('Restaurar valores por defecto returns to docs/port/controls.md', async ({page}) => {
  test.setTimeout(120000);
  const failures = errors(page);
  await options(page);
  await page.locator('#controls tr[data-button=cross] .remap').click();
  await page.keyboard.press('z');
  await page.locator('#stick-dpad').check();
  await expect(cell(page, 'cross', 'keys')).toHaveText('KeyZ');
  await page.locator('#restore-defaults').click();
  await expect(cell(page, 'cross', 'keys')).toHaveText('KeyK');
  await expect(page.locator('#stick-dpad')).not.toBeChecked();
  await expect.poll(() => store(page)).toEqual(DEFAULTS);
  expect(await record(page)).toEqual(DEFAULTS);
  await running(page);
  await expectKey(page, 'k', CROSS);
  await expectKey(page, 'z', 0);
  expect(failures).toEqual([]);
});
test('the stick option persists and drives the D-pad', async ({page}) => {
  test.setTimeout(120000);
  const failures = errors(page);
  await options(page);
  await page.locator('#stick-dpad').check();
  await expect.poll(async () => (await store(page))?.stick_dpad).toBe(true);
  await page.reload();
  await expect(page.locator('#stick-dpad')).toBeChecked();
  await running(page);
  await fakePad(page);
  await setPad(page, {axes: [0, -1, 0, 0]});
  await expectLatched(page, (await input(page)).seq + 1, padRead(1 << 4));
  expect(failures).toEqual([]);
});
test('a schema_version 8 record only gains what came later, turned off', async ({page}) => {
  const {partner_panel, guide, guide_hide_unseen, game, rewind, ...v8} = structuredClone(DEFAULTS);
  Object.assign(v8, {schema_version: 8, scale: 3, volume: 0.4, video: {resolution: 3, smooth: true, wide: true}});
  await seed(page, v8);
  await options(page);
  expect(await record(page)).toEqual({...v8, schema_version: 13, partner_panel: false, guide: false, guide_hide_unseen: false, game: {short_fades: false}, rewind: false});
});
for (const [from, to] of [[1, 0], [2, 2], [4, 4]]) test(`schema_version 11 with size ×${from} becomes ${to || '«Ajustar»'}`, async ({page}) => {
  const v11 = {...structuredClone(DEFAULTS), schema_version: 11, scale: from};
  await seed(page, v11);
  await options(page);
  expect(await record(page)).toEqual({...v11, schema_version: 13, scale: to});
});
test('a schema_version 1 record migrates without losing data', async ({page}, info) => {
  test.setTimeout(120000);
  const failures = errors(page);
  const v1 = {schema_version: 1, stick_dpad: true, keyboard: {KeyZ: 'cross', KeyX: 'circle', Enter: 'start'},
    unknown_future_field: {kept: [1, 2, 3]}};
  await seed(page, v1);
  await options(page);
  await expect(cell(page, 'cross', 'keys')).toHaveText('KeyZ');
  await expect(page.locator('#stick-dpad')).toBeChecked();
  const migrated = await record(page);
  expect(migrated).toEqual({schema_version: 13, volume: 1, scale: 0, speed: 1, autosave: 60, video: {resolution: 1, smooth: false, wide: false}, partner_panel: false, guide: false, guide_hide_unseen: false, game: {short_fades: false}, rewind: false, stick_dpad: true, unknown_future_field: {kept: [1, 2, 3]},
    controls: {keyboard: {...Object.fromEntries(Object.keys(DEFAULTS.controls.keyboard).map(b => [b, []])),
      cross: ['KeyZ'], circle: ['KeyX'], start: ['Enter'], fast: ['KeyF']}, gamepad: DEFAULTS.controls.gamepad}});
  await running(page);
  await expectKey(page, 'z', CROSS);
  await expectKey(page, 'x', CIRCLE);
  await expectKey(page, 'k', 0);
  expect(failures).toEqual([]);
  evidence(info, 'migration', {seeded: v1, migrated});
});
for (const [name, value, text] of [['newer', {schema_version: 99, anything: true}, 'más nueva'],
  ['unreadable', 'not an object', 'no se pueden leer'],
  ['duplicated', {...DEFAULTS, controls: {...DEFAULTS.controls,
    keyboard: {...DEFAULTS.controls.keyboard, square: ['KeyK']}}}, 'no se pueden leer'],
  ['mistyped', {...DEFAULTS, controls: {...DEFAULTS.controls,
    gamepad: {...DEFAULTS.controls.gamepad, cross: ['x']}}}, 'no se pueden leer'],
  ['misscaled', {...DEFAULTS, scale: 2.5}, 'no se pueden leer'],
  ['misdrawn', {...DEFAULTS, video: {resolution: 5, smooth: false, wide: false}}, 'no se pueden leer'],
  ['misspeeded', {...DEFAULTS, speed: 3}, 'no se pueden leer'],
  ['malformed', {schema_version: 2, stick_dpad: 'yes', controls: {}}, 'no se pueden leer']]) {
  test(`a ${name} record runs the defaults and is never overwritten`, async ({page}) => {
    test.setTimeout(120000);
    const failures = errors(page);
    await seed(page, value);
    await options(page);
    await expect(page.locator('#settings-warning')).toContainText(text);
    await page.locator('#controls tr[data-button=cross] .remap').click();
    await page.keyboard.press('z');
    await expect(cell(page, 'cross', 'keys')).toHaveText('KeyZ');
    // The change lives in memory for this session, and the next one starts from the defaults.
    await page.evaluate(() => boot(['--frames', '0']));
    // A live game, unlike the test URLs, always records and hashes few screens.
    expect(await page.evaluate(() => Module.arguments)).toEqual(expect.arrayContaining(['--record-inputs', '--digest-sparse', '--state-ranges', 'dw1.ranges']));
    await expect.poll(() => page.evaluate(() => window.Module?.control?.().vblanks ?? 0), {timeout: 30000}).toBeGreaterThan(120);
    await expectKey(page, 'z', CROSS);
    expect(await record(page)).toEqual(value);
    await running(page);
    await expectKey(page, 'k', CROSS);
    expect(failures).toEqual([]);
  });
}
// The real frame stays on the canvas: only CSS scales it. A noise pattern, drawn while paused so no frame replaces it,
// shows any filtering or uneven pixel.
async function size(page, value) {
  await (await reveal(page, `#scale [data-v="${value}"]`)).click();
  await dismiss(page);
}
async function scaled(page, tolerance) {
  const before = await page.evaluate(() => {
    const screen = document.querySelector('#screen'), context = screen.getContext('2d');
    const image = context.createImageData(screen.width, screen.height);
    let seed = 1;
    for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : (seed = seed * 48271 % 2147483647) & 255;
    context.putImageData(image, 0, 0);
    const box = screen.getBoundingClientRect();
    return {box: {x: box.x, y: box.y, width: box.width, height: box.height}, width: screen.width, height: screen.height};
  });
  const png = (await page.screenshot({style: '#hud, #notices { visibility: hidden } #game { scrollbar-width: none }', fullPage: !await page.evaluate(() => document.fullscreenElement?.id)})).toString('base64');
  const different = await page.evaluate(async ([png, {box, width, height}, tolerance]) => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob(), {colorSpaceConversion: 'none'});
    const copy = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    copy.drawImage(bitmap, 0, 0);
    const ratio = devicePixelRatio;
    const x0 = Math.round((box.x + scrollX) * ratio), y0 = Math.round((box.y + scrollY) * ratio);
    box.width = Math.round(box.width * ratio); box.height = Math.round(box.height * ratio);
    const multiple = box.width / width;
    const shot = copy.getImageData(x0, y0, box.width, box.height).data;
    const original = document.querySelector('#screen').getContext('2d').getImageData(0, 0, width, height).data;
    // Playwright cuts Firefox's full screen capture at the viewport height.
    const rows = Math.min(box.height, bitmap.height - y0);
    let different = 0;
    // Every screen pixel, not one per cell: the ×1 reduction is then the original by any choice of sample.
    // One level of 255: Firefox's software compositor rounds a few components of the last row.
    for (let y = 0; y < rows; y++) for (let x = 0; x < box.width; x++) for (let c = 0; c < 3; c++)
      if (Math.abs(shot[(y * box.width + x) * 4 + c] - original[(Math.floor(y / multiple) * width + Math.floor(x / multiple)) * 4 + c]) > tolerance) different++;
    return different;
  }, [png, before, tolerance]);
  return {...before, different};
}
// Paused as a hidden tab is, so no menu covers the screen and opening or closing one does not resume.
const hidden = (page, value) => page.evaluate(value => {
  Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => value ? 'hidden' : 'visible'});
  document.dispatchEvent(new Event('visibilitychange'));
}, value);
async function paused(page) {
  await hidden(page, true);
  await expect.poll(() => page.evaluate(() => Module.control().held)).toBe(1);
  // Two animation frames: the last presented frame is already painted.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}
test('the screen scales by whole pixels, fits full screen and persists', async ({page, browserName}) => {
  test.setTimeout(120000);
  const failures = errors(page), tolerance = browserName === 'firefox' ? 1 : 0, chosen = value => expect(page.locator(`#scale [data-v="${value}"]`)).toHaveAttribute('aria-pressed', 'true');
  await options(page);
  await reveal(page, '#scale');
  await chosen(0);
  await page.locator('#scale [data-v="3"]').click();
  await expect.poll(async () => (await store(page))?.scale).toBe(3);
  await running(page);
  await chosen(3);
  await paused(page);
  for (const multiple of [3, 4, 1, 2]) {
    await size(page, multiple);
    await chosen(multiple);
    const shown = await scaled(page, tolerance);
    expect([shown.box.width, shown.box.height], `×${multiple}`).toEqual([shown.width * multiple, shown.height * multiple]);
    expect(shown.different, `×${multiple}`).toBe(0);
  }
  await page.locator('#fullscreen').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game');
  await expect.poll(() => page.evaluate(() => {
    const screen = document.querySelector('#screen'), box = screen.getBoundingClientRect();
    const fit = Math.floor(Math.min(innerWidth / screen.width, innerHeight / screen.height));
    return fit >= 1 && box.width === screen.width * fit && box.height === screen.height * fit;
  })).toBe(true);
  expect((await scaled(page, tolerance)).different, 'full screen').toBe(0);
  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(() => page.evaluate(() => document.querySelector('#screen').getBoundingClientRect().width / document.querySelector('#screen').width)).toBe(2);
  // The game keeps running and still gets its keys after using the controls.
  await hidden(page, false);
  await expect.poll(() => page.evaluate(() => Module.control().held)).toBe(0);
  await expectKey(page, 'k', CROSS);
  expect(failures).toEqual([]);
});
test('«Ajustar» fills the window', async ({page}) => {
  await running(page);
  for (const [width, height] of [[1280, 760], [390, 800], [800, 384]]) {
    await page.setViewportSize({width, height});
    await expect.poll(() => page.evaluate(() => {
      const box = document.querySelector('#screen').getBoundingClientRect();
      return Math.max(box.width / innerWidth, box.height / innerHeight);
    }), {message: `${width}x${height}`}).toBeCloseTo(1, 2);
  }
});
test('the partner panel never covers the screen and is remembered', async ({page}) => {
  test.setTimeout(120000);
  const failures = errors(page);
  // Pixels of the screen under the panel, and whether the panel is inside the page.
  const overlap = () => page.evaluate(() => {
    const a = document.querySelector('#screen').getBoundingClientRect(), b = document.querySelector('#partner').getBoundingClientRect();
    return [Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)),
      b.width > 0 && b.left >= 0 && b.right <= innerWidth];
  });
  await running(page);
  await expect(page.locator('#partner')).toBeHidden();
  await page.keyboard.press('F9');
  await expect(page.locator('#partner')).toBeVisible();
  for (const width of [360, 700, 1280]) {
    await page.setViewportSize({width, height: 720});
    await expect.poll(overlap, {message: `${width} px`}).toEqual([0, true]);
  }
  await page.locator('#fullscreen').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game');
  await expect.poll(overlap, {message: 'full screen'}).toEqual([0, true]);
  await page.evaluate(() => document.exitFullscreen());
  await page.reload();
  await expect(page.locator('#partner')).toBeVisible();
  await page.locator('#partner-toggle').click();
  await expect(page.locator('#partner')).toBeHidden();
  await expect.poll(async () => (await store(page)).partner_panel).toBe(false);
  expect(failures).toEqual([]);
});
test('the 3D resolution changes from the next frame, keeps the size on screen and persists', async ({page}) => {
  test.setTimeout(120000);
  const failures = errors(page);
  const shown = () => page.evaluate(() => {
    const screen = document.querySelector('#screen'), box = screen.getBoundingClientRect();
    return [screen.width, screen.height, box.width, box.height];
  });
  await options(page);
  await reveal(page, '#scale');
  await page.locator('#scale [data-v="1"]').click();
  await running(page);
  await expect.poll(shown).toEqual([320, 240, 320, 240]);
  // The menu pauses the game: the next frame comes once it closes.
  for (const [value, scale] of [['2', 2], ['4', 4], ['1', 1]]) {
    await (await reveal(page, '#resolution')).selectOption(value);
    await dismiss(page);
    await expect.poll(shown).toEqual([320 * scale, 240 * scale, 320, 240]);
  }
  await (await reveal(page, '#resolution')).selectOption('3');
  await page.locator('#smooth').check();
  await expect.poll(async () => (await store(page)).video).toEqual({resolution: 3, smooth: true, wide: false});
  await page.reload();
  await options(page);
  await expect(page.locator('#resolution')).toHaveValue('3');
  await expect(page.locator('#smooth')).toBeChecked();
  await running(page);
  await expect.poll(shown).toEqual([960, 720, 320, 240]);
  // Whole console pixels at ×3, so nothing is dropped; at ×1 the browser smooths what does not fit.
  await expect(page.locator('#screen')).toHaveCSS('image-rendering', 'auto');
  await (await reveal(page, '#scale [data-v="3"]')).click();
  await expect(page.locator('#screen')).toHaveCSS('image-rendering', 'pixelated');
  await (await reveal(page, '#wide')).check();
  await dismiss(page);
  await expect.poll(shown).toEqual([426 * 3, 720, 426 * 3, 720]);
  await expect.poll(async () => (await store(page)).video).toEqual({resolution: 3, smooth: true, wide: true});
  await (await reveal(page, '#wide')).uncheck();
  await dismiss(page);
  await expect.poll(shown).toEqual([960, 720, 960, 720]);
  expect(failures).toEqual([]);
});
test.describe('fractional zoom', () => {
  test.use({deviceScaleFactor: 1.5});
  test('a pixel of the game is a whole number of device pixels', async ({page, browserName}) => {
    test.skip(browserName === 'firefox', 'Playwright does not emulate deviceScaleFactor in headed Firefox');
    test.setTimeout(120000);
    await running(page);
    await paused(page);
    await size(page, 3);
    // ×3 at 1.5 is 4.5 device pixels: 5 are used.
    const shown = await scaled(page, 0);
    expect(shown.box.width * 1.5 / shown.width).toBeCloseTo(5);
    expect(shown.different).toBe(0);
  });
});
test('fast forward does not take a key that the player already uses', async ({page}) => {
  const failures = errors(page);
  const {speed, video, ...v4} = structuredClone(DEFAULTS);
  v4.schema_version = 4; v4.scale = 1; v4.volume = 0.3; v4.extra = 'kept';
  v4.controls.keyboard.cross = ['KeyF']; delete v4.controls.keyboard.fast; delete v4.controls.gamepad.fast;
  await seed(page, v4);
  await options(page);
  await expect(cell(page, 'fast', 'keys')).toHaveText('—');
  const migrated = await record(page);
  expect(migrated).toEqual({...v4, scale: 0, schema_version: 13, speed: 1, autosave: 60, video: {resolution: 1, smooth: false, wide: false}, partner_panel: false, guide: false, guide_hide_unseen: false, game: {short_fades: false}, rewind: false, controls: {
    keyboard: {...v4.controls.keyboard, fast: []}, gamepad: {...v4.controls.gamepad, fast: [11]}}});
  expect(failures).toEqual([]);
});
