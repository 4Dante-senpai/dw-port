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
// `payload` writes bytes at offsets of the whole save (screen 0x49A, pstats from 0x290 + 345).
function edit(bytes, fields, triggers = [], payload = {}) {
  const result = Buffer.from(bytes);
  for (const copy of [0x2200, 0x3100]) {
    const sum = () => result.subarray(copy, copy + 0x4E4).reduce((a, b) => a + b, 0);
    const before = sum();
    for (const [offset, value] of Object.entries(fields)) result.writeInt16LE(value, copy + 0x1E0 + Number(offset));
    for (const trigger of triggers) result[copy + 0x290 + 245 + (trigger >> 3)] |= 1 << trigger % 8; // as starts.py
    for (const [offset, value] of Object.entries(payload)) result[copy + Number(offset)] = value;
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
  await expect(page.locator('#city')).toBeHidden(); // the other page
  await page.locator('#tab-city').click();
  await expect(page.locator('#city-head')).toHaveText('Sin compañero por ahora'); // the title
  await expect(page.locator('#city-zones > *')).toHaveCount(0);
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
  await expect(page.locator('#city-head')).toContainText('Digimon en la ciudad');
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
const guide = page => page.evaluate(() => {
  const texts = (root, selector) => [...root.querySelectorAll(selector)].map(node => node.textContent);
  // A bar reads «Ataque 84 / 100»; any other row is its text.
  const row = node => node.classList.contains('meter') ? texts(node, 'span').join(' ') : node.textContent;
  return {head: [...document.querySelector('#guide-head').childNodes].map(node => node.classList?.contains('meter') ? row(node) : node.textContent),
    forms: [...document.querySelectorAll('#guide-forms > details')].map(form => ({next: form.classList.contains('next'), open: form.open,
      name: form.querySelector('.name').textContent, met: form.querySelector('.count')?.textContent,
      points: [...form.querySelectorAll('.points > li')].map(point => [point.querySelector('header')?.firstChild.textContent ?? point.textContent,
        point.classList.contains('ok'), ...[...point.children].slice(1).map(row)])})),
    special: texts(document, '#guide-special li')};
});
async function open(page, fields, triggers) {
  const start = await prepare(page, 'trn', edit(fs.readFileSync(path.join(directory, 'trn.mcd')), fields, triggers));
  await page.goto(url(start));
  await expect(page.locator('#quick-save')).toBeVisible(); // on a narrow phone it moves the guide's button when it appears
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
  expect(head.slice(0, 1)).toEqual(['Próxima evolución']);
  expect(head[2]).toMatch(/^Tiempo \d+ de 72 h$/);
  expect(forms).toHaveLength(6);
  for (const form of forms) {
    expect(form.met).toMatch(/^[0-3] de 3$/);
    expect(form.points.map(([title]) => title.split(':')[0])).toEqual(['Estadísticas', 'Peso', 'Errores de cuidado', 'Extra']);
  }
  const met = forms.map(form => form.next ? 9 : parseInt(form.met));
  expect(met).toEqual([...met].sort((a, b) => b - a)); // the closest first
  expect(forms.map(form => form.open)).toEqual([true, ...Array(5).fill(false)]);
  const greymon = forms.find(form => form.name === 'Greymon');
  expect(greymon.met).toBe('2 de 3');
  expect(greymon.points.slice(0, 3)).toEqual([
    ['Estadísticas', false, 'Ataque 84 / 100', 'Defensa 187 / 100', 'Velocidad 95 / 100', 'Inteligencia 301 / 100'],
    ['Peso', true, 'Pesa 30. Ideal: 25 a 35.'], ['Errores de cuidado', true, 'Tiene 1. Pide como máximo 1.']]);
  expect(greymon.points[3]).toEqual(['Extra: alcanza con una', false, 'Disciplina 50 / 90', expect.stringMatching(/^Técnicas \d+ \/ 35$/)]);
  expect(forms.find(form => form.name === 'Monochromon').points[0][2]).toBe('HP 1500 / 1000');
  expect(forms.flatMap(form => form.points).some(([, , text]) => /^Tiene 1\. Pide \d+ o más\.$/.test(text))).toBe(true);
  expect(special).toContain('NanimonAl retarlo con disciplina 0 y felicidad -100.');
  await page.locator('#guide-hide').check();
  await expect.poll(async () => (await guide(page)).forms.map(form => form.name).sort())
    .toEqual(['???', '???', '???', '???', 'Greymon', 'Monochromon']);
  expect((await guide(page)).special).toContain('???Al retarlo con disciplina 0 y felicidad -100.');
  await expect(page.locator('#guide-forms li').first()).toBeVisible();
  await page.locator('#guide-forms summary').first().click();
  await expect(page.locator('#guide-forms li').first()).toBeHidden();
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
  expect(forms[0]).toEqual(next[0]);
  expect(next[0].met).toBe('3 de 3');
  expect(head[1]).toBe(next[0].name);
  expect(forms.filter(form => form.met === '3 de 3').length).toBeGreaterThan(1);
  expect(head.at(-1)).toBe('Cumple con varias: el Juego prefiere las que no criaste y después las mejores estadísticas.');
  expect(failures).toEqual([]);
});

test('a Rookie that qualifies for nothing will be Numemon', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await open(page, {40: 0, 42: 0, 66: 99, 82: 99, [HOURS]: 80, ...STATS(1, 1, 1, 1, 10, 10)}); // past 72 h, before 96
  const {head, forms} = await guide(page);
  expect(head).toEqual(['Próxima evolución', 'Ninguna por ahora', 'Tiempo 80 de 72 h', 'Evoluciona en cuanto cumpla con una forma. Si no, a las 96 h será Numemon.']);
  expect(forms.filter(form => form.next)).toEqual([]);
  expect(failures).toEqual([]);
});

