// The starts of tools/port/scenes/starts.py in the browser: same edited cards and inputs, same digest as native.
// DW1_RENDERER=1 draws them with the WebGL2 Renderer too, at 1x.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {seed, errors} = require('./storage.cjs');
const {shell, card} = require('./cards_helpers.cjs');
const fs = require('fs');
const path = require('path');

const directory = path.join(process.env.DW1_WEB_BUILD, 'starts');
test.describe.configure({mode: 'parallel'});
for (const {name, vblanks, digest, card2} of JSON.parse(fs.readFileSync(path.join(directory, 'index.json')))) {
  test(name, async ({page}, info) => {
    test.setTimeout(3600000);
    const failures = errors(page);
    await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
    await shell(page);
    const bytes = fs.readFileSync(path.join(directory, name + '.mcd'));
    for (const port of card2 ? [0, 1] : [0]) await card(page, port, bytes);
    await page.goto(`/?cards=1&pack=1&frames=0&replay=playtest_start_${name}&vblanks=${vblanks}&digest=1&digest-every=60&capture-mark=runMainMenu&capture-vblank=1000000${process.env.DW1_RENDERER ? `&renderer=${process.env.DW1_RENDERER}&renderer-check=1` : ''}`);
    try {
      // The OPFS listing keeps Chromium's temporary profile from losing the Pack (docs/port/triage.md, row 19).
      await expect.poll(async () => failures.length > 0 || await page.evaluate(async () => {
        for await (const _ of (await (await navigator.storage.getDirectory()).getDirectoryHandle('dw1')).keys());
        return window.Module?.finished !== undefined;
      }), {timeout: 3500000, intervals: [5000]}).toBe(true);
      expect(failures).toEqual([]);
      expect(await page.evaluate(() => Module.finished)).toBe(0);
      if (process.env.DW1_RENDERER) {
        // Story 5.1: the VRAM of the WebGL2 Renderer, every 10 frames, against the software one.
        const check = await page.evaluate(() => Module.rendererCheck);
        console.log(`${name} ${info.project.name}: ${check.frames} VRAM comparisons, ${check.different.length} different`);
        expect(check.frames).toBeGreaterThan(50);
        expect(check.different).toEqual([]);
      }
    } finally {
      fs.writeFileSync(path.join(directory, `${name}-${info.project.name}.digest.txt`),
        await page.evaluate(() => FS.readFile('digest.txt', {encoding: 'utf8'})).catch(e => String(e)));
    }
    expect(await page.evaluate(() => Module.playtestSnapshot.digest)).toBe(digest);
  });
}
