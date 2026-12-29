import assert from 'node:assert/strict';
import { it } from 'node:test';
import { loadConfig } from '../src/config.js';
import { startSite } from './helpers.js';

it('creates an account with the chosen name and signs in', async (t) => {
  const site = await startSite(t);
  const me = site.visitor();
  const done = await me.signIn('Devrim@Example.com', 'devrim');
  assert.equal(done.location, '/account');
  assert.match(done.headers.getSetCookie()[0]!, /HttpOnly; SameSite=Lax/);
  assert.match((await me.get('/account')).body, /devrim@example\.com/);
  assert.equal((await me.get('/login')).location, '/account');
});

it('makes up a name when the field is empty, and keeps the account next time', async (t) => {
  const site = await startSite(t);
  await site.visitor().signIn('a@example.com');
  assert.equal((await site.visitor().signIn('a@example.com')).location, '/');
  const names = site.db.prepare('SELECT name FROM users').pluck().all() as string[];
  assert.equal(names.length, 1);
  assert.match(names[0]!, /^developer\d{6}$/);
});

it('refuses a taken name with suggestions, also for the owner\'s email', async (t) => {
  const site = await startSite(t);
  await site.visitor().signIn('a@example.com', 'devrim');
  const other = await site.visitor().post('/login', { email: 'b@example.com', name: 'DEVRIM' });
  const owner = await site.visitor().post('/login', { email: 'a@example.com', name: 'DEVRIM' });
  assert.equal(other.status, 400);
  assert.match(other.body, /DEVRIM_x/);
  assert.equal(owner.status, 400); // the same answer, so nobody learns whose email it is
  assert.equal(site.mails.length, 1);
});

it('gives another name if the chosen one was taken before the link was used', async (t) => {
  const site = await startSite(t);
  const slow = site.visitor();
  await slow.post('/login', { email: 'slow@example.com', name: 'devrim' });
  const token = slow.lastToken();
  await site.visitor().signIn('fast@example.com', 'devrim');
  assert.equal((await slow.post('/login/verify', { token })).status, 303);
  assert.match(site.db.prepare("SELECT name FROM users WHERE email = 'slow@example.com'").pluck().get() as string, /^developer/);
});

it('opening the link does not use it up, pressing the button does', async (t) => {
  const site = await startSite(t);
  const me = site.visitor();
  await me.post('/login', { email: 'a@example.com' });
  const token = me.lastToken();
  for (let i = 0; i < 2; i++) assert.equal((await me.get(`/login/verify?token=${token}`)).status, 200);
  assert.equal((await me.post('/login/verify', { token })).status, 303);
  assert.equal((await site.visitor().post('/login/verify', { token })).status, 400);
  assert.equal((await me.get(`/login/verify?token=${token}`)).status, 400);
});

it('refuses an old or made-up link', async (t) => {
  const site = await startSite(t);
  const me = site.visitor();
  await me.post('/login', { email: 'a@example.com' });
  site.db.prepare("UPDATE login_tokens SET expires_at = '2020-01-01T00:00:00.000Z'").run();
  assert.equal((await me.post('/login/verify', { token: me.lastToken() })).status, 400);
  assert.equal((await me.post('/login/verify', { token: 'made-up' })).status, 400);
  assert.equal(me.cookie, '');
});

it('stores no secret that could be used to sign in', async (t) => {
  const site = await startSite(t);
  const me = site.visitor();
  await me.signIn('a@example.com');
  const stored = JSON.stringify([site.db.prepare('SELECT * FROM login_tokens').all(), site.db.prepare('SELECT * FROM sessions').all()]);
  assert.ok(!stored.includes(me.lastToken()));
  assert.ok(!stored.includes(me.cookie));
});

it('only the admin email becomes admin', async (t) => {
  const site = await startSite(t);
  await site.visitor().signIn('boss@example.com');
  await site.visitor().signIn('a@example.com');
  assert.deepEqual(site.db.prepare('SELECT role FROM users ORDER BY id').pluck().all(), ['admin', 'user']);
});

it('signs a blocked user out and lets them no longer in', async (t) => {
  const site = await startSite(t);
  const me = site.visitor();
  await me.signIn('a@example.com');
  site.db.prepare("UPDATE users SET blocked_at = '2026-12-28'").run();
  assert.equal((await me.get('/account')).location, '/login');
  assert.equal((await me.post('/login', { email: 'a@example.com' })).status, 200);
  assert.equal(site.mails.length, 1);
});

it('signs out', async (t) => {
  const site = await startSite(t);
  const me = site.visitor();
  await me.signIn('a@example.com');
  const old = me.cookie;
  await me.post('/logout');
  me.jar.set('shelf_session', old); // the session is gone on the server, not only in the browser
  assert.equal((await me.get('/account')).location, '/login');
});

it('changes the name, also to another spelling of the same name', async (t) => {
  const site = await startSite(t);
  const me = site.visitor();
  await site.visitor().signIn('b@example.com', 'mudlark');
  await me.signIn('a@example.com', 'devrim');
  assert.equal((await me.post('/account/name', { name: 'Devrim' })).status, 200);
  assert.equal((await me.post('/account/name', { name: 'Mudlark' })).status, 400);
  assert.equal(site.db.prepare("SELECT name FROM users WHERE email = 'a@example.com'").pluck().get(), 'Devrim');
});

it('deletes the account only after the box is ticked', async (t) => {
  const site = await startSite(t);
  const me = site.visitor();
  await me.signIn('a@example.com');
  assert.equal((await me.post('/account/delete')).status, 400);
  assert.equal((await me.post('/account/delete', { confirm: 'yes' })).status, 200);
  assert.equal(site.db.prepare('SELECT count(*) FROM users').pluck().get(), 0);
  assert.equal(site.db.prepare('SELECT count(*) FROM login_tokens').pluck().get(), 0);
});

