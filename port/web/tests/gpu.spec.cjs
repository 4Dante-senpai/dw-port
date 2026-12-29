// Story 5.1: port/backend/tests/test_gpu.c on the WebGL2 Renderer, VRAM equal to the software one after each case.
const {test, expect} = require('/opt/node_modules/@playwright/test');
test('the GPU cases give the same VRAM on both Renderers', async ({page}) => {
  test.setTimeout(300000);
  const lines = [];
  page.on('console', message => lines.push(message.text()));
  page.on('pageerror', error => lines.push('error: ' + error));
  await page.goto('/test_gpu.html');
  await expect.poll(() => lines.find(line => /^gpu: |error|abort/i.test(line)), {timeout: 280000}).toBeTruthy();
  expect(lines.filter(line => /FAIL|error|abort|^gpu/i.test(line))).toEqual(['gpu: exact pixels and VRAM hashes passed']);
});