test('an In-Training partner needs its highest stat', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await open(page, {[TYPE]: 2, [HOURS]: 1, ...STATS(900, 10, 10, 10, 100, 100)});
  const {head, forms, special} = await guide(page);
  expect(head[2]).toBe('Tiempo 1 de 24 h');
  expect(special).toContain('KunemonAl despertar (50 %), si duerme en la Cama de Kunemon.');
  expect(forms.length).toBeGreaterThan(0);
  for (const form of forms) expect(form.points[0][2]).toMatch(/^La más alta tiene que ser [A-Z].+\. Hoy es Ataque\.$/);
  expect(failures).toEqual([]);
});

test('a Champion is asked for HP and MP in the units of the screen', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await open(page, {[TYPE]: 38, [HOURS]: 1, ...STATS(100, 100, 100, 100, 1500, 2400)}); // Drimogemon
  const {head, forms, special} = await guide(page);
  expect(head[2]).toBe('Tiempo 1 de 144 h');
  expect(forms.map(form => form.points[0].slice(0, 5))).toEqual([['Estadísticas', false, 'HP 1500 / 4000', 'MP 2400 / 3000', 'Ataque 100 / 500']]);
  expect(special).toContain('MonochromonAl despertar (30 %), con 500 de defensa o más y disciplina 100.');
  expect(failures).toEqual([]);
});

test('a Fresh partner has one form and needs nothing', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await open(page, {[TYPE]: 1, [HOURS]: 1});
  const fresh = await guide(page);
  expect(fresh.head).toEqual(['Próxima evolución', 'Koromon', 'Tiempo 1 de 6 h']);
  expect(fresh.forms).toEqual([{next: true, open: false, name: 'Koromon', points: [['Sin requisitos', true]]}]);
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
  expect(special).toContain('SukamonCon la barra de virus llena.');
  expect(failures).toEqual([]);
});

