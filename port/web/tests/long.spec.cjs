// L4 for frame presentation (web_long in ctest): run.py <build> long. The main thread paints
// the newest frame at each animation frame, so a slow main thread shows up as frames not painted
// and frames that are never freed as growing browser memory.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const fs = require('fs');
const {seed, errors, browserMemory, foreignRequests} = require('./storage.cjs');
const RATE = 60.0087172527;
const MINUTES = Number(process.env.DW1_WEB_LONG_MINUTES || 10);
test('a long run paints every frame without growing', async ({page}, info) => {
  test.setTimeout((MINUTES + 3) * 60000);
  const failures = errors(page), requests = await foreignRequests(page);
  page.on('console', message => {
    if (message.text().includes('pacing resynchronization')) console.log(message.text());
  });
  await seed(page, 'us.pack');
  const env = {browser: info.project.name};
  Object.assign(env, await page.evaluate(() => {
    let renderer = 'unknown';
    try {
      const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) renderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
    } catch {}
    return {user_agent: navigator.userAgent, hardware_concurrency: navigator.hardwareConcurrency, webgl_renderer: renderer};
  }));
  env.browser_version = page.context().browser()?.version() ?? 'unknown';
  console.log(JSON.stringify({env}));
  await page.goto('/?pack=1&frames=0&audio=1');
  await page.locator('#play').click();
  await expect.poll(() => page.evaluate(() => window.Module?.audioContext?.state)).toBe('running');
  await expect.poll(() => page.evaluate(() => window.Module?.control?.().vblanks ?? 0), {timeout: 60000}).toBeGreaterThan(120);
  const sample = () => page.evaluate(() => ({t: performance.now(), utc: new Date().toISOString(), ...Module.control(), ...Module.frames, ...Module.audioStats()}));
  const first = await sample(), samples = [];
  while (samples.length < MINUTES * 6) {
    await page.waitForTimeout(10000);
    samples.push({...await sample(), rss: browserMemory()});
    if (samples.length % 6 === 0) console.log(JSON.stringify({minute: samples.length / 6, ...samples.at(-1)}));
  }
  // The game must survive a blocked main thread; Firefox's glReadPixels holds it meanwhile.
  const vblanksBlocked = await page.evaluate(() => {
    const start = Module.control().vblanks;
    for (const end = performance.now() + 2000; performance.now() < end;);
    return Module.control().vblanks - start;
  });
  const blocked = await sample();
  await page.waitForTimeout(5000);
  const after = await sample();
  const last = samples.at(-1), minute = Math.ceil(samples.length / MINUTES);
  const mean = list => list.reduce((sum, s) => sum + s.rss, 0) / list.length;
  // Worst 10 s window: most frames presented but not shown, with the UTC span of its samples.
  const points = [first, ...samples];
  let worst = {unpainted: 0, start_utc: points[0].utc, end_utc: points[0].utc};
  for (let i = 1; i < points.length; i++) {
    const unpainted = (points[i].presented - points[i - 1].presented) - (points[i].shown - points[i - 1].shown);
    if (unpainted > worst.unpainted) worst = {unpainted, start_utc: points[i - 1].utc, end_utc: points[i].utc, span_ms: points[i].t - points[i - 1].t};
  }
  console.log(JSON.stringify({worst_window: worst}));
  // Disc reads take what they take and their VBlanks are not counted (pace.c): the rate is of the windows without them.
  const steady = {seconds: 0, vblanks: 0};
  for (let i = 1; i < points.length; i++) if (points[i].loading === points[i - 1].loading) {
    steady.seconds += (points[i].t - points[i - 1].t) / 1000; steady.vblanks += points[i].vblanks - points[i - 1].vblanks;
  }
  const result = {
    env, worst_window: worst, project: info.project.name, foreign_requests: requests, seconds: (last.t - first.t) / 1000,
    vblanks: last.vblanks - first.vblanks, steady,
    written: last.written - first.written,
    shown: last.shown - first.shown,
    presented: last.presented - first.presented,
    resynchronizations: last.resynchronizations,
    underruns: last.underruns, overflows: last.overflows,
    after_block_underruns: after.underruns, after_block_overflows: after.overflows,
    rss_second_minute_mib: mean(samples.slice(minute, 2 * minute)),
    rss_last_minute_mib: mean(samples.slice(-minute)),
    vblanks_while_blocked: vblanksBlocked, shown_after_block: after.shown - blocked.shown, samples
  };
  fs.writeFileSync(`${process.env.DW1_WEB_BUILD}/long-${info.project.name}.json`, JSON.stringify(result, null, 2));
  expect(failures).toEqual([]);
  expect(requests).toEqual([]);
  expect(result.underruns).toBe(0); expect(result.overflows).toBe(0);
  expect(result.written / (44100 * result.seconds)).toBeGreaterThanOrEqual(0.99);
  expect(steady.seconds).toBeGreaterThan(result.seconds / 2);
  expect(Math.abs(steady.vblanks / (steady.seconds * RATE) - 1)).toBeLessThan(0.001);
  expect(result.resynchronizations).toBe(0);
  expect(result.shown / result.presented).toBeGreaterThan(0.99);
  expect(result.rss_last_minute_mib / result.rss_second_minute_mib).toBeLessThan(1.1);
  expect(result.shown_after_block).toBeGreaterThan(100);
});
