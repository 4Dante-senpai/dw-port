// Story 9.4 (FR-19): a state saved in the browser continues like the uninterrupted game. The recordings are Scene
// starts (tools/port/scenes/starts.py), whose digest is the native one.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {seed, errors, store} = require('./storage.cjs');
const {shell, card} = require('./cards_helpers.cjs');
const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');
const directory = path.join(process.env.DW1_WEB_BUILD, 'starts');
const starts = fs.existsSync(path.join(directory, 'index.json')) ? JSON.parse(fs.readFileSync(path.join(directory, 'index.json'))) : [];
const vblank = page => page.evaluate(() => window.Module?.states?.vblank() ?? 0);
const until = (page, n) => expect.poll(() => vblank(page), {timeout: 600000, intervals: [50]}).toBeGreaterThanOrEqual(n);
// The OPFS listing keeps Chromium's temporary profile from losing the Pack (docs/port/triage.md, row 19).
const finish = page => expect.poll(() => page.evaluate(async () => {
  for await (const _ of (await (await navigator.storage.getDirectory()).getDirectoryHandle('dw1')).keys());
  return window.Module?.finished;
}), {timeout: 900000, intervals: [2000]}).toBe(0);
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
test('a battle saved from a live game, loaded twice, matches native', async ({page}) => {
  test.setTimeout(1800000);
  const failures = errors(page), end = 6600;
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
  await page.locator('#speed').click();
  await expect(page.locator('#speed')).toHaveText('Velocidad ×2');
  // Saving in the same battle needs a copy of this game, not of the one the page was playing before the load.
  await page.locator('#save-state').click();
  await expect(page.locator('#state-status')).toHaveText('Estado guardado.');
  const again = await page.evaluate(() => readState('manual'));
  expect(again.copy.vblank).toBe(saved.copy.vblank);
  expect(again.until).toBeGreaterThanOrEqual(saved.until);
  // Paused, in the battle: loading resumes the game.
  await page.locator('#pause').click();
  await page.locator('#load-state').click();
  await expect(page.locator('#pause')).toHaveText('Pausa');
  await expect(page.locator('#state-status')).toHaveText(/Estado cargado|Recuperando/);
  await caughtUp();
  await finish(page);
  const result = await page.evaluate(() => Module.playtestSnapshot);
  const work = fs.mkdtempSync(path.join(process.env.DW1_WEB_BUILD, 'state-native-'));
  fs.writeFileSync(path.join(work, '1.mcd'), bytes);
  fs.writeFileSync(path.join(work, 'inputs.txt'), result.inputs);
  const root = path.resolve(__dirname, '../../..');
  const native = spawnSync(path.join(root, 'build/port/native-headless-release/dw1'), ['--headless', '--pack', path.join(process.env.DW1_WEB_BUILD, 'us.pack'),
    '--card1', '1.mcd', '--card2', '2.mcd', '--inputs', 'inputs.txt', '--inputs-from', 'frame0', '--vblanks', String(end),
    '--digest', 'digest.txt', '--digest-every', '60'], {cwd: work, encoding: 'utf8', timeout: 900000});
  expect(native.status, native.stderr).toBe(0);
  const lines = fs.readFileSync(path.join(work, 'digest.txt'), 'utf8').trim().split('\n');
  fs.rmSync(work, {recursive: true});
  expect(result.vblank).toBe(end);
  expect(result.digest).toBe(lines.at(-1).split(' ').at(-1));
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
  await expect(page.locator('#continue-saved')).toBeHidden();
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
  await page.locator('#speed').click();
  await page.waitForTimeout(1000);
  const fast = await page.evaluate(() => Module.audioStats().underruns);
  for (let i = 0; i < 2; i++) {
    expect(await page.evaluate(() => Module.states.store('auto'))).toBe(true);
    await page.waitForTimeout(3000);
  }
  expect(await page.evaluate(() => Module.audioStats().underruns)).toBe(fast);
  await page.locator('#speed').click();
  // Leaving the page keeps the inputs up to the last moment, on top of the last copy.
  await page.keyboard.press('KeyK', {delay: 200});
  await expect.poll(() => page.evaluate(() => Module.recordedInputs)).toMatch(/ 4000\n\d+ 0000\n$/);
  const last = await vblank(page);
  await page.goto('/');
  const record = await page.evaluate(() => readState('auto'));
  expect(record.until).toBeGreaterThanOrEqual(last);
  expect(record.inputs).toMatch(/ 4000\n\d+ 0000\n$/);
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
  await page.locator('#options').evaluate(details => { details.open = true; });
  await page.locator('#resolution').selectOption(String(now));
  await page.locator('#continue').click();
  await expect.poll(() => page.evaluate(() => window.Module?.continued ?? 0), {timeout: 60000}).toBeGreaterThan(2000);
  await expect.poll(() => page.evaluate(() => Module.states.replaying()), {timeout: 120000}).toBe(false);
  const shown = await page.evaluate(() => Module.frames.shown);
  await expect.poll(() => page.evaluate(() => Module.frames.shown), {timeout: 60000}).toBeGreaterThan(shown + 10);
  expect(await page.evaluate(() => new Uint32Array(HEAPU8.buffer, Module._web_frame_address(), 5)[1])).toBe(320 * now);
  expect(failures).toEqual([]);
});
