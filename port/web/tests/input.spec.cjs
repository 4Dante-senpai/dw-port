const {test, expect} = require('/opt/node_modules/@playwright/test');
const fs = require('fs');
const path = require('path');
const {errors, reveal, dismiss} = require('./storage.cjs');
const RATE = 60.0087172527;
// docs/port/controls.md: wire bit of each PlayStation button and its default keys / standard buttons.
const BUTTONS = [
  {name: 'Select', bit: 0, keys: ['Backspace'], pad: 8},
  {name: 'Start', bit: 3, keys: ['Enter'], pad: 9},
  {name: 'Up', bit: 4, keys: ['ArrowUp', 'w'], pad: 12},
  {name: 'Right', bit: 5, keys: ['ArrowRight', 'd'], pad: 15},
  {name: 'Down', bit: 6, keys: ['ArrowDown', 's'], pad: 13},
  {name: 'Left', bit: 7, keys: ['ArrowLeft', 'a'], pad: 14},
  {name: 'L2', bit: 8, keys: ['1'], pad: 6},
  {name: 'R2', bit: 9, keys: ['3'], pad: 7},
  {name: 'L1', bit: 10, keys: ['q'], pad: 4},
  {name: 'R1', bit: 11, keys: ['e'], pad: 5},
  {name: 'Triangle', bit: 12, keys: ['i'], pad: 3},
  {name: 'Circle', bit: 13, keys: ['l'], pad: 1},
  {name: 'Cross', bit: 14, keys: ['k'], pad: 0},
  {name: 'Square', bit: 15, keys: ['j'], pad: 2}
];
const {padRead, input, running, expectLatched, fakePad, setPad} = require('./input_helpers.cjs');
function evidence(info, name, data) {
  fs.writeFileSync(path.join(process.env.DW1_WEB_BUILD, `input-${name}-${info.project.name}.json`), JSON.stringify(data, null, 2));
}

