// Story 9.4 (FR-19): a state saved in the browser continues like the uninterrupted game. The recordings are Scene
// starts (tools/port/scenes/starts.py), whose digest is the native one.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {seed, errors, store, reveal, dismiss} = require('./storage.cjs');
const {shell, card} = require('./cards_helpers.cjs');
const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');
test.describe.configure({mode: 'parallel'}); // one worker unless DW1_WEB_WORKERS says otherwise; a covered Firefox window hardly draws, and clicks wait for it
const directory = path.join(process.env.DW1_WEB_BUILD, 'starts');
const starts = fs.existsSync(path.join(directory, 'index.json')) ? JSON.parse(fs.readFileSync(path.join(directory, 'index.json'))) : [];
const vblank = page => page.evaluate(() => window.Module?.states?.vblank() ?? 0);
const until = (page, n) => expect.poll(() => vblank(page), {timeout: 600000, intervals: [50]}).toBeGreaterThanOrEqual(n);
// The OPFS listing keeps Chromium's temporary profile from losing the Pack (docs/port/triage.md, row 19).
const finish = page => expect.poll(() => page.evaluate(async () => {
  for await (const _ of (await (await navigator.storage.getDirectory()).getDirectoryHandle('dw1')).keys());
  return window.Module?.finished;
}), {timeout: 900000, intervals: [2000]}).toBe(0);
const slot = (page, name) => page.locator(`#slot-list li[data-slot=${name}]`);
// Two clicks, with time between them: a double click must not confirm.
async function replace(page, name) {
  await open(page);
  const button = slot(page, name).locator('button').first();
  await button.click();
  await expect(button).toHaveText('¿Reemplazar?');
  await page.waitForTimeout(500);
  await button.click();
  await expect(page.locator('#state-status')).toHaveText('Partida guardada.');
  await expect(page.locator('#state-status')).toHaveCSS('opacity', '1');
  await dismiss(page);
}
const open = page => reveal(page, '#slot-list');
// Sets one option as a player does; the menu closes and the Game goes on.
async function option(page, selector, act = control => control.click()) {
  await act(await reveal(page, selector));
  await dismiss(page);
}
const speed = async (page, value) => {
  await option(page, `#speed [data-v="${value}"]`);
  await expect(page.locator('#fast')).toHaveText('Velocidad ×' + value);
};
const digest = page => page.evaluate(() => Module.playtestSnapshot.digest);

// `trn`: the main loop, a copy at most 5 s old. `std`: a tournament battle (VBlanks 2510 to 7986 without a safe point).
for (const [name, save] of [['trn', 3600], ['std', 5000]]) {
  const start = starts.find(s => s.name === name);
  test(`${name}: save, reload the page, continue`, async ({page}) => {
    test.setTimeout(1800000);
    const failures = errors(page);
    await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
    await shell(page);
    const bytes = fs.readFileSync(path.join(directory, name + '.mcd'));
    await card(page, 0, bytes);
    const url = `/?cards=1&pack=1&frames=0&replay=playtest_start_${name}&vblanks=${start.vblanks}&digest=1&digest-every=60&capture-mark=runMainMenu&capture-vblank=1000000&states=1`;
    await page.goto(url);
    await until(page, save);
    // The page keeps playing past the save: what is loaded must not depend on it.
    expect(await page.evaluate(() => Module.states.store('manual'))).toBe(true);
    const saved = await page.evaluate(() => readState('manual'));
    expect(saved.until).toBeGreaterThanOrEqual(save);
    if (name === 'std') expect(saved.until - saved.copy.vblank).toBeGreaterThan(2000);
    // Loading inside the running game: once from the main loop or a battle, dropping whatever it was doing.
    await until(page, saved.until + 200);
    await page.evaluate(() => Module.states.restore('manual'));
    await until(page, saved.until + 100);
    await page.goto(url + '&continue=manual');
    await expect.poll(() => page.evaluate(() => window.Module?.continued), {timeout: 60000}).toBe(saved.copy.vblank);
    await finish(page);
    expect(await digest(page)).toBe(start.digest);
    expect(failures).toEqual([]);
  });
}

