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
// PartnerPara in the save (offsets of include/dw/params.h from `condition`) and script triggers, in both copies of the card.
function edit(bytes, fields, triggers = []) {
  const result = Buffer.from(bytes);
  for (const copy of [0x2200, 0x3100]) {
    const sum = () => result.subarray(copy, copy + 0x4E4).reduce((a, b) => a + b, 0);
    const before = sum();
    for (const [offset, value] of Object.entries(fields)) result.writeInt16LE(value, copy + 0x1E0 + Number(offset));
    for (const trigger of triggers) result[copy + 0x290 + 245 + (trigger >> 3)] |= 1 << trigger % 8; // as starts.py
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
  await page.keyboard.press('F10');
  await expect(page.locator('#guide-head')).toHaveText('Sin compañero por ahora');
  await expect(page.locator('#partner-name')).toHaveText('Sin compañero por ahora'); // the title
  expect((await panel(page)).slice(1)).toEqual(Array(16).fill('—'));
  await until(page, 2000);
  await expect(page.locator('#partner-name')).toContainText('Agumon');
  const before = await panel(page);
  await expect(page.locator('#guide-forms details')).toHaveCount(6);
  const forms = await page.locator('#guide-forms').textContent();
  // The home screen shows who was in the last game.
  expect(await page.evaluate(async () => [await Module.states.store('auto'), (await readState('auto')).partner])).toEqual([true, expect.stringContaining('Agumon')]);
  await page.locator('#partner-toggle').click();
  await expect(page.locator('#partner')).toBeHidden();
  await page.locator('#partner-toggle').click();
  await finish(page);
  expect(await page.evaluate(() => Module.playtestSnapshot.digest)).toBe(start.digest);
  // Training tires it.
  await expect.poll(async () => (await panel(page))[3]).not.toBe(before[3]);
  await expect.poll(() => page.locator('#guide-forms').textContent()).not.toBe(forms);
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

// Story 12.1: the evolution guide. PartnerPara offsets as above; partner_type is 40 bytes before it, evoTimer at 86 and the
// stats from 144 (offense, defense, speed, brains) and 160 (HP, MP, current HP and MP).
const TYPE = -40, HOURS = 86;
const STATS = (offense, defense, speed, brains, hp, mp) =>
  ({144: offense, 146: defense, 148: speed, 150: brains, 160: hp, 162: mp, 164: hp, 166: mp});
const guide = page => page.evaluate(() => ({head: document.querySelector('#guide-head').textContent,
  forms: [...document.querySelectorAll('#guide-forms details')].map(form => ({next: form.classList.contains('next'),
    summary: form.querySelector('summary').textContent, lines: [...form.querySelectorAll('li')].map(line => line.textContent)})),
  special: [...document.querySelectorAll('#guide-special li')].map(line => line.textContent)}));
async function open(page, fields, triggers) {
  const start = await prepare(page, 'trn', edit(fs.readFileSync(path.join(directory, 'trn.mcd')), fields, triggers));
  await page.goto(url(start));
  await page.locator('#guide-toggle').click();
  await expect(page.locator('#guide-head')).not.toHaveText(/Sin compañero|^$/, {timeout: 300000});
  return start;
}
// Agumon with what Greymon asks for in weight and care mistakes only.
const AGUMON = {40: 50, 42: 0, 66: 30, 82: 1, ...STATS(84, 187, 95, 301, 1500, 2400)};

test('a Rookie sees its six forms, point by point, and can hide the ones it never raised', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await open(page, AGUMON, [0x200 + 5, 0x200 + 47]); // Greymon and Monochromon raised
  let {head, forms, special} = await guide(page);
  expect(head).toMatch(/^Evoluciona a las 72 h \(lleva \d+\)\. /);
  expect(forms).toHaveLength(6);
  for (const form of forms) {
    expect(form.summary).toMatch(/ · [0-3] de 3/);
    expect(form.lines.map(line => line.replace(/^.(Cumple|Falta): (Estadísticas|Peso|Errores|Extra).*/, '$2'))).toEqual(['Estadísticas', 'Peso', 'Errores', 'Extra']);
  }
  const greymon = forms.find(form => form.summary.startsWith('Greymon'));
  expect(greymon.summary).toMatch(/^Greymon · 2 de 3/);
  expect(greymon.lines.slice(0, 3)).toEqual([
    '✗Falta: Estadísticas: Ataque 84 de 100, Defensa 187 de 100, Velocidad 95 de 100, Inteligencia 301 de 100',
    '✓Cumple: Peso: 30 (25 a 35)', '✓Cumple: Errores de cuidado: 1 (como máximo 1)']);
  expect(greymon.lines[3]).toMatch(/^✗Falta: Extra, alcanza con una: Disciplina 50 de 90 · Técnicas \d+ de 35$/);
  expect(forms.find(form => form.summary.startsWith('Monochromon')).lines[0]).toContain('Estadísticas: HP 1500 de 1000,');
  expect(forms.flatMap(form => form.lines).some(line => /Errores de cuidado: 1 \(\d+ o más\)/.test(line))).toBe(true);
  expect(special).toEqual(expect.arrayContaining(['Al retarlo con disciplina 0 y felicidad -100: Nanimon.']));
  await page.locator('#guide-hide').check();
  await expect.poll(async () => (await guide(page)).forms.map(form => form.summary.split(' · ')[0]).sort())
    .toEqual(['???', '???', '???', '???', 'Greymon', 'Monochromon']);
  expect((await guide(page)).special).toContain('Al retarlo con disciplina 0 y felicidad -100: ???.');
  await page.locator('#guide-forms summary').first().click();
  await expect(page.locator('#guide-forms li').first()).toBeVisible();
  expect((await store(page))).toMatchObject({guide: true, guide_hide_unseen: true});
  await page.reload();
  await expect(page.locator('#guide')).toBeVisible();
  await expect(page.locator('#guide-hide')).toBeChecked();
  await page.keyboard.press('F10');
  await expect(page.locator('#guide')).toBeHidden();
  expect(failures).toEqual([]);
});

test('the next form is marked when one qualifies', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await open(page, {...AGUMON, ...STATS(200, 187, 120, 301, 1500, 2400)});
  const {head, forms} = await guide(page);
  const next = forms.filter(form => form.next);
  expect(next).toHaveLength(1);
  expect(next[0].summary).toMatch(/ · 3 de 3 · próxima$/);
  expect(head).toContain(`Ahora sería ${next[0].summary.split(' · ')[0]}.`);
  expect(forms.filter(form => form.summary.includes('3 de 3')).length).toBeGreaterThan(1);
  expect(head).toMatch(/ El Juego prefiere las formas que no criaste y después las mejores estadísticas\.$/);
  expect(failures).toEqual([]);
});