it('refuses forms sent by another website', async (t) => {
  const site = await startSite(t);
  assert.equal((await site.visitor().post('/login', { email: 'a@example.com' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await site.visitor().post('/login', { email: 'a@example.com' }, { origin: 'null' })).status, 403);
  assert.equal((await site.visitor().post('/login', { email: 'a@example.com' }, { origin: site.base })).status, 200);
});

it('sends at most three links to one address in 15 minutes', async (t) => {
  const site = await startSite(t);
  const answers = [];
  for (let i = 0; i < 4; i++) answers.push((await site.visitor().post('/login', { email: 'a@example.com' })).status);
  assert.deepEqual(answers, [200, 200, 200, 429]);
  assert.equal(site.mails.length, 3);
});

it('says so when the email could not be sent', async (t) => {
  t.mock.method(console, 'error', () => {});
  const site = await startSite(t);
  site.mailFails = true;
  assert.equal((await site.visitor().post('/login', { email: 'a@example.com' })).status, 502);
});

it('shows typed text as text, never as HTML', async (t) => {
  const site = await startSite(t);
  const page = await site.visitor().post('/login', { email: '"><script>x</script>', name: '<img src=x>' });
  assert.equal(page.status, 400);
  assert.ok(!page.body.includes('<script>x') && !page.body.includes('<img src=x>'));
});

it('will not start in production without a mail key', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /RESEND_API_KEY/);
});

it('answers unknown addresses with a page', async (t) => {
  const site = await startSite(t);
  assert.equal((await site.visitor().get('/nothing-here')).status, 404);
});

it('tells people what is kept about them, before they sign in', async (t) => {
  const s = await startSite(t);
  const guest = s.visitor();
  assert.match((await guest.get('/login')).body, /href="\/privacy"/);
  assert.equal((await guest.get('/privacy')).status, 200);
});

it('shows the admin who joined, who asked for a link and whose email failed', async (t) => {
  const s = await startSite(t);
  const [admin, member, stranger] = [s.visitor(), s.visitor(), s.visitor()];
  await admin.signIn('boss@example.com', 'the_boss');
  await member.signIn('a@example.com', 'mudlark');
  await stranger.post('/login', { email: 'late@example.com', name: '' });
  await stranger.post('/login', { email: 'late@example.com', name: '' });
  s.mailFails = true;
  await stranger.post('/login', { email: 'lost@example.com', name: '' });
  const page = (await admin.get('/admin?tab=members')).body;
  assert.match(page, /Members \(2\)/);
  assert.match(page, /mudlark[\s\S]*mailto:a@example\.com/);
  assert.match(page, /<td>late@example\.com<\/td><td>Never got in<\/td><td>[^<]+<\/td><td>2<\/td><td>Yes/);
  assert.match(page, /<td>lost@example\.com<\/td><td>Never got in<\/td><td>[^<]+<\/td><td>1<\/td><td>No, it failed/);
  assert.equal((await member.get('/admin?tab=members')).status, 401);
  await member.post('/account/delete', { confirm: 'yes' });
  assert.ok(!(await admin.get('/admin?tab=members')).body.includes('a@example.com'));
});

it('lets the admin in at /admin with a password, without any email', async (t) => {
  const s = await startSite(t, { ADMIN_PASSWORD: 'a long password' });
  const [v, member] = [s.visitor(), s.visitor()];
  const right = { email: 'Boss@example.com', password: 'a long password' };
  assert.match((await v.get('/admin')).body, /type="password"/);
  assert.equal((await v.post('/admin/login', { ...right, password: 'wrong' })).status, 401);
  assert.equal((await v.post('/admin/login', { ...right, email: 'a@example.com' })).status, 401);
  s.mailFails = true;
  assert.equal((await v.post('/admin/login', right)).location, '/admin');
  assert.match((await v.get('/admin')).body, /Pictures \(0\)/);
  s.mailFails = false;
  await member.signIn('a@example.com', 'mudlark'); // signed in as somebody else first
  assert.equal((await member.post('/admin/login', right)).location, '/admin');
  assert.equal((await member.get('/admin')).status, 200);
  for (let n = 0; n < 10; n++) await v.post('/admin/login', { ...right, password: 'wrong' });
  assert.equal((await v.post('/admin/login', right)).status, 429);
});

it('has no admin password unless one is set, and refuses a short one', async (t) => {
  const s = await startSite(t);
  assert.match((await s.visitor().get('/admin')).body, /No admin password is set/);
  assert.equal((await s.visitor().post('/admin/login', { email: 'boss@example.com', password: '' })).status, 401);
  assert.throws(() => loadConfig({ ADMIN_PASSWORD: 'short' }), /ADMIN_PASSWORD/);
});

it('counts visits only where a counter is set, and never for the admin or on private pages', async (t) => {
  const site = await startSite(t, { GOATCOUNTER_URL: 'https://name.goatcounter.com/count' });
  const [guest, admin] = [site.visitor(), site.visitor()];
  await admin.signIn('boss@example.com', 'the_boss');
  const counted = async (who: typeof guest, page: string) => (await who.get(page)).body.includes('/assets/visits.js');
  assert.ok(await counted(guest, '/'));
  assert.ok(!await counted(admin, '/'));
  for (const page of ['/admin', '/login/verify?token=x']) assert.ok(!await counted(guest, page), page);
  assert.match((await guest.get('/')).headers.get('content-security-policy')!, /connect-src 'self' https:\/\/name\.goatcounter\.com;/);
  const uncounted = await startSite(t);
  assert.ok(!(await uncounted.visitor().get('/')).body.includes('/assets/visits.js'));
});