// As a player does it: no recording to follow after the load, only the inputs in the state. The native replay of the
// whole recording is the uninterrupted game.
// The digest of the native build playing a recording made here.
function nativeDigest(bytes, inputs, end) {
  const work = fs.mkdtempSync(path.join(process.env.DW1_WEB_BUILD, 'state-native-'));
  fs.writeFileSync(path.join(work, '1.mcd'), bytes);
  fs.writeFileSync(path.join(work, 'inputs.txt'), inputs);
  const root = path.resolve(__dirname, '../../..');
  const native = spawnSync(path.join(root, 'build/port/native-headless-release/dw1'), ['--headless', '--pack', path.join(process.env.DW1_WEB_BUILD, 'us.pack'),
    '--card1', '1.mcd', '--card2', '2.mcd', '--inputs', 'inputs.txt', '--inputs-from', 'frame0', '--vblanks', String(end),
    '--digest', 'digest.txt', '--digest-every', '60'], {cwd: work, encoding: 'utf8', timeout: 900000});
  expect(native.status, native.stderr).toBe(0);
  const lines = fs.readFileSync(path.join(work, 'digest.txt'), 'utf8').trim().split('\n');
  fs.rmSync(work, {recursive: true});
  return lines.at(-1).split(' ').at(-1);
}

test('a battle saved from a live game, loaded twice, matches native', async ({page}) => {
  test.setTimeout(1800000);
  const failures = errors(page), end = 9000; // far enough for a slow browser to reach the clicks below
  await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
  await shell(page);
  const bytes = fs.readFileSync(path.join(directory, 'std.mcd'));
  await card(page, 0, bytes);
  await page.goto('/?cards=1&pack=1&frames=0&replay=playtest_start_std&vblanks=10000&record-inputs=1&digest=1&digest-every=60&capture-mark=runMainMenu&capture-vblank=1000000&states=1');
  await until(page, 5000);
  expect(await page.evaluate(() => Module.states.store('manual'))).toBe(true);
  const saved = await page.evaluate(() => readState('manual'));
  await page.goto(`/?cards=1&pack=1&frames=0&vblanks=${end}&record-inputs=1&digest=1&digest-every=60&states=1&continue=manual`);
  await page.bringToFront();
  const caughtUp = () => expect.poll(() => page.evaluate(() => window.Module?.continued !== undefined && !Module.states.replaying()), {timeout: 300000}).toBe(true);
  await caughtUp();
  // The frames of the fast replay are not counted as missed ones.
  const frames = await page.evaluate(() => Module.frames);
  expect(frames.presented - frames.shown).toBeLessThan(60);
  // At x2 from here on: the speed belongs to the Shell, so saving and loading must give the same game.
  await speed(page, 2);
  // A game option turned on in the middle of a game is part of its recording, and so of the replay after the load.
  await option(page, '#short_fades', box => box.check());
  await expect.poll(() => page.evaluate(() => Module.recordedInputs)).toMatch(/^\d+ [0-9a-f]{4} 1$/m);
  // Saving in the same battle needs a copy of this game, not of the one the page was playing before the load.
  await replace(page, 'manual');
  const again = await page.evaluate(() => readState('manual'));
  expect(again.copy.vblank).toBe(saved.copy.vblank);
  expect(again.until).toBeGreaterThanOrEqual(saved.until);
  // Paused, in the battle: loading resumes the game.
  await open(page);
  await slot(page, 'manual').getByText('Cargar').click();
  await expect(page.locator('#pause')).toHaveText('Pausa');
  await expect(page.locator('#state-status')).toHaveText(/Partida cargada|Recuperando/);
  await caughtUp();
  await finish(page);
  const result = await page.evaluate(() => Module.playtestSnapshot);
  expect(result.inputs.match(/ 1$/gm)).toHaveLength(1);
  expect(result.digest).toBe(nativeDigest(bytes, result.inputs, end));
  expect(result.vblank).toBe(end);
  expect(failures).toEqual([]);
});

