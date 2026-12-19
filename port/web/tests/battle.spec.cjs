// Story 6.10 combat Scene: bot inputs of soak seed 1004 into its first battle (BTL from VBlank
// 117,206) give the native digest of playtest_battle_first_1004 in both browsers (limit: run.py).
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {seed, errors} = require('./storage.cjs');
const fs = require('fs');
const path = require('path');

// Lists dw1/ in OPFS from the page.
const opfs = () => (async () => {
  const names = [];
  try { for await (const [name] of (await (await navigator.storage.getDirectory()).getDirectoryHandle('dw1')).entries()) names.push(name); }
  catch (e) { names.push(String(e)); }
  return names.join(',');
})();

test('first battle replays with the native digest', async ({page}, info) => {
  test.setTimeout(7200000);
  const failures = errors(page);
  await seed(page, 'us.pack');
  const limit = Number(process.env.DW1_PLAYTEST_VBLANKS);
  await page.goto(`/?pack=1&frames=0&replay=playtest_battle&vblanks=${limit}&digest=1&digest-every=${process.env.DW1_PLAYTEST_DIGEST_EVERY || 60}&capture-mark=runMainMenu&capture-vblank=1000000`);
  try {
    // An abort never sets Module.finished: stop at the first page error instead of the timeout.
    // ponytail: Chromium (off-the-record context, headless shell and full browser) dropped dw1/us.pack
    // from OPFS mid-run in 5 of 5 runs without the page touching OPFS, and in none of the runs where
    // it did (docs/port/triage.md). Drop the opfs() call once that is understood and fixed.
    await expect.poll(async () => (await page.evaluate(opfs), failures.length > 0 ||
      await page.evaluate(() => window.Module?.finished !== undefined)), {timeout: 6600000, intervals: [10000]}).toBe(true);
    expect(failures).toEqual([]);
    expect(await page.evaluate(() => Module.finished)).toBe(0);
  } finally {
    // The interval hashes locate the first VBlank that differs from native (digest.txt of run.py).
    const evidence = path.join(process.env.DW1_WEB_BUILD, `battle-${info.project.name}`);
    fs.mkdirSync(evidence, {recursive: true});
    fs.writeFileSync(path.join(evidence, 'digest.txt'),
      await page.evaluate(() => FS.readFile('digest.txt', {encoding: 'utf8'})).catch(e => String(e)));
    fs.writeFileSync(path.join(evidence, 'failures.txt'), [...failures, await page.locator('#status').textContent(),
      'opfs dw1: ' + await page.evaluate(opfs).catch(e => String(e))].join('\n'));
  }
  const snapshot = await page.evaluate(() => Module.playtestSnapshot);
  expect(snapshot.vblank).toBe(limit);
  expect(snapshot.digest).toBe(process.env.DW1_PLAYTEST_DIGEST);
  expect(failures).toEqual([]);
});