test('each of the 14 buttons reaches PadRead from the keyboard', async ({page}, info) => {
  test.setTimeout(120000);
  const failures = errors(page), result = [];
  await running(page);
  for (const button of BUTTONS) for (const key of button.keys) {
    await page.keyboard.down(key);
    const pressed = (await input(page)).seq;
    await expectLatched(page, pressed, padRead(1 << button.bit));
    const latch = await input(page);
    await page.keyboard.up(key);
    await expectLatched(page, (await input(page)).seq, 0);
    result.push({button: button.name, key, padRead: latch.padValue, latchedVblank: latch.latchedVblank});
  }
  expect(failures).toEqual([]);
  evidence(info, 'keyboard', result);
});
test('each of the 14 buttons reaches PadRead from a standard gamepad', async ({page}, info) => {
  test.setTimeout(120000);
  const failures = errors(page), result = [];
  await running(page);
  await fakePad(page);
  for (const button of BUTTONS) {
    await setPad(page, {buttons: {[button.pad]: 1}});
    await expectLatched(page, (await input(page)).seq + 1, padRead(1 << button.bit));
    await setPad(page, {buttons: {[button.pad]: 0}});
    await expectLatched(page, (await input(page)).seq + 1, 0);
    result.push({button: button.name, standard: button.pad});
  }
  // Triggers count past half travel, whatever the browser reports as `pressed`.
  await setPad(page, {buttons: {6: {pressed: true, value: 0.4}}});
  await expectLatched(page, (await input(page)).seq + 1, 0);
  await setPad(page, {buttons: {6: 0, 7: {pressed: false, value: 0.6}}});
  await expectLatched(page, (await input(page)).seq + 1, padRead(1 << 9));
  await setPad(page, {buttons: {7: 0}});
  // Keyboard and gamepad combine.
  await setPad(page, {buttons: {0: 1}});
  await page.keyboard.down('Enter');
  await expectLatched(page, (await input(page)).seq + 1, padRead((1 << 14) | (1 << 3)));
  await page.keyboard.up('Enter');
  await setPad(page, {buttons: {0: 0}});
  expect(failures).toEqual([]);
  evidence(info, 'gamepad', result);
});
test('a sample reaches PadRead at the first VBlank after it was written', async ({page}, info) => {
  const failures = errors(page);
  await running(page);
  // In the page, so no round trip to the test separates the write from the latch. Yielding, not
  // spinning: in Firefox the game thread's glReadPixels waits for the main thread (spec 4.5).
  const latches = await page.evaluate(async () => {
    const channel = new MessageChannel(), result = [];
    const next = () => new Promise(resolve => { channel.port1.onmessage = resolve; channel.port2.postMessage(0); });
    for (let i = 0; i < 60; i++) for (const type of ['keydown', 'keyup']) {
      const before = Module.input().latchedVblank;
      dispatchEvent(new KeyboardEvent(type, {code: 'KeyK'}));
      const {seq} = Module.input();
      let latch;
      do { latch = Module.input(); await next(); } while (latch.latchedSeq < seq);
      result.push({vblanks: latch.latchedVblank - before, padValue: latch.padValue});
    }
    return result;
  });
  latches.forEach((latch, i) => expect(latch.padValue).toBe(i % 2 ? 0 : padRead(1 << 14)));
  // One VBlank, or two if the write raced the latch; a poll PsyQ skipped delays one more.
  const late = latches.filter(latch => latch.vblanks > 2);
  expect(late.length, JSON.stringify(late)).toBeLessThanOrEqual(1);
  expect(failures).toEqual([]);
  evidence(info, 'latency', latches.map(latch => latch.vblanks));
});
test('VBlanks latch one by one at their wall time, not in a burst per frame', async ({page}, info) => {
  await running(page);
  const steps = await page.evaluate(async () => {
    const channel = new MessageChannel(), result = [];
    const next = () => new Promise(resolve => { channel.port1.onmessage = resolve; channel.port2.postMessage(0); });
    let last = Module.input().latchedVblank;
    for (const end = performance.now() + 3000; performance.now() < end; await next()) {
      const now = Module.input().latchedVblank;
      if (now !== last) result.push(now - last);
      last = now;
    }
    return result;
  });
  evidence(info, 'steps', steps);
  // A frame of the game takes two VBlanks or more: a burst would make every step at least 2.
  expect(steps.length).toBeGreaterThan(100);
  expect(steps.filter(step => step > 1).length / steps.length).toBeLessThan(0.1);
});
test('all standard gamepads combine; other layouts are ignored', async ({page}) => {
  const failures = errors(page);
  await running(page);
  await fakePad(page, [null, 'standard', '', 'standard']);
  await setPad(page, {buttons: {0: 1}}, 1);
  await setPad(page, {buttons: {9: 1}}, 3);
  // A pad without the standard mapping has unknown indices.
  await setPad(page, {buttons: {1: 1, 2: 1}}, 2);
  await expectLatched(page, (await input(page)).seq + 1, padRead((1 << 14) | (1 << 3)));
  expect(failures).toEqual([]);
});
test('modified keys and focused Shell controls do not press buttons', async ({page}) => {
  const failures = errors(page);
  await running(page);
  await page.keyboard.press('Control+k');
  await page.keyboard.down('Alt'); await page.keyboard.down('j');
  await expectLatched(page, (await input(page)).seq + 1, 0);
  await page.keyboard.up('j'); await page.keyboard.up('Alt');
  await page.locator('#pause').focus();
  await page.keyboard.down('Enter');
  // Enter activated Pausa (so no VBlank latches now) and was not published as Start.
  await page.waitForTimeout(100);
  await page.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', {code: 'Enter', repeat: true})));
  expect((await input(page)).mask).toBe(0);
  await page.keyboard.up('Enter');
  await expect(page.locator('#pause')).toHaveText('Reanudar');
  expect(failures).toEqual([]);
});
test('a clicked Pausa button leaves the keyboard to the game', async ({page}) => {
  const failures = errors(page);
  await running(page);
  await page.locator('#pause').click();
  await page.locator('#pause').click();
  await page.keyboard.down('Enter');
  await expectLatched(page, (await input(page)).seq, padRead(1 << 3));
  await page.keyboard.up('Enter');
  expect(failures).toEqual([]);
});
test('left stick acts as the D-pad only with the option on', async ({page}) => {
  const failures = errors(page);
  await running(page);
  await fakePad(page);
  const directions = [[[0, -1], 4], [[1, 0], 5], [[0, 1], 6], [[-1, 0], 7]];
  for (const [axes] of directions) {
    await setPad(page, {axes: [...axes, 0, 0]});
    await page.waitForTimeout(100);
    await expectLatched(page, (await input(page)).seq + 1, 0);
  }
  await page.evaluate(() => { document.querySelector('#stick-dpad').checked = true; });
  for (const [axes, bit] of directions) {
    await setPad(page, {axes: [...axes, 0, 0]});
    await expectLatched(page, (await input(page)).seq + 1, padRead(1 << bit));
  }
  // Inside the 0.5 dead zone nothing is pressed.
  await setPad(page, {axes: [0.4, -0.4, 0, 0]});
  await expectLatched(page, (await input(page)).seq + 1, 0);
  expect(failures).toEqual([]);
});
test('connecting and disconnecting a gamepad keeps the game paced', async ({page}, info) => {
  test.setTimeout(120000);
  const failures = errors(page);
  await running(page);
  const sample = () => page.evaluate(() => ({t: performance.now(), ...Module.control()}));
  const a = await sample();
  await fakePad(page);
  await setPad(page, {buttons: {0: 1}});
  await expectLatched(page, (await input(page)).seq + 1, padRead(1 << 14));
  await page.evaluate(() => {
    window.fakePad.connected = false;
    Object.defineProperty(navigator, 'getGamepads', {configurable: true, value: () => [null]});
    dispatchEvent(Object.assign(new Event('gamepaddisconnected'), {gamepad: window.fakePad}));
  });
  await expectLatched(page, (await input(page)).seq + 1, 0);
  await page.waitForTimeout(2000);
  const b = await sample();
  const rate = (b.vblanks - a.vblanks) * 1000 / (b.t - a.t);
  expect(Math.abs(rate - RATE) / RATE, `${rate} VBlank/s`).toBeLessThan(0.05);
  expect(b.resynchronizations).toBe(0);
  expect(b.pauses).toBe(0);
  expect(b.held).toBe(0);
  expect(failures).toEqual([]);
  evidence(info, 'hotplug', {rate, start: a, end: b});
});
test('losing focus releases the keyboard', async ({page}) => {
  const failures = errors(page);
  await running(page);
  await page.keyboard.down('k');
  await expectLatched(page, (await input(page)).seq, padRead(1 << 14));
  await page.evaluate(() => dispatchEvent(new Event('blur')));
  await expectLatched(page, (await input(page)).seq, 0);
  await page.keyboard.up('k');
  expect(failures).toEqual([]);
});
test('releases that never arrive or arrive late are counted', async ({page}) => {
  await running(page);
  await page.keyboard.press('k');
  expect(await page.evaluate(() => Module.keys.lost_releases)).toBe(0);
  const keys = await page.evaluate(() => {
    for (const type of ['keydown', 'keydown', 'keyup']) {
      const event = new KeyboardEvent(type, {code: 'KeyK'});
      for (const end = performance.now() + 80; type === 'keyup' && performance.now() < end;);
      dispatchEvent(event);
    }
    return Module.keys;
  });
  expect(keys.lost_releases).toBe(1);
  expect(keys.late_releases).toBeGreaterThanOrEqual(1);
  expect(keys.max_release_ms).toBeGreaterThanOrEqual(75);
});
test('F8 shows the directions held and received, and marks the moment', async ({page}) => {
  await running(page);
  const view = page.locator('#keys-view');
  await expect(view).toBeHidden();
  await page.keyboard.press('F8');
  await page.keyboard.down('w'); await page.keyboard.down('d');
  await expect(view).toHaveText(/Navegador ↑→··\s+Juego\s+↑→··\s+Marcas\s+1/);
  await page.keyboard.up('w'); await page.keyboard.up('d');
  await expect(view).toHaveText(/Navegador ····\s+Juego\s+····/);
  await page.keyboard.press('F8');
  expect(await page.evaluate(() => Module.keys.marks.length)).toBe(2);
});
test('scene captures apply no live input', async ({page}) => {
  const failures = errors(page);
  // A mark the game never reaches keeps the capture active; the run ends at its frame limit.
  await page.goto('/?frames=600&capture-mark=neverReached&capture-vblank=1');
  await expect.poll(() => page.evaluate(() => typeof window.Module?.input)).toBe('function');
  await page.keyboard.down('Enter');
  // The sample was published, so only the capture guard keeps it from the game.
  expect(await input(page)).toMatchObject({mask: 1 << 3});
  await expect.poll(() => page.evaluate(() => Module.finished), {timeout: 60000}).toBe(1);
  await expect(page.locator('#status')).toContainText('reached frame 599');
  expect(await input(page)).toMatchObject({latchedSeq: 0, latchedVblank: 0, padValue: 0});
  await page.keyboard.up('Enter');
  expect(failures).toEqual([]);
});

