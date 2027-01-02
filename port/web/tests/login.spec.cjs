// Stories 18.1 and 18.3 (AD-19): the Shell signs in against the real service and comes back isolated.
const {test, expect} = require('/opt/node_modules/@playwright/test');
const {errors, reveal} = require('./storage.cjs');
const {env, headers, useService, startService, stopService, isolated, status, apiRequests, home, toProvider, enter, play} = require('./account_helpers.cjs');

useService();
test.use({serviceWorkers: 'allow'});
test('without signing in, opening, browsing the Opciones and playing ask nothing of /api/', async ({page, context}) => {
  const failures = errors(page), seen = apiRequests(context);
  await home(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await home(page);
  await reveal(page, '#sign-in');
  for (const tab of await page.locator('[data-tab]').filter({visible: true}).all()) await tab.click();
  await play(page);
  await reveal(page, '#sign-in');
  await expect(page.locator('#sign-in')).toBeHidden();
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);
  expect(failures).toEqual([]);
});

test('signing in comes back isolated, asks for a nickname, and the account follows to another browser', async ({page, context, browser}) => {
  const failures = errors(page);
  expect(Object.keys(headers).sort()).toEqual(['Content-Security-Policy', 'Cross-Origin-Embedder-Policy', 'Cross-Origin-Opener-Policy', 'Cross-Origin-Resource-Policy', 'Referrer-Policy']);
  await home(page);
  expect(await isolated(page)).toBe(true);
  // Also with the page controlled by its service worker, which answers the return to /.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await home(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await enter(page);
  await expect(status(page)).toHaveText('Elegí un apodo.');
  await expect(page.locator('#nickname')).toBeVisible();
  expect(await isolated(page)).toBe(true);
  expect(await page.evaluate(() => document.cookie)).toBe('');
  await page.locator('#nickname').fill('x'.repeat(21));
  await page.locator('#nickname-form button').click();
  await expect(status(page)).toHaveText('Usá de 1 a 20 caracteres visibles.');
  await page.locator('#nickname').fill(' Ana ');
  await page.locator('#nickname-form button').click();
  await expect(status(page)).toHaveText('Apodo guardado.');
  await expect(page.locator('#nickname')).toHaveValue('Ana');
  // Open again: signed in, and nothing pops up.
  await home(page);
  await expect(page.locator('#options')).not.toHaveClass(/open/);
  await expect(await reveal(page, '#nickname')).toHaveValue('Ana');
  // Another browser, the same account.
  const second = await browser.newContext({serviceWorkers: 'block'}), twin = await second.newPage();
  await home(twin);
  await enter(twin);
  await expect(await reveal(twin, '#nickname')).toHaveValue('Ana');
  // Leaving there keeps this one signed in.
  await twin.locator('#sign-out').click();
  await expect(twin.locator('#sign-in')).toBeVisible();
  await second.close();
  await home(page);
  await expect(await reveal(page, '#nickname')).toHaveValue('Ana');
  // During the Game: the nickname, and no button that leaves.
  await play(page);
  await reveal(page, '#nickname-shown');
  await expect(page.locator('#nickname-shown')).toHaveText('Ana');
  for (const id of ['#sign-in', '#sign-out', '#nickname']) await expect(page.locator(id)).toBeHidden();
  expect(failures).toEqual([]);
});

test('a cancelled or altered login comes back without a session', async ({page, context}) => {
  await home(page);
  await toProvider(page);
  await page.getByText('Cancelar').click();
  await page.waitForURL(url => url.origin === env.origin);
  await expect(status(page)).toHaveText('Ingreso cancelado.');
  expect(page.url()).toBe(env.origin + '/');
  await expect(page.locator('#sign-in')).toBeVisible();
  // A login that did not finish leaves nothing to ask about.
  const seen = apiRequests(context);
  await home(page);
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);
  for (const [result, text] of [['full', 'No hay lugar para cuentas nuevas.'], ['none', 'Este servidor no tiene cuentas.']]) {
    await page.goto('about:blank');
    await page.goto(`${env.origin}/#login=${result}`);
    await expect(status(page)).toHaveText(text);
    expect(page.url()).toBe(env.origin + '/');
  }
  for (const what of ['state', 'code']) {
    env.tamper = back => back.searchParams.set(what, 'made-up');
    await home(page);
    await enter(page);
    await expect(status(page), what).toHaveText('No se pudo entrar. Probá de nuevo.');
    await expect(page.locator('#sign-in')).toBeVisible();
    expect(await isolated(page)).toBe(true);
  }
  expect((await context.cookies()).map(c => c.name)).toEqual([]);
});

test('a service that is down or a session that ended leave the page working', async ({page, context}) => {
  const failures = errors(page);
  await home(page);
  await enter(page);
  await expect(status(page)).toHaveText('Elegí un apodo.');
  await stopService();
  await (await reveal(page, '#sign-out')).click();
  await expect(status(page)).toHaveText('No se pudo salir. Tu sesión sigue abierta.');
  await home(page);
  await expect(await reveal(page, '#account-status')).toHaveText('Sin conexión con tu cuenta.');
  await expect(page.locator('#signed-in')).toBeVisible();
  await play(page);
  await expect(page.locator('.sheet.open')).toHaveCount(0);
  // The session is still there after a restart.
  await startService();
  await home(page);
  await reveal(page, '#sign-out');
  await expect(status(page)).toHaveText('');
  await context.clearCookies();
  await page.locator('#nickname').fill('Ana');
  await page.locator('#nickname-form button').click();
  await expect(status(page)).toHaveText('Tu sesión venció. Entrá de nuevo.');
  await expect(page.locator('#sign-in')).toBeVisible();
  // The same when the page finds it out on opening.
  await enter(page);
  await expect(status(page)).toHaveText('Elegí un apodo.');
  await context.clearCookies();
  await home(page);
  await expect(await reveal(page, '#account-status')).toHaveText('Tu sesión venció. Entrá de nuevo.');
  await expect(page.locator('#sign-in')).toBeVisible();
  // Forgotten: nothing else is asked.
  const seen = apiRequests(context);
  await home(page);
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);
  // Without the service, «Entrar» stays on the page.
  await stopService();
  await (await reveal(page, '#sign-in')).click();
  await expect(status(page)).toHaveText('No se pudo conectar. Probá de nuevo.');
  expect(failures).toEqual([]);
});

test('a filter in front of the server does not change the account', async ({page, context}) => {
  env.filter = true;
  await home(page);
  await enter(page);
  await page.locator('#nickname').fill('Ana');
  await page.locator('#nickname-form button').click();
  await expect(status(page)).toHaveText('Apodo guardado.');
  // Its session ends with the page open: the request is redirected to another site, which the CSP blocks.
  await context.clearCookies({name: 'filter'});
  await page.locator('#nickname').fill('Otro');
  await page.locator('#nickname-form button').click();
  await expect(status(page)).toHaveText('No se pudo guardar: sin conexión con tu cuenta.');
  env.filter = false;
  await home(page);
  await expect(await reveal(page, '#nickname')).toHaveValue('Ana');
});

test('opened by another address than the public one, «Entrar» says which and stays', async ({page}) => {
  const address = env.origin.replace('localhost', '127.0.0.1');
  await page.goto(address);
  await (await reveal(page, '#sign-in')).click();
  await expect(status(page)).toHaveText(`Para entrar, abrí la página en ${env.origin}.`);
  expect(page.url()).toBe(address + '/');
});
