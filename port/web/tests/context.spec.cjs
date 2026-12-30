// Epic 5 retro, A1: the browser can take the GPU away from a running page.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {errors} = require('./storage.cjs');
for (const options of ['', '&renderer=2&smooth=1&wide=1'])
  test('the picture goes on without WebGL' + (options && ', with the video options on'), async ({page}) => {
    const failures = errors(page);
    await page.goto('/?frames=0&pattern=1' + options);
    const shown = () => page.evaluate(() => window.Module?.frames?.shown ?? 0);
    await expect.poll(shown, {timeout: 30000}).toBeGreaterThan(3); // 1 or 2 per second at x2 without a GPU
    await page.evaluate(() => Module._web_context_lose());
    await expect(page.locator('#status')).toContainText('WebGL context lost', {timeout: 30000});
    const before = await shown();
    await expect.poll(shown).toBeGreaterThan(before + 60);
    // The pattern gives each column of a row the next red, so a stale, black or upside down picture does not pass.
    const seen = await page.evaluate(() => {
      const screen = document.querySelector('#screen'), pixels = screen.getContext('2d').getImageData(0, 0, 320, 2).data;
      const five = i => pixels[i] >> 3;
      return {size: [screen.width, screen.height], red: (five(4 * 11) - five(4 * 10) + 32) % 32, green: (five(4 * 330 + 1) - five(4 * 10 + 1) + 32) % 32};
    });
    expect(seen).toEqual({size: [320, 240], red: 1, green: 1});
    expect(await page.evaluate(() => Module.finished)).toBe(undefined);
    expect(failures).toEqual([]);
  });