test('a live game autosaves without hiccups and the Shell offers to continue it', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page), name = 'trn';
  await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
  await shell(page);
  await card(page, 0, fs.readFileSync(path.join(directory, name + '.mcd')));
  // Reach the game with a recording, save there, and go on from the Shell as a player would.
  await page.goto(`/?cards=1&pack=1&frames=0&replay=playtest_start_${name}&vblanks=9000&record-inputs=1&capture-mark=runMainMenu&capture-vblank=1000000&states=1`);
  await until(page, 2600);
  expect(await page.evaluate(() => Module.states.store('auto'))).toBe(true);
  await page.goto('/');
  await expect(page.locator('#continue')).toContainText('Continuar donde estaba (');
  await expect(page.locator('#slots')).toHaveAttribute('hidden', '');
  await expect(page.locator('#bar [data-open=slots]')).toBeHidden();
  await expect(page.locator('#last')).toContainText('Última partida');
  await expect(page.locator('#last-shot')).toBeVisible();
  await page.locator('#continue').click();
  await expect.poll(() => page.evaluate(() => window.Module?.continued ?? 0), {timeout: 60000}).toBeGreaterThan(2000);
  await expect.poll(() => page.evaluate(() => Module.states.replaying()), {timeout: 60000}).toBe(false);
  await expect.poll(() => page.evaluate(() => Module.audioContext.state)).toBe('running');
  await page.waitForTimeout(3000);
  const before = await page.evaluate(() => ({...Module.control(), ...Module.audioStats(), vblank: Module.states.vblank(), copies: Module.states.copies()}));
  // Four autosaves in 20 s, sooner than any interval the options offer.
  for (let i = 0; i < 4; i++) {
    expect(await page.evaluate(() => Module.states.store('auto'))).toBe(true);
    await page.waitForTimeout(5000);
  }
  const after = await page.evaluate(() => ({...Module.control(), ...Module.audioStats(), vblank: Module.states.vblank(), copies: Module.states.copies()}));
  expect(after.copies - before.copies).toBeGreaterThanOrEqual(3);
  expect(after.vblank - before.vblank).toBeGreaterThan(1000);
  expect(after.resynchronizations).toBe(before.resynchronizations);
  expect(after.underruns).toBe(before.underruns);
  // A load replays up to the saved VBlank in silence: that is not an underrun either.
  await page.evaluate(() => Module.states.restore('auto'));
  await expect.poll(() => page.evaluate(() => Module.states.replaying()), {timeout: 60000}).toBe(false);
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => Module.audioStats().underruns)).toBe(before.underruns);
  // The same at x2, where the ring has less margin.
  await speed(page, 2);
  await page.waitForTimeout(1000);
  const fast = await page.evaluate(() => Module.audioStats().underruns);
  for (let i = 0; i < 2; i++) {
    expect(await page.evaluate(() => Module.states.store('auto'))).toBe(true);
    await page.waitForTimeout(3000);
  }
  expect(await page.evaluate(() => Module.audioStats().underruns)).toBe(fast);
  await speed(page, 1);
  // Leaving the page keeps the inputs up to the last moment, on top of the last copy.
  await page.keyboard.press('KeyK', {delay: 200});
  await expect.poll(() => page.evaluate(() => Module.recordedInputs)).toMatch(/ 4000\n\d+ 0000\n$/);
  const last = await vblank(page);
  await page.goto('/');
  const record = await page.evaluate(() => readState('auto'));
  expect(record.until).toBeGreaterThanOrEqual(last);
  // A copy may start between the key and the way out: then the key is in what came before the copy.
  const copy = await page.evaluate(() => readState('auto-copy'));
  expect(copy.id).toBe(record.copy.id);
  expect(copy.inputs + record.inputs).toMatch(/ 4000\n\d+ 0000\n$/);
  // A new game does not cost this one: its first autosave moves it to «partida anterior».
  await page.goto(`/?cards=1&pack=1&frames=0&replay=playtest_start_${name}&vblanks=6000&capture-mark=runMainMenu&capture-vblank=1000000&states=1`);
  await until(page, 2600);
  await page.evaluate(() => Module.states.store('auto'));
  await page.goto('/');
  await expect(page.locator('#continue-previous')).toBeVisible();
  expect(await page.evaluate(() => readState('previous'))).toEqual(record);
  // The Memory card is not part of any of this.
  expect(await card(page, 0)).toEqual(fs.readFileSync(path.join(directory, name + '.mcd')));
  // Another build never loads it.
  await page.evaluate(async () => { const state = await readState('auto'); await dwStore('states', 'readwrite', s => s.put({...state, build: '0'.repeat(64)}, 'auto')); });
  await page.reload();
  await expect(page.locator('#state-warning')).toContainText('otra versión');
  await expect(page.locator('#continue')).toBeHidden();
  expect(failures).toEqual([]);
});
// The owner's crash of 2026-12-30: the copy says the WebGL2 Renderer is on, and a page that has just opened has no context.
for (const now of [2, 1]) test(`«Continuar» a game saved at 2x goes on at ${now}x`, async ({page}, info) => {
  test.setTimeout(400000);
  const failures = errors(page), name = 'trn';
  await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
  await shell(page);
  await card(page, 0, fs.readFileSync(path.join(directory, name + '.mcd')));
  await page.goto(`/?cards=1&pack=1&frames=0&replay=playtest_start_${name}&vblanks=9000&record-inputs=1&capture-mark=runMainMenu&capture-vblank=1000000&states=1`);
  await until(page, 2400);
  await page.evaluate(() => Module._web_renderer_set(2, 0, 0));
  const copies = await page.evaluate(() => Module.states.copies());
  await expect.poll(() => page.evaluate(() => Module.states.copies()), {timeout: 120000}).toBeGreaterThan(copies + 1);
  expect(await page.evaluate(() => Module.states.store('auto'))).toBe(true);
  await page.goto('/');
  await option(page, '#resolution', select => select.selectOption(String(now)));
  await page.locator('#continue').click();
  await expect.poll(() => page.evaluate(() => window.Module?.continued ?? 0), {timeout: 60000}).toBeGreaterThan(2000);
  await expect.poll(() => page.evaluate(() => Module.states.replaying()), {timeout: 120000}).toBe(false);
  const shown = await page.evaluate(() => Module.frames.shown);
  await expect.poll(() => page.evaluate(() => Module.frames.shown), {timeout: 60000}).toBeGreaterThan(shown + 10);
  expect(await page.evaluate(() => new Uint32Array(HEAPU8.buffer, Module._web_frame_address(), 5)[1])).toBe(320 * now);
  expect(failures).toEqual([]);
});

