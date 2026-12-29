// Stories 5.2 and 5.3: the WebGL2 Renderer above 1x in the game itself.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {seed, errors} = require('./storage.cjs');
const {shell, card} = require('./cards_helpers.cjs');
const fs = require('fs');
const path = require('path');
const {createHash} = require('crypto');
const directory = path.join(process.env.DW1_WEB_BUILD, 'starts');
const start = '&capture-mark=runMainMenu&capture-vblank=1000000';
// The first 3D run gives the digest and the picture of the software Renderer to the others.
test.describe.configure({mode: 'serial'});
async function prepare(page) {
  await seed(page, 'us.pack', fs.readFileSync(`${process.env.DW1_WEB_BUILD}/us.pack.sha256`, 'utf8').trim());
  await shell(page);
  await card(page, 0, fs.readFileSync(path.join(directory, 'trn.mcd')));
}
async function finished(page) {
  // A port that cannot start says so in the status line and never finishes.
  await expect.poll(() => page.evaluate(() => document.querySelector('#status')?.textContent.includes('does not fit the OT window') || window.Module?.finished !== undefined), {timeout: 1500000, intervals: [2000]}).toBe(true);
  expect(await page.evaluate(() => Module.finished)).toBe(0);
}
// The last frame, as the Shell paints it.
const frame = page => page.evaluate(() => {
  const words = new Uint32Array(HEAPU8.buffer, Module._web_frame_address(), 5), [, width, height, address] = words;
  const canvas = new OffscreenCanvas(width, height);
  const pixels = new ImageData(width, height);
  pixels.data.set(HEAPU8.subarray(address, address + 4 * width * height));
  canvas.getContext('2d').putImageData(pixels, 0, 0);
  // Console pixels whose block has more than one colour: what the higher resolution adds.
  const detail = words[4], colors = new Uint32Array(pixels.data.buffer);
  let detailed = 0;
  for (let y = 0; y < height; y += detail) for (let x = 0; x < width; x += detail) {
    const first = colors[y * width + x];
    let same = true;
    for (let j = 0; j < detail; j++) for (let i = 0; i < detail; i++) same &&= colors[(y + j) * width + x + i] === first;
    if (!same) detailed++;
  }
  return canvas.convertToBlob().then(blob => blob.arrayBuffer()).then(data => ({width, height, share: detailed * detail * detail / (width * height), png: Array.from(new Uint8Array(data))}));
});

test('the title and its menus, all 2D, give the same VRAM at 3x', async ({page}) => {
  test.setTimeout(1800000);
  const failures = errors(page);
  await prepare(page);
  await page.goto(`/?cards=1&pack=1&frames=0&vblanks=1500&renderer=3&renderer-check=1${start}`);
  await finished(page);
  const check = await page.evaluate(() => Module.rendererCheck);
  expect(check.frames).toBeGreaterThan(30);
  expect(check.different).toEqual([]);
  expect(failures).toEqual([]);
});

for (const [scale, smooth] of [[0, 0], [1, 0], [1, 1], [2, 0], [4, 1]]) {
  test(`a 3D map ${scale ? `at ${scale}x` : 'in software'}${smooth ? ' without wobble' : ''} keeps the state of the game`, async ({page}, info) => {
    test.setTimeout(1800000);
    const failures = errors(page);
    await prepare(page);
    await page.goto(`/?cards=1&pack=1&frames=0&replay=playtest_start_trn&vblanks=2700&digest=1&digest-every=60${scale ? `&renderer=${scale}` : ''}${smooth ? '&smooth=1' : ''}${start}`);
    await finished(page);
    const {width, height, share, png} = await frame(page);
    fs.writeFileSync(path.join(process.env.DW1_WEB_BUILD, `video-${info.project.name}-${scale}-${smooth}.png`), Buffer.from(png));
    expect([width, height]).toEqual([320 * (scale || 1), 240 * (scale || 1)]);
    // The tamer and the partner are 3D models; the map behind them is a picture and keeps its pixels.
    console.log(`${scale}x: ${(100 * share).toFixed(2)} % of the console pixels gain detail`);
    if (scale < 2) expect(share).toBe(0);
    else { expect(share).toBeGreaterThan(0.005); expect(share).toBeLessThan(0.2); }
    expect(failures).toEqual([]);
    const picture = createHash('sha256').update(Buffer.from(png)).digest('hex'), plain = path.join(process.env.DW1_WEB_BUILD, `video-${info.project.name}.picture`);
    if (!scale) fs.writeFileSync(plain, picture);
    else if (scale === 1 && !smooth) expect(picture).toBe(fs.readFileSync(plain, 'utf8'));
    else expect(picture).not.toBe(fs.readFileSync(plain, 'utf8'));
    const digest = path.join(process.env.DW1_WEB_BUILD, `video-${info.project.name}.digest`), now = await page.evaluate(() => Module.playtestSnapshot.digest);
    if (!scale) fs.writeFileSync(digest, now);
    else expect(now).toBe(fs.readFileSync(digest, 'utf8'));
  });
}