test('a Rookie that qualifies for nothing will be Numemon', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await open(page, {40: 0, 42: 0, 66: 99, 82: 99, [HOURS]: 80, ...STATS(1, 1, 1, 1, 10, 10)}); // past 72 h, before 96
  const {head, forms} = await guide(page);
  expect(head).toBe('Evoluciona en cuanto cumpla los requisitos (lleva 80 h). Por ahora ninguna; a las 96 h será Numemon.');
  expect(forms.filter(form => form.next)).toEqual([]);
  expect(failures).toEqual([]);
});

test('an In-Training partner needs its highest stat', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await open(page, {[TYPE]: 2, [HOURS]: 1, ...STATS(900, 10, 10, 10, 100, 100)});
  const {head, forms, special} = await guide(page);
  expect(head).toMatch(/^Evoluciona a las 24 h \(lleva 1\)\. /);
  expect(special).toContain('Al despertar (50 %), si duerme en la Cama de Kunemon: Kunemon.');
  expect(forms.length).toBeGreaterThan(0);
  for (const form of forms) expect(form.lines[0]).toMatch(/Estadísticas: la más alta debe ser .+ \(hoy: Ataque\)$/);
  expect(failures).toEqual([]);
});

test('a Champion is asked for HP and MP in the units of the screen', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await open(page, {[TYPE]: 38, [HOURS]: 1, ...STATS(100, 100, 100, 100, 1500, 2400)}); // Drimogemon
  const {head, forms, special} = await guide(page);
  expect(head).toMatch(/^Evoluciona a las 144 h \(lleva 1\)\. /);
  expect(forms.map(form => form.lines[0])).toEqual([expect.stringContaining('Estadísticas: HP 1500 de 4000, MP 2400 de 3000, Ataque 100 de 500')]);
  expect(special).toContain('Al despertar (30 %), con 500 de defensa o más y disciplina 100: Monochromon.');
  expect(failures).toEqual([]);
});