// Story 10.2 (FR-22): the player's slots.
test('the quick save takes one click or F2, apart from the slots, and F4 brings it back', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page), status = page.locator('#state-status');
  await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
  await shell(page);
  await card(page, 0, fs.readFileSync(path.join(directory, 'trn.mcd')));
  await page.goto('/?cards=1&pack=1&frames=0&replay=playtest_start_trn&vblanks=100000&record-inputs=1&states=1&capture-mark=runMainMenu&capture-vblank=1000000');
  await expect(page.locator('#quick-save')).toBeVisible();
  await expect(page.locator('#quick-save')).toBeDisabled(); // the title
  await until(page, 2500);
  await expect(page.locator('#quick-load')).toBeDisabled();
  await page.locator('#quick-save').click();
  await expect(status).toHaveText('Guardado rápido hecho.');
  const first = await page.evaluate(() => readState('quick'));
  expect(await page.evaluate(() => readState('manual'))).toBeFalsy();
  await expect(page.locator('#quick-load')).toBeEnabled();
  await page.waitForTimeout(1500);
  await page.keyboard.press('F2');
  await expect.poll(async () => (await page.evaluate(() => readState('quick'))).saved).toBeGreaterThan(first.saved);
  const second = await page.evaluate(() => readState('quick'));
  await page.keyboard.press('F4');
  await expect.poll(() => page.evaluate(() => Module.continued)).toBe(second.copy.vblank);
  await expect(status).toHaveText('Guardado rápido cargado.');
  await open(page);
  await expect(slot(page, 'quick').locator('input')).toHaveAttribute('placeholder', 'Guardado rápido');
  await expect(slot(page, 'quick').locator('img')).toBeVisible();
  expect(failures).toEqual([]);
});
test('slots keep the old manual state, ask before replacing or deleting, and survive a full browser', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page), name = 'trn', url = `/?cards=1&pack=1&frames=0&replay=playtest_start_${name}&vblanks=100000&record-inputs=1&states=1`;
  await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
  await shell(page);
  await card(page, 0, fs.readFileSync(path.join(directory, name + '.mcd')));
  await page.goto(url + '&capture-mark=runMainMenu&capture-vblank=1000000');
  await until(page, 2500);
  // What the version before the slots left: no picture, name or play time.
  expect(await page.evaluate(() => Module.states.store('manual'))).toBe(true);
  await page.evaluate(async () => {
    const {shot, played, name, ...old} = await readState('manual');
    await dwStore('states', 'readwrite', states => states.put(old, 'manual'));
  });
  await page.goto('/');
  await open(page);
  await expect(page.locator('#slots')).toBeVisible();
  await expect(slot(page, 'manual').locator('p')).toHaveText(/^\d+\/\d+\/\d+/);
  await expect(slot(page, 'manual').getByText('Guardar')).toHaveCount(0); // nothing to save yet
  await expect(slot(page, 'slot-2').getByRole('button', {name: 'Cargar'})).toBeDisabled();
  const saved = await page.evaluate(() => readState('manual'));
  // The Shell's list goes away at once: its buttons would start a second game over this one.
  expect(await slot(page, 'manual').getByText('Cargar').evaluate(button => { button.click(); return document.querySelector('#slot-list').children.length; })).toBe(0);
  await expect.poll(() => page.evaluate(() => window.Module?.continued), {timeout: 60000}).toBe(saved.copy.vblank);
  await expect.poll(() => page.evaluate(() => Module.states.replaying()), {timeout: 60000}).toBe(false);
  // An empty slot takes the game at once.
  await open(page);
  await slot(page, 'slot-2').getByText('Guardar').click();
  await expect(page.locator('#state-status')).toHaveText('Partida guardada.');
  await expect(slot(page, 'slot-2').locator('img')).toBeVisible();
  await expect(slot(page, 'slot-2').locator('p')).toHaveText(/ · \d+ h \d+ min de juego$/);
  // The picture is the screen, not a blank one.
  expect(await slot(page, 'slot-2').locator('img').evaluate(async image => {
    await image.decode();
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    context.drawImage(image, 0, 0);
    return [canvas.width, canvas.height, new Set(new Uint32Array(context.getImageData(0, 0, canvas.width, canvas.height).data.buffer)).size > 100];
  })).toEqual([160, 120, true]);
  await slot(page, 'slot-2').locator('input').pressSequentially('kkk'); // Cross in the game
  expect(await page.evaluate(() => Module.input().mask)).toBe(0);
  await slot(page, 'slot-2').locator('input').fill('Antes del jefe');
  await slot(page, 'slot-2').locator('input').press('Enter');
  await expect.poll(() => page.evaluate(async () => (await readState('slot-2')).name)).toBe('Antes del jefe');
  // One click, a double one or a held Enter changes nothing.
  const first = await page.evaluate(() => readState('slot-2'));
  await slot(page, 'slot-2').getByText('Borrar').focus();
  await page.keyboard.down('Enter');
  await page.waitForTimeout(600);
  await page.keyboard.down('Enter'); await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect(await page.evaluate(() => readState('slot-2'))).toEqual(first);
  await expect(slot(page, 'slot-2').getByText('¿Borrar?')).toHaveCount(0, {timeout: 8000});
  await slot(page, 'slot-2').locator('button').first().dblclick();
  await expect(slot(page, 'slot-2').locator('button').first()).toHaveText('¿Reemplazar?');
  await slot(page, 'slot-2').getByText('Borrar').dblclick();
  await expect(slot(page, 'slot-2').getByText('¿Borrar?')).toBeVisible();
  await expect(slot(page, 'slot-2').locator('button').first()).toHaveText('Guardar');
  expect(await page.evaluate(() => readState('slot-2'))).toEqual(first);
  await expect(slot(page, 'slot-2').getByText('¿Borrar?')).toHaveCount(0, {timeout: 8000});
  await replace(page, 'slot-2');
  const second = await page.evaluate(() => readState('slot-2'));
  expect([second.name, second.saved > first.saved, second.copy.id !== first.copy.id]).toEqual(['Antes del jefe', true, true]);
  // No room: the browser aborts the transaction with this error. (A quota set through CDP does not reach an open database.)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      const request = put.call(this, value, key), transaction = this.transaction;
      if (String(key).endsWith('-copy')) {
        Object.defineProperty(transaction, 'error', {value: new DOMException('full', 'QuotaExceededError')});
        queueMicrotask(() => transaction.abort());
      }
      return request;
    };
  });
  await open(page);
  await slot(page, 'slot-3').getByText('Guardar').click();
  await expect(page.locator('#state-status')).toContainText('No hay espacio en el navegador');
  await expect(slot(page, 'slot-3').locator('p')).toHaveText('Vacía');
  await slot(page, 'slot-2').getByText('Guardar').click();
  await page.waitForTimeout(500);
  await slot(page, 'slot-2').getByText('¿Reemplazar?').click();
  await expect(page.locator('#state-status')).toContainText('No hay espacio en el navegador');
  expect(await page.evaluate(() => readState('slot-2'))).toEqual(second);
  expect(await page.evaluate(async () => (await readState('slot-2-copy')).id)).toBe(second.copy.id);
  // Two loads at once: only the first one happens. This call does not resume the game as «Cargar» does.
  await dismiss(page);
  expect(await page.evaluate(() => Promise.allSettled([Module.states.restore('slot-2'), Module.states.restore('manual')]).then(all => all.map(one => one.status)))).toEqual(['fulfilled', 'rejected']);
  await expect.poll(() => page.evaluate(() => Module.states.replaying()), {timeout: 60000}).toBe(false);
  // Loading it still works, and so does deleting.
  await open(page);
  await slot(page, 'slot-2').getByText('Cargar').click();
  await expect(page.locator('#state-status')).toHaveText(/Partida cargada|Recuperando/);
  await expect(page.locator('#slots')).toBeHidden(); // loading closes the menus
  await open(page);
  await slot(page, 'manual').getByText('Borrar').click();
  await page.waitForTimeout(500);
  await slot(page, 'manual').getByText('¿Borrar?').click();
  await expect(slot(page, 'manual').locator('p')).toHaveText('Vacía');
  expect(await page.evaluate(async () => [await readState('manual'), await readState('manual-copy')])).toEqual([undefined, undefined]);
  // Another build's slot stays, says why and cannot be loaded.
  await page.goto('/');
  await page.evaluate(async () => { const state = await readState('slot-2'); await dwStore('states', 'readwrite', s => s.put({...state, build: '0'.repeat(64)}, 'slot-2')); });
  await page.reload();
  await open(page);
  await expect(slot(page, 'slot-2').locator('p')).toContainText('Memory card');
  await expect(slot(page, 'slot-2').getByRole('button', {name: 'Cargar'})).toBeDisabled();
  await expect(slot(page, 'slot-2').locator('input')).toHaveValue('Antes del jefe');
  expect(failures).toEqual([]);
});