// Story 12.2: the Digimon of the city. Recruited is trigger 200 + id (decimal, unlike the raised 0x200 + id); the screen is where Continue starts.
const SCREEN = 0x49A, PROSPERITY = 0x290 + 345 + 1;
const city = page => page.evaluate(() => {
  const names = root => [...root.querySelectorAll(':scope > .mon > summary, :scope > .tip')].map(node => node.textContent);
  const here = document.querySelector('#city-here'), groups = here.hidden ? [] : [[here.querySelector('h3').textContent, ...names(here)]];
  const counts = {};
  for (const zone of document.querySelectorAll('#city-zones > details')) {
    const name = zone.querySelector('.name').textContent;
    counts[name] = zone.querySelector('.badge').textContent;
    if (!zone.querySelector('.chips')) groups.push([name, ...names(zone)]);
  }
  return {head: [...document.querySelectorAll('#city-head .meter')].map(meter => [...meter.children].map(node => node.textContent).join(' ')), groups, counts,
    joined: [...document.querySelectorAll('#city-zones .chips li')].map(item => item.textContent)};
});
async function openCity(page, name, bytes, hide = false) {
  const start = await prepare(page, name, bytes);
  await page.goto(url(start));
  await page.locator('#guide-toggle').click();
  if (hide) await page.locator('#guide-hide').check();
  await page.locator('#tab-city').click();
  await expect(page.locator('#evo')).toBeHidden(); // one page at a time
  await expect(page.locator('#city-head')).toContainText('en la ciudad', {timeout: 300000});
}
const recruits = ids => ids.map(id => 200 + id);
const save = (screen, ids, prosperity = 0) =>
  edit(fs.readFileSync(path.join(directory, 'trn.mcd')), {}, recruits(ids), {[SCREEN]: screen, [PROSPERITY]: prosperity});

test('in Beetle Land the missing ones there come first, each with what it takes, and the list follows the game', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await openCity(page, 'trn', save(105, [5, 47, 56], 6), true);
  const {head, groups, counts, joined} = await city(page);
  expect(counts).toMatchObject({'File City': '1', 'Ya están en la ciudad': '3'});
  expect(head).toEqual(['Digimon en la ciudad 3 de 50', 'Prosperidad 7']); // the game recounts it on load: 2 + 2 + 3
  expect(groups[0]).toEqual(['Estás en Beetle Land', 'Kabuterimon', 'Kuwagamon']); // hiding the unraised has no effect here
  expect(groups.slice(1).map(([zone]) => zone)).toEqual(expect.arrayContaining(['File City', 'Native Forest', 'Mt. Infinity', 'Varias zonas']));
  expect(groups.slice(1).flat()).not.toContain('Kabuterimon');
  expect(joined).toEqual(['✓ Greymon', '✓ Monochromon', expect.stringMatching(/^✓ \S+/)]);
  const row = page.locator('#city-here > details').first(), how = row.locator('details');
  await expect(row.locator('p').first()).toBeHidden();
  await row.locator('summary').first().click();
  await expect(row.locator('p').first()).toHaveText('NecesitaGreymon reclutado (Arena); Seadramon te lleva');
  await expect(how.locator('p')).toBeHidden(); // the solution takes one more step
  await how.locator('summary').click();
  await expect(how.locator('p')).toHaveText('Gimnasio de la derecha: hablá con el de abajo a la izquierda e invitalo a entrenar en la Arena.');
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true); // the keys stay with the game
  const all = await page.locator('#city-zones').textContent();
  expect(all).toContain('Ganale el combate. (sin confirmar)');
  expect(all).toContain('NecesitaNada especial');
  // Another screen and one more recruit, as the next poll would find them: only the copy the Shell reads changes.
  await page.evaluate(() => {
    const read = Module._web_city;
    window.patch = {area: 44, low: 0};
    Module._web_city = () => {
      const address = read(), words = new Int32Array(HEAPU8.buffer, address, 5);
      words[2] = patch.area;
      words[3] |= patch.low;
      if (patch.area < 0) HEAPU8[address + 20] = 0;
      return address;
    };
  });
  await expect.poll(async () => (await city(page)).groups[0][0], {timeout: 1000}).toBe('Estás en File City'); // a shop
  const moved = page.locator('#city-zones .mon').filter({has: page.getByText('Kabuterimon', {exact: true})});
  await expect(moved).toHaveJSProperty('open', true); // the rebuilt list keeps what the player opened
  await expect(moved.locator('details')).toHaveJSProperty('open', true);
  await page.evaluate(() => { patch.area = 3; }); // the entrance of Drill Tunnel is in two zones
  await expect.poll(async () => (await city(page)).groups[0][0], {timeout: 1000}).toBe('Estás en Native Forest y Drill Tunnel');
  const [both, ...rest] = (await city(page)).groups;
  expect(both).toHaveLength(11); // seven of the forest and three of the tunnel
  expect(both).toEqual(expect.arrayContaining(['Agumon', 'Meramon']));
  expect(rest.map(([zone]) => zone).filter(zone => ['Native Forest', 'Drill Tunnel'].includes(zone))).toEqual([]);
  expect(rest.flat().filter(name => both.includes(name))).toEqual([]);
  await page.evaluate(() => { patch.area = 50; }); // one of the five places of Nanimon
  await expect.poll(async () => (await city(page)).groups[0], {timeout: 1000}).toEqual(['Estás en Toy Town', expect.any(String), 'Nanimon']);
  expect((await city(page)).groups.slice(1).flat()).not.toContain('Nanimon');
  expect((await city(page)).groups.map(([zone]) => zone)).not.toContain('Varias zonas');
  await page.evaluate(() => { patch.area = 58; patch.low = 1 << 19; });
  await expect.poll(async () => (await city(page)).groups[0], {timeout: 1000}).toEqual(['Estás en Beetle Land', 'Kuwagamon']);
  await page.evaluate(() => { patch.area = -1; }); // no screen name: no line for the zone
  await expect.poll(async () => (await city(page)).groups[0][0], {timeout: 1000}).not.toMatch(/^Estás/);
  expect((await store(page))).toMatchObject({guide: true});
  await page.reload();
  await expect(page.locator('#city')).toBeVisible(); // the page the player was on
  await expect(page.locator('#evo')).toBeHidden();
  expect(failures).toEqual([]);
});

