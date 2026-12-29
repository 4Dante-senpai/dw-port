// Story 6.19: a live session uploads its recording, starting card and log, and replays natively with the same digest.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {seed, errors} = require('./storage.cjs');
const {card, pattern, shell} = require('./cards_helpers.cjs');
const {spawnSync} = require('child_process');
const fs = require('fs');
const path = require('path');
test('live session uploads and replays with the same digest in native', async ({page}, info) => {
  test.setTimeout(600000);
  const failures = errors(page);
  const sessions = process.env.DW1_SESSION_DIR;
  const starting = pattern(7);
  await seed(page, 'us.pack');
  await shell(page);
  await card(page, 0, starting);
  const second = pattern(9);
  await card(page, 1, second);
  await page.goto('/?pack=1&frames=0&vblanks=3600&record-inputs=1&digest-sparse=1&cards=1&upload=1&audio=1');
  await page.bringToFront();
  await page.locator('#play').click();
  await expect.poll(() => page.evaluate(() => window.Module?.playtestSnapshot?.vblank || 0), {timeout: 60000}).toBeGreaterThanOrEqual(60);
  const recorded = () => page.evaluate(() => Module.playtestSnapshot.inputs);
  await page.keyboard.down('Enter');
  await expect.poll(recorded, {timeout: 60000}).toMatch(/ 0008\n/);
  await page.keyboard.up('Enter');
  await page.keyboard.down('k');
  await expect.poll(recorded, {timeout: 60000}).toMatch(/ 4000\n/);
  await page.keyboard.up('k');
  // Start leaves the intro, and the title reads its files while the game waits for the disc.
  await expect.poll(async () => {
    await page.keyboard.press('Enter', {delay: 150});
    return page.evaluate(() => Module.finished === undefined ? Module.control().loading : -1);
  }, {timeout: 60000, intervals: [1000]}).toBeGreaterThan(100);
  await expect.poll(() => page.evaluate(() => Module.finished), {timeout: 120000}).toBe(0);
  await page.waitForFunction(() => Module.sessionUpload);
  const state = await page.evaluate(async () => {
    await Module.sessionUpload.flush();
    return {id: Module.sessionUpload.id, snapshot: Module.playtestSnapshot, warning: document.querySelector('#upload-warning').textContent};
  });
  expect(state.warning).toBe('');
  const directory = path.join(sessions, state.id);
  const meta = JSON.parse(fs.readFileSync(path.join(directory, 'meta.json'), 'utf8'));
  console.log(JSON.stringify(meta.performance));
  expect(meta).toMatchObject({finished: 0, vblank: state.snapshot.vblank, digest: state.snapshot.digest});
  expect(meta.performance.frames).toBeGreaterThan(100);
  expect(meta.performance.loading).toBeGreaterThan(100);
  expect(meta.performance.written).toBeGreaterThan(1000000);
  expect(meta.performance.underruns).toBe(0);
  expect(meta.performance.late).toBeLessThanOrEqual(meta.performance.frames);
  expect(meta.performance.video).toEqual({resolution: 1, smooth: false, wide: false});
  expect(meta.slots).toEqual([{writable: true, data: true}, {writable: true, data: true}]);
  expect(meta.commit.length).toBeGreaterThan(0);
  expect(fs.readFileSync(path.join(directory, 'inputs.txt'), 'utf8')).toBe(state.snapshot.inputs);
  expect(fs.readFileSync(path.join(directory, 'card0.mcd')).equals(starting)).toBe(true);
  expect(fs.readFileSync(path.join(directory, 'card1.mcd')).equals(second)).toBe(true);
  expect(fs.readFileSync(path.join(directory, 'log.txt'), 'utf8').length).toBeGreaterThan(0);
  const root = path.resolve(__dirname, '../../..');
  const result = spawnSync('python3', ['-I', '-B', path.join(root, 'tools/port/playtest/session.py'), 'replay', directory,
    '--build', 'native-headless', '--pack', path.join(process.env.DW1_WEB_BUILD, 'us.pack')], {cwd: root, encoding: 'utf8', timeout: 3300000});
  expect(result.status, result.stderr + result.stdout).toBe(0);
  expect(JSON.parse(fs.readFileSync(path.join(directory, 'triage.json'), 'utf8'))).toMatchObject({native: 'ok', digest_match: true});
  expect(failures).toEqual([]);
});