// Every setting the player may have on, on a page that has just opened: in the map and in a tournament battle.
for (const [name, save] of [['trn', 2600], ['std', 5000]]) test(`${name}: a slot saved at 2x speed with every video option continues on a new page`, async ({page}) => {
  test.setTimeout(1800000);
  const failures = errors(page), start = starts.find(s => s.name === name);
  await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
  await shell(page);
  await card(page, 0, fs.readFileSync(path.join(directory, name + '.mcd')));
  const url = `/?cards=1&pack=1&frames=0&replay=playtest_start_${name}&vblanks=${start.vblanks}&digest=1&digest-every=60&capture-mark=runMainMenu&capture-vblank=1000000&states=1`;
  await page.goto(url);
  await until(page, save - 600); // the software WebGL of the tests is slow: only the part that matters runs with it
  await speed(page, 2);
  await option(page, '#resolution', select => select.selectOption('2'));
  await option(page, '#smooth', box => box.check());
  await option(page, '#wide', box => box.check());
  await until(page, save);
  await expect.poll(() => page.evaluate(() => Module.states.copies()), {timeout: 300000}).toBeGreaterThan(0);
  await open(page);
  await slot(page, 'slot-4').getByText('Guardar').click();
  await expect(page.locator('#state-status')).toHaveText('Partida guardada.');
  await dismiss(page);
  const saved = await page.evaluate(() => readState('slot-4'));
  if (name === 'std') expect(saved.until - saved.copy.vblank).toBeGreaterThan(2000);
  await page.goto(url + '&continue=slot-4');
  await expect.poll(() => page.evaluate(() => window.Module?.continued), {timeout: 60000}).toBe(saved.copy.vblank);
  await expect(page.locator('#resolution')).toHaveValue('2');
  await expect.poll(() => page.evaluate(() => Module.states.replaying()), {timeout: 600000}).toBe(false);
  await page.evaluate(() => Module._web_renderer_set(1, 0, 0)); // the digest does not depend on it
  await finish(page);
  expect(await digest(page)).toBe(start.digest);
  if (name === 'std') { expect(failures).toEqual([]); return; } // the same replay again would only take longer
  // From the Shell, as the player does it, the game goes on.
  await page.goto('/');
  await open(page);
  await slot(page, 'slot-4').getByText('Cargar').click();
  await expect.poll(() => page.evaluate(() => window.Module?.continued), {timeout: 60000}).toBe(saved.copy.vblank);
  await expect.poll(() => page.evaluate(() => Module.states.replaying()), {timeout: 300000}).toBe(false);
  const shown = await page.evaluate(() => Module.frames.shown);
  await expect.poll(() => page.evaluate(() => Module.frames.shown), {timeout: 60000}).toBeGreaterThan(shown + 10);
  expect(await page.evaluate(() => new Uint32Array(HEAPU8.buffer, Module._web_frame_address(), 5)[4])).toBe(2);
  expect(failures).toEqual([]);
});