// Story 10.5 (FR-25): the pad on the screen. Synthetic pointers reach the same listeners in both browsers; the last
// test sends real touches through Chromium.
test.describe('touch', () => {
  test.use({hasTouch: true, viewport: {width: 360, height: 640}});
  const cell = (page, buttons) => page.locator(`#touch [data-buttons="${buttons}"]`);
  // One event of a finger at the centre of a cell, or at a point.
  async function finger(page, type, id, target) {
    const box = typeof target === 'string' ? await cell(page, target).boundingBox() : null;
    const [x, y] = box ? [box.x + box.width / 2, box.y + box.height / 2] : target ?? [0, 0];
    await page.evaluate(([type, id, x, y]) => (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(
      new PointerEvent(type, {pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true})), [type, id, x, y]);
  }
  const latched = async (page, wire) => expectLatched(page, (await input(page)).seq, padRead(wire));
  const show = async page => {
    if (await page.locator('#touch').isHidden()) await finger(page, 'pointerdown', 99, [1, 1]);
    await finger(page, 'pointerup', 99, [1, 1]);
    await expect(page.locator('#touch')).toBeVisible();
  };

  test('each of the 14 buttons reaches PadRead from the screen, several at once', async ({page}) => {
    test.setTimeout(120000);
    const failures = errors(page);
    await running(page);
    await show(page);
    for (const button of BUTTONS) {
      const name = button.name.toLowerCase();
      await finger(page, 'pointerdown', 1, name);
      await latched(page, 1 << button.bit);
      await finger(page, 'pointerup', 1, name);
      await latched(page, 0);
    }
    // Two directions with one finger, two more buttons with others, and a key: all held together.
    await finger(page, 'pointerdown', 1, 'up right');
    await finger(page, 'pointerdown', 2, 'cross');
    await finger(page, 'pointerdown', 3, 'l1');
    await page.keyboard.down('Enter');
    await latched(page, 1 << 4 | 1 << 5 | 1 << 14 | 1 << 10 | 1 << 3);
    await expect(cell(page, 'up')).toHaveClass(/down/);
    await expect(page.locator('#touch-rate')).toContainText('Cuadros a tiempo', {timeout: 8000});
    await page.keyboard.up('Enter');
    // Sliding along the D-pad changes the direction; leaving a button releases it, and coming back presses it again.
    await finger(page, 'pointermove', 1, 'down');
    await latched(page, 1 << 6 | 1 << 14 | 1 << 10);
    await finger(page, 'pointermove', 2, [180, 5]);
    await latched(page, 1 << 6 | 1 << 10);
    await finger(page, 'pointermove', 2, 'cross');
    await latched(page, 1 << 6 | 1 << 14 | 1 << 10);
    // The browser takes one touch away; then a call covers the page.
    await finger(page, 'pointercancel', 3, 'l1');
    await latched(page, 1 << 6 | 1 << 14);
    await page.evaluate(() => dispatchEvent(new Event('blur')));
    await latched(page, 0);
    await finger(page, 'pointerdown', 4, 'square');
    await latched(page, 1 << 15);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'hidden'});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect((await input(page)).mask).toBe(0); // the game is paused: it reads this when the page comes back
    await page.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); });
    await latched(page, 0);
    // A screen reader's click is a short press.
    await cell(page, 'cross').evaluate(element => element.click());
    await expect(cell(page, 'cross')).toHaveClass(/down/);
    await expect(cell(page, 'cross')).not.toHaveClass(/down/);
    await latched(page, 0);
    await finger(page, 'pointermove', 1, 'up'); // a finger that was already released holds nothing
    await latched(page, 0);
    expect(failures).toEqual([]);
  });

  test('the controls never cover the screen at 360 px, upright or on its side', async ({page}) => {
    test.setTimeout(120000);
    const failures = errors(page);
    await running(page);
    await show(page);
    // Pixels of the screen under a control, controls out of the page, and controls over each other.
    const layout = () => page.evaluate(() => {
      const box = element => element.getBoundingClientRect(), screen = box(document.querySelector('#screen'));
      const cells = [...document.querySelectorAll('#touch [data-buttons]')].map(box), full = !!document.fullscreenElement;
      const buttons = full ? [] : [...document.querySelectorAll('#game button, #game select, #game input, #game label')].map(box).filter(b => b.width);
      const over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
      return {covering: cells.filter(cell => over(cell, screen) || buttons.some(button => over(cell, button))).length, outside: cells.filter(cell => cell.left < 0 || cell.right > innerWidth || full && (cell.top < 0 || cell.bottom > innerHeight)).length,
        mixed: cells.filter((cell, i) => cells.some((other, j) => i < j && over(cell, other))).length,
        small: cells.filter(cell => cell.width < 40 || cell.height < 40).length, screen: screen.width >= Math.min(innerWidth, innerHeight) * 0.6 && screen.left >= 0 && screen.right <= innerWidth};
    });
    const good = {covering: 0, outside: 0, mixed: 0, small: 0, screen: true};
    for (const [width, height] of [[360, 640], [640, 360], [568, 320], [667, 375], [412, 915], [915, 412]]) {
      await page.setViewportSize({width, height});
      await expect.poll(layout, {message: `${width}x${height}`}).toEqual(good);
    }
    // On its side everything fits without scrolling.
    await page.setViewportSize({width: 640, height: 360});
    await expect.poll(() => page.evaluate(() => { const game = document.querySelector('#game').getBoundingClientRect(), touch = document.querySelector('#touch').getBoundingClientRect(); return touch.bottom - game.top; })).toBeLessThanOrEqual(360);
    // Nor do a larger size, 16:9 or the partner panel push them out.
    await (await reveal(page, '#scale [data-v="2"]')).click();
    await dismiss(page);
    await expect.poll(layout).toEqual(good);
    await (await reveal(page, '#wide')).check();
    await dismiss(page);
    await page.locator('#partner-toggle').click();
    await expect.poll(() => page.evaluate(() => document.querySelector('#screen').width)).toBe(426);
    for (const [width, height] of [[360, 640], [640, 360], [568, 320]]) {
      await page.setViewportSize({width, height});
      await expect.poll(layout, {message: `wide ${width}x${height}`}).toEqual(good);
    }
    for (const [width, height] of [[360, 640], [640, 360]]) {
      await page.setViewportSize({width, height});
      await page.locator('#fullscreen').click();
      await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game');
      await expect.poll(layout, {message: `full screen ${width}x${height}`}).toEqual(good);
      await page.evaluate(() => document.exitFullscreen());
      await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBe(null);
    }
    expect(failures).toEqual([]);
  });

  test('real touches: two fingers, one slides off', async ({page, browserName}) => {
    test.skip(browserName !== 'chromium', 'only the DevTools protocol sends real multi-touch');
    test.setTimeout(120000);
    const failures = errors(page);
    await running(page);
    await show(page);
    const session = await page.context().newCDPSession(page);
    const at = async (buttons, id) => { const box = await cell(page, buttons).boundingBox(); return {x: box.x + box.width / 2, y: box.y + box.height / 2, id}; };
    const send = (type, touchPoints) => session.send('Input.dispatchTouchEvent', {type, touchPoints});
    const right = await at('right', 1), cross = await at('cross', 2), scrolled = await page.evaluate(() => scrollY);
    await send('touchStart', [right]);
    await send('touchStart', [right, cross]);
    await latched(page, 1 << 5 | 1 << 14);
    await send('touchMove', [right, {...cross, y: cross.y - 200}]);
    await latched(page, 1 << 5);
    await send('touchEnd', []);
    await latched(page, 0);
    await send('touchStart', [right]);
    await latched(page, 1 << 5);
    await send('touchCancel', []);
    await latched(page, 0);
    expect(await page.evaluate(() => scrollY)).toBe(scrolled); // the page does not move under the fingers
    expect(failures).toEqual([]);
  });
});
test.describe('phone', () => {
  test.skip(({browserName}) => browserName !== 'chromium', 'Playwright only emulates a phone in Chromium');
  test.use({hasTouch: true, isMobile: true, deviceScaleFactor: 2, viewport: {width: 360, height: 740}});
  test('the controls are there from the start, with the warning', async ({page}) => {
    test.setTimeout(120000);
    await page.goto('/');
    await expect(page.locator('#touch-note')).toBeVisible();
    await running(page);
    await expect(page.locator('#touch')).toBeVisible();
    // At two device pixels per CSS pixel no whole multiple fills a phone in 16:9.
    await (await reveal(page, '#wide')).check();
    await dismiss(page);
    await expect.poll(() => page.evaluate(() => document.querySelector('#screen').getBoundingClientRect().width)).toBeGreaterThan(300);
  });
});
test('without a touch screen there are no touch controls', async ({page}) => {
  test.setTimeout(120000);
  await running(page);
  await expect(page.locator('#touch')).toBeHidden();
  await page.goto('/');
  await expect(page.locator('#touch-note')).toBeHidden();
});