test('a Fresh partner has one form and needs nothing', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await open(page, {[TYPE]: 1, [HOURS]: 1});
  const fresh = await guide(page);
  expect(fresh.head).toMatch(/^Una sola forma, sin requisitos, a las 6 h/);
  expect(fresh.forms).toEqual([{next: true, summary: 'Koromon · próxima', lines: ['✓Cumple: Sin requisitos']}]);
  expect(failures).toEqual([]);
});

test('an Ultimate partner has no more forms', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page), start = await prepare(page, 'eab_endi');
  await page.goto(url(start));
  await page.locator('#guide-toggle').click();
  await expect(page.locator('#guide-head')).toHaveText('Sin compañero por ahora'); // the title
  await expect(page.locator('#guide-head')).toHaveText('No tiene más evoluciones.', {timeout: 300000});
  const {forms, special} = await guide(page);
  expect(forms).toEqual([]);
  expect(special).toContain('Con la barra de virus llena: Sukamon.');
  expect(failures).toEqual([]);
});

for (const [device, width, height, touch] of [['a computer', 1600, 900, false], ['a narrow window', 800, 900, false],
  ['a phone upright', 360, 740, true], ['a phone on its side', 844, 390, true]]) test.describe(() => {
  test.use({hasTouch: touch, viewport: {width, height}});
  test(`on ${device} the guide and the panel never cover the screen`, async ({page}) => {
    test.setTimeout(900000);
    const failures = errors(page);
    await open(page, AGUMON);
    const apart = () => page.evaluate(() => {
      const box = id => document.querySelector(id).getBoundingClientRect();
      const clear = (a, b) => !a.width || !b.width || a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1;
      return [['#guide', '#screen'], ['#partner', '#screen'], ['#guide', '#partner']].filter(([a, b]) => !clear(box(a), box(b)));
    });
    if (device === 'a computer') { // the guide alone, at a fixed size and in full screen
      await page.evaluate(() => document.querySelector('#scale [data-v="4"]').click());
      await expect.poll(apart).toEqual([]);
      await expect(page.locator('#guide')).toHaveClass('side');
      await page.locator('#fullscreen').click();
      await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game');
      await expect.poll(apart).toEqual([]);
      await page.evaluate(() => document.exitFullscreen());
    }
    // The HUD may be out of reach on a phone: the keys open the panels.
    await page.keyboard.press('F9');
    if (touch) await page.evaluate(() => dispatchEvent(new PointerEvent('pointerdown', {pointerType: 'touch', bubbles: true})));
    await expect(page.locator('#partner')).toBeVisible();
    await expect.poll(apart).toEqual([]);
    if (touch) for (const id of ['#guide', '#partner']) { // opening a panel below the screen brings it into view
      await page.locator(id + '-toggle').click();
      await expect(page.locator(id)).toBeHidden();
      await page.evaluate(() => { document.querySelector('#game').scrollTop = 0; });
      await page.locator(id + '-toggle').click();
      await expect(page.locator(id)).toBeInViewport({ratio: 0.5});
    }
    if (device === 'a computer') await expect(page.locator('#guide')).toHaveClass('side');
    expect(failures).toEqual([]);
  });
});