// Story 10.3 (NFR-12): the option was on when the copy was taken and is off in the Shell that loads it, so the
// recovered part has short fades and the rest long ones. Native plays the recording the same way.
test('a state brings back the game options it was played with', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page), end = 3900, bytes = fs.readFileSync(path.join(directory, 'kar_short.mcd'));
  await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
  await shell(page);
  await card(page, 0, bytes);
  await page.goto('/?cards=1&pack=1&frames=0&replay=playtest_start_kar_short&vblanks=10000&record-inputs=1&capture-mark=runMainMenu&capture-vblank=1000000&states=1');
  await until(page, 2500);
  expect(await page.evaluate(() => Module.states.store('auto'))).toBe(true);
  await until(page, 3000); // the zone changes from 2958
  await page.evaluate(() => Module.states.leave());
  await page.goto('/');
  await expect(page.locator('#short_fades')).not.toBeChecked();
  const saved = await page.evaluate(() => readState('auto'));
  expect(saved.copy.vblank).toBeGreaterThan(2352);
  expect(saved.copy.vblank).toBeLessThan(2958);
  expect(saved.until).toBeGreaterThanOrEqual(3000);
  expect(saved.inputs).not.toMatch(/ 1$/m); // only the copy knows
  await page.goto(`/?cards=1&pack=1&frames=0&vblanks=${end}&record-inputs=1&digest=1&digest-every=60&states=1&continue=auto`);
  await finish(page);
  const result = await page.evaluate(() => Module.playtestSnapshot);
  expect(result.inputs.match(/^\d+ [0-9a-f]{4} [0-9a-f]+$/gm).map(line => line.split(' ')[2])).toEqual(['1', '0']);
  expect(result.digest).toBe(nativeDigest(bytes, result.inputs, end));
  expect(result.digest).not.toBe(nativeDigest(bytes, result.inputs.replace(/ [01]$/gm, ''), end));
  expect(failures).toEqual([]);
});

