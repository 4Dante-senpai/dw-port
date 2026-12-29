// Story 9.2 (FR-18): the same recorded game at x1 and x2 ends in the same state as native, in half the wall time.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {seed, store, errors} = require('./storage.cjs');
const fs = require('fs');
const VBLANKS = Number(process.env.DW1_SPEED_VBLANKS), RATE = 60.0087172527;
async function start(page, extra = '') {
  await page.goto('/?pack=1&frames=0&audio=1' + extra);
  await page.locator('#play').click();
  await expect.poll(() => page.evaluate(() => window.Module?.audioContext?.state)).toBe('running');
  await expect.poll(() => page.evaluate(() => window.Module?.control?.().vblanks ?? 0), {timeout: 60000}).toBeGreaterThan(0);
}
// Seconds and VBlanks between the first and the last animation frame inside [from, to].
const timed = (page, from, to) => page.evaluate(([from, to]) => new Promise(done => {
  let first;
  (function frame() {
    const now = {t: performance.now(), vblanks: Module.control().vblanks, ...Module.audioStats()};
    if (!first && now.vblanks >= from) first = now;
    if (now.vblanks >= to || Module.finished !== undefined)
      done({seconds: (now.t - first.t) / 1000, vblanks: now.vblanks - first.vblanks,
        underruns: now.underruns - first.underruns, overflows: now.overflows - first.overflows, level: now.level});
    else requestAnimationFrame(frame);
  })();
}), [from, to]);
test('a recorded game gives the same state at x1 and x2, in half the time', async ({page}, info) => {
  test.setTimeout(600000);
  const failures = errors(page), result = {};
  await seed(page, 'us.pack');
  for (const speed of [1, 2]) {
    if (speed === 2) {
      await page.goto('/');
      await page.locator('#options summary').click();
      await page.locator('#speed').click();
      await expect.poll(async () => (await store(page))?.speed).toBe(2);
    }
    await start(page, `&replay=playtest_start_speed&vblanks=${VBLANKS}&digest=1&digest-sparse=1`);
    await expect(page.locator('#speed')).toHaveText('Velocidad ×' + speed);
    // Past the boot, which reads the disc for many VBlanks without presenting.
    result[speed] = await timed(page, 600, VBLANKS - 60);
    await expect.poll(() => page.evaluate(() => Module.finished), {timeout: 60000}).toBe(0);
    result[speed].digest = await page.evaluate(() => Module.playtestSnapshot.digest);
  }
  console.log(JSON.stringify(result));
  fs.writeFileSync(`${process.env.DW1_WEB_BUILD}/speed-${info.project.name}.json`, JSON.stringify(result));
  for (const speed of [1, 2]) {
    expect(result[speed].digest, `×${speed}`).toBe(process.env.DW1_SPEED_DIGEST);
    const factor = result[speed].vblanks / RATE / result[speed].seconds;
    expect(Math.abs(factor / speed - 1), `×${speed} ran at ×${factor}`).toBeLessThan(0.02);
    expect(result[speed].underruns, `×${speed}`).toBe(0);
    expect(result[speed].overflows, `×${speed}`).toBe(0);
    expect(result[speed].level, `×${speed}`).toBeLessThan(8192);
  }
  expect(failures).toEqual([]);
});
test('holding the fast forward key speeds up and releasing it returns to the chosen speed', async ({page}) => {
  test.setTimeout(180000);
  const failures = errors(page);
  await seed(page, 'us.pack');
  await start(page);
  await expect.poll(() => page.evaluate(() => Module.control().vblanks), {timeout: 60000}).toBeGreaterThan(600);
  await page.locator('#screen').click();
  const rate = async () => {
    const from = await page.evaluate(() => Module.control().vblanks);
    const run = await timed(page, from, from + 240);
    return run.vblanks / RATE / run.seconds;
  };
  expect(await rate()).toBeCloseTo(1, 1);
  await page.keyboard.down('f');
  // The key asks for ×4; this only requires more than the ×2 option gives.
  expect(await rate()).toBeGreaterThan(2);
  // The game never sees the key.
  expect((await page.evaluate(() => Module.input())).padValue).toBe(0);
  await page.keyboard.up('f');
  await page.waitForTimeout(500);
  expect(await rate()).toBeCloseTo(1, 1);
  expect(await page.evaluate(() => Module.control().resynchronizations)).toBe(0);
  expect((await page.evaluate(() => Module.audioStats())).underruns).toBe(0);
  expect(failures).toEqual([]);
});
