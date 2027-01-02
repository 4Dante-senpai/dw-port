// Story 9.2 (FR-18): the same recorded game at x1 and x2 ends in the same state as native, in half the wall time.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {seed, store, errors, reveal} = require('./storage.cjs');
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
      await (await reveal(page, '#speed [data-v="2"]')).click();
      await expect.poll(async () => (await store(page))?.speed).toBe(2);
    }
    await start(page, `&replay=playtest_start_speed&vblanks=${VBLANKS}&digest=1&digest-sparse=1`);
    await expect(page.locator('#fast')).toHaveText('Velocidad ×' + speed);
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
  // While a finisher charges (its charge bar is a world object, 0x19a) the game runs at x1. The last slot of the table is free.
  const map = fs.readFileSync(`${process.env.DW1_WEB_BUILD}/dw1.map`, 'utf8');
  const slot = parseInt(map.match(/^ *([0-9a-f]+) .* WORLD_OBJECTS$/m)[1], 16) + 127 * 12;
  const mark = id => page.evaluate(([slot, id]) => {
    const was = HEAP16[slot / 2];
    HEAP16[slot / 2] = id;
    return was;
  }, [slot, id]);
  const free = await mark(0x19a);
  expect([0, -1]).toContain(free);
  await page.waitForTimeout(200);
  expect(await rate()).toBeCloseTo(1, 1);
  await mark(free);
  await page.waitForTimeout(200);
  expect(await rate()).toBeGreaterThan(2);
  await page.keyboard.up('f');
  await page.waitForTimeout(500);
  expect(await rate()).toBeCloseTo(1, 1);
  expect(await page.evaluate(() => Module.control().resynchronizations)).toBe(0);
  expect((await page.evaluate(() => Module.audioStats())).underruns).toBe(0);
  expect(failures).toEqual([]);
});
// The owner's session of 2026-12-29 at x2 had 82 underruns: each load left the ring without sound (triage row 42).
for (const speed of [1, 2]) test(`a live game loads at x${speed} without starving the sound`, async ({page}, info) => {
  test.setTimeout(300000);
  const failures = errors(page);
  await seed(page, 'us.pack');
  if (speed === 2) {
    await page.goto('/');
    await (await reveal(page, '#speed [data-v="2"]')).click();
    await expect.poll(async () => (await store(page))?.speed).toBe(2);
  }
  await start(page);
  // The recorded inputs of a new game, pressed as a player would: a replay keeps the pacing of the disc.
  const result = await page.evaluate(async () => {
    const lines = (await (await fetch('/__fixture/playtest_start_speed.replay.txt')).text()).trim().split('\n').map(line => line.split(' '));
    const keys = {'0008': 'Enter', '4000': portSettings.controls.keyboard.cross[0]}, channel = new MessageChannel();
    const next = () => new Promise(resolve => { channel.port1.onmessage = resolve; channel.port2.postMessage(0); });
    let held, underruns = 0; const at = [];
    for (let now; (now = Module.input().latchedVblank) < 3000; await next()) {
      while (lines.length && now >= Number(lines[0][0])) {
        if (held) dispatchEvent(new KeyboardEvent('keyup', {code: held}));
        held = keys[lines.shift()[1]];
        if (held) dispatchEvent(new KeyboardEvent('keydown', {code: held}));
      }
      const count = Module.audioStats().underruns;
      if (count !== underruns) at.push([now, count - underruns]);
      underruns = count;
    }
    return {at, underruns, ...Module.control()};
  });
  console.log(JSON.stringify({speed, ...result}));
  expect(result.loading).toBeGreaterThan(60);
  expect(result.underruns, JSON.stringify(result.at)).toBe(0);
  expect(result.resynchronizations).toBe(0);
  expect(failures).toEqual([]);
});