// Story 10.4 (FR-24). In the world the game goes back to a copy; in a battle it replays up to 10 s before.
for (const [name, save, wait] of [['trn', 2600, false], ['std', 5000, true]]) test(`${name}: rewinds 10 s or more, with every video option, and matches native`, async ({page}, info) => {
  test.setTimeout(1800000);
  const failures = errors(page), bytes = fs.readFileSync(path.join(directory, name + '.mcd')), end = save + 9000; // a slow browser plays on while the options are set
  await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
  await shell(page);
  await card(page, 0, bytes);
  await page.goto(`/?cards=1&pack=1&frames=0&replay=playtest_start_${name}&vblanks=20000&record-inputs=1&capture-mark=runMainMenu&capture-vblank=1000000&states=1`);
  await until(page, save);
  expect(await page.evaluate(() => Module.states.store('manual'))).toBe(true);
  await page.goto('/');
  await expect(page.locator('#rewind-enabled')).not.toBeChecked();
  await option(page, '#rewind-enabled', box => box.check());
  await page.goto(`/?cards=1&pack=1&frames=0&vblanks=${end}&record-inputs=1&digest=1&digest-every=60&states=1&continue=manual`);
  await expect.poll(() => page.evaluate(() => window.Module?.continued !== undefined && !Module.states.replaying()), {timeout: 300000}).toBe(true);
  await page.bringToFront();
  await speed(page, 2);
  await option(page, '#resolution', select => select.selectOption('2'));
  await option(page, '#smooth', box => box.check());
  await option(page, '#wide', box => box.check());
  // Left is held across the point the game goes back to; Square is only pressed in what is undone.
  const from = await vblank(page);
  await page.keyboard.down('ArrowLeft');
  await until(page, from + (wait ? 900 : 1200));
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.down('KeyJ'); // held until the game has seen it, however slow its frames are
  await expect.poll(() => page.evaluate(() => Module.recordedInputs), {timeout: 60000}).toMatch(/ 8000$/m);
  await page.keyboard.up('KeyJ');
  await page.keyboard.press('F7');
  await expect(page.locator('#state-status')).toContainText('Rebobinado', {timeout: 300000});
  await expect(page.locator('#state-status')).toContainText('Memory card');
  const rewound = await page.evaluate(() => Module.states.rewound);
  console.log(`${name} ${info.project.name}: ${JSON.stringify(rewound)}`);
  expect(rewound.from - rewound.until).toBeGreaterThanOrEqual(600);
  if (wait) { expect(rewound.from - rewound.until).toBe(600); await expect(page.locator('#state-status')).toContainText('de espera'); }
  else expect(rewound.until).toBe(rewound.copy);
  expect(rewound.until).toBeGreaterThan(from);
  expect(await page.evaluate(() => Module.recordedInputs)).toMatch(/ 0080\n/);
  expect(await page.evaluate(() => Module.recordedInputs)).not.toMatch(/ 8000$/m);
  await page.keyboard.press('KeyK', {delay: 200});
  // The rest only has to reach the end, and without a GPU these options take minutes.
  await until(page, rewound.until + 300);
  await option(page, '#resolution', select => select.selectOption('1'));
  await option(page, '#smooth', box => box.uncheck());
  await option(page, '#wide', box => box.uncheck());
  await finish(page);
  const result = await page.evaluate(() => Module.playtestSnapshot);
  expect(result.vblank).toBe(end);
  expect(result.digest).toBe(nativeDigest(bytes, result.inputs, end));
  expect(failures).toEqual([]);
});