for (const [title, screen, ids, first] of [
  ['a zone with everyone says so', 105, [19, 51], ['Estás en Beetle Land', 'No falta nadie acá']],
  ['a new game in the gym counts as File City', 112, [], ['Estás en File City', 'Greymon', expect.any(String)]],
  ['a screen outside the zones is named', 142, [], [expect.stringMatching(/^Estás en .*Beach Cave$/), 'Acá no hay nadie para llevar']],
]) test(title, async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await openCity(page, 'trn', save(screen, ids));
  const {groups} = await city(page);
  expect(groups[0]).toEqual(first);
  expect(failures).toEqual([]);
});

test('with the fifty in the city nothing is missing', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  // Every id from 3 to 58: the ones below Champion (15, 16, 29, 30, 43, 44) do not count.
  await openCity(page, 'trn', save(8, Array.from({length: 56}, (_, i) => i + 3)));
  const {head, groups, joined} = await city(page);
  expect(head[0]).toBe('Digimon en la ciudad 50 de 50');
  expect(new Set(joined).size).toBe(50);
  expect(joined.every(name => /^✓ \S/.test(name))).toBe(true);
  expect(groups).toEqual([[expect.stringMatching(/^Estás en /), 'No falta nadie acá']]);
  expect(failures).toEqual([]);
});

test('Mt. Infinity, on the way to the ending', async ({page}) => {
  test.setTimeout(900000);
  const failures = errors(page);
  await openCity(page, 'eab_endi');
  const {groups} = await city(page);
  expect(groups[0]).toEqual(['Estás en Mt. Infinity', 'Devimon', 'MetalGreymon', 'Megadramon', 'Digitamamon']);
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
