// Story 10.1 (FR-21): the partner panel shows the values of the game and only reads them.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {seed, errors, store} = require('./storage.cjs');
const {shell, card} = require('./cards_helpers.cjs');
const fs = require('fs');
const path = require('path');
test.describe.configure({mode: 'parallel'});
const directory = path.join(process.env.DW1_WEB_BUILD, 'starts');
const starts = fs.existsSync(path.join(directory, 'index.json')) ? JSON.parse(fs.readFileSync(path.join(directory, 'index.json'))) : [];
const panel = page => page.evaluate(() => [document.querySelector('#partner-name').textContent, ...[...document.querySelectorAll('#partner dd')].map(cell => cell.textContent)]);
const until = (page, n) => expect.poll(() => page.evaluate(() => window.Module?.states?.vblank() ?? 0), {timeout: 600000, intervals: [50]}).toBeGreaterThanOrEqual(n);
const finish = page => expect.poll(() => page.evaluate(async () => {
  for await (const _ of (await (await navigator.storage.getDirectory()).getDirectoryHandle('dw1')).keys());
  return window.Module?.finished;
}), {timeout: 900000, intervals: [2000]}).toBe(0);
const url = ({name, vblanks}) => `/?cards=1&pack=1&frames=0&replay=playtest_start_${name}&vblanks=${vblanks}&digest=1&digest-every=60&capture-mark=runMainMenu&capture-vblank=1000000&states=1`;
async function prepare(page, name, bytes = fs.readFileSync(path.join(directory, name + '.mcd'))) {
  const start = starts.find(s => s.name === name);
  await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
  await shell(page);
  for (const port of start.card2 ? [0, 1] : [0]) await card(page, port, bytes);
  return start;
}
// PartnerPara in the save (offsets of include/dw/params.h from `condition`), in both copies of the card.
function edit(bytes, fields) {
  const result = Buffer.from(bytes);
  for (const copy of [0x2200, 0x3100]) {
    const sum = () => result.subarray(copy, copy + 0x4E4).reduce((a, b) => a + b, 0);
    const before = sum();
    for (const [offset, value] of Object.entries(fields)) result.writeInt16LE(value, copy + 0x1E0 + Number(offset));
    result.writeInt32LE(result.readInt32LE(copy + 0x4FC) + sum() - before, copy + 0x4FC);
  }
  return result;
}

test('the panel follows the game, survives a reload and leaves the native digest', async ({page}) => {
  test.setTimeout(1800000);
  const failures = errors(page), start = await prepare(page, 'trn');
  await page.goto(url(start));
  await expect(page.locator('#partner-toggle')).toBeVisible();
  await expect(page.locator('#partner')).toBeHidden(); // closed by default
  await page.keyboard.press('F9');
  await expect(page.locator('#partner')).toBeVisible();
  await expect(page.locator('#partner-name')).toHaveText('Sin compañero por ahora'); // the title
  expect((await panel(page)).slice(1)).toEqual(Array(16).fill('—'));
  await until(page, 2000);
  await expect(page.locator('#partner-name')).toContainText('Agumon');
  const before = await panel(page);
  // The home screen shows who was in the last game.
  expect(await page.evaluate(async () => [await Module.states.store('auto'), (await readState('auto')).partner])).toEqual([true, expect.stringContaining('Agumon')]);
  await page.locator('#partner-toggle').click();
  await expect(page.locator('#partner')).toBeHidden();
  await page.locator('#partner-toggle').click();
  await finish(page);
  expect(await page.evaluate(() => Module.playtestSnapshot.digest)).toBe(start.digest);
  // Training tires it.
  await expect.poll(async () => (await panel(page))[3]).not.toBe(before[3]);
  expect((await store(page)).partner_panel).toBe(true);
  await page.goto(url(start));
  await expect(page.locator('#partner')).toBeVisible();
  expect(failures).toEqual([]);
});

test('the values are the ones in the save', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page), original = fs.readFileSync(path.join(directory, 'trn.mcd'));
  // condition (hungry), virusBar, tiredness, discipline, happiness, energyLevel, weight, age, careMistakes and battles; after
  // PartnerPara (132 bytes) and six counters come the Stats: offense, defense, speed, brains, HP and MP, and the current HP and MP.
  const start = await prepare(page, 'trn', edit(original, {0: 4, 30: 7, 34: 23, 40: 81, 42: -35, 60: 17, 66: 42, 74: 3, 82: 5, 84: 12,
    144: 210, 146: 187, 148: 95, 150: 301, 160: 1500, 162: 2400, 164: 750, 166: 600}));
  await page.goto(url(start));
  await page.locator('#partner-toggle').click();
  await expect(page.locator('#partner-name')).toContainText('Agumon', {timeout: 300000});
  const [name, hungry, energy, ...rest] = await panel(page);
  expect(name).toMatch(/^\S+ \(Agumon\)$|^Agumon$/);
  expect(hungry).toBe('Sí');
  expect(energy).toMatch(/^17 de \d+$/);
  expect(rest.slice(0, 6)).toEqual(['23 de 100', '42', '81 de 100', '-35', '5', '7 de 16']);
  expect(rest.slice(6, 11)).toEqual(['210', '187', '95', '301', '3 días']);
  expect(rest[12]).toBe('12');
  await expect(page.locator('#partner-bars')).toHaveText('HP750 / 1500MP600 / 2400');
  const attack = page.locator('#partner-stats dd').first();
  await expect(attack).toBeHidden(); // HP and MP are always there; the rest opens on request
  await page.locator('#partner summary').click();
  await expect(attack).toBeVisible();
  const [box, screen] = await Promise.all(['#partner', '#screen'].map(id => page.locator(id).boundingBox()));
  expect(box.x >= screen.x + screen.width || box.y >= screen.y + screen.height).toBe(true);
  expect(failures).toEqual([]);
});

test('the partner leaves the panel when the ending starts', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page), start = await prepare(page, 'eab_endi');
  await page.goto(url(start));
  await page.locator('#partner-toggle').click();
  await until(page, 10000);
  await expect(page.locator('#partner-name')).toContainText('Giromon');
  await finish(page); // in the movie that follows the ending
  await expect(page.locator('#partner-name')).toHaveText('Sin compañero por ahora');
  expect(await page.evaluate(() => Module.playtestSnapshot.digest)).toBe(start.digest);
  expect(failures).toEqual([]);
});

test('the VS mode has no partner', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page), start = await prepare(page, 'vs');
  await page.goto(url(start));
  await page.locator('#partner-toggle').click();
  await page.evaluate(() => {
    window.names = new Set();
    new MutationObserver(() => names.add(document.querySelector('#partner-name').textContent)).observe(document.querySelector('#partner-name'), {childList: true});
  });
  await finish(page);
  expect(await page.evaluate(() => [document.querySelector('#partner-name').textContent, ...names].filter(name => !name.startsWith('Sin compañero')))).toEqual([]);
  expect(await page.evaluate(() => Module.playtestSnapshot.digest)).toBe(start.digest);
  expect(failures).toEqual([]);
});