test('rewinding costs nothing until used: off by default, on time and within its memory when on', async ({page}, info) => {
  test.setTimeout(900000);
  const failures = errors(page), name = 'trn';
  await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
  await shell(page);
  await card(page, 0, fs.readFileSync(path.join(directory, name + '.mcd')));
  await page.goto(`/?cards=1&pack=1&frames=0&replay=playtest_start_${name}&vblanks=9000&record-inputs=1&capture-mark=runMainMenu&capture-vblank=1000000&states=1`);
  await until(page, 2600);
  await expect(page.locator('#rewind')).toBeHidden();
  expect(await page.evaluate(() => Module.states.kept())).toEqual({copies: 0, bytes: 0});
  expect(await page.evaluate(() => Module.states.store('auto'))).toBe(true);
  await page.goto('/');
  await option(page, '#rewind-enabled', box => box.check());
  await page.locator('#continue').click();
  await expect.poll(() => page.evaluate(() => window.Module?.continued ?? 0), {timeout: 60000}).toBeGreaterThan(2000);
  await expect(page.locator('#rewind')).toBeVisible();
  await expect(page.locator('#rewind')).toBeDisabled();
  await page.waitForTimeout(5000);
  const before = await page.evaluate(() => ({...Module.control(), ...Module.audioStats()}));
  await page.waitForTimeout(75000); // long enough to fill the limit and reuse the first copies
  const after = await page.evaluate(() => ({...Module.control(), ...Module.audioStats()}));
  const kept = await page.evaluate(() => Module.states.kept());
  console.log(`${info.project.name}: ${JSON.stringify(kept)}, ${after.late - before.late} late of ${after.paced - before.paced}`);
  expect(kept.copies).toBe(Math.floor((64 << 20) / (kept.bytes / kept.copies)));
  expect(kept.bytes).toBeLessThanOrEqual(64 << 20);
  expect((after.late - before.late) / (after.paced - before.paced)).toBeLessThan(0.01);
  expect(after.underruns).toBe(before.underruns);
  // The autosave is taken again at once, and it is of the game that goes on.
  const old = await page.evaluate(() => readState('auto'));
  await page.locator('#rewind').click();
  await expect.poll(async () => (await page.evaluate(() => readState('auto'))).copy.id).not.toBe(old.copy.id);
  const auto = await page.evaluate(() => readState('auto')), first = await page.evaluate(() => Module.states.rewound);
  expect(auto.copy.vblank).toBe(first.copy);
  expect(auto.until).toBeGreaterThanOrEqual(auto.copy.vblank);
  await page.evaluate(() => { delete Module.states.rewound; });
  await expect(page.locator('#rewind')).toBeEnabled();
  // One after another, each at least 10 s earlier than the last.
  for (let i = 0; i < 3; i++) {
    const vblank = await page.evaluate(() => Module.states.vblank());
    await page.locator('#rewind').click();
    await expect.poll(() => page.evaluate(() => Module.states.rewound?.from ?? 0)).toBeGreaterThanOrEqual(vblank);
    const rewound = await page.evaluate(() => Module.states.rewound);
    expect(rewound.from - rewound.until).toBeGreaterThanOrEqual(600);
    await page.evaluate(() => { delete Module.states.rewound; });
    await expect(page.locator('#rewind')).toBeEnabled();
  }
  expect(failures).toEqual([]);
});
