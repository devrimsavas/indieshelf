import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Show, WAIT_MS } from '../src/live.js';
import { startSite } from './helpers.js';

const KEY = (n: number): string => String(n).repeat(32);
const MIN = 60_000;

function planned(minutes = 10) {
  const clock = { now: 1_000_000 };
  const show = new Show({ title: 'Tin Harbor', note: '', minutes, startsAt: clock.now + 5 * MIN }, () => clock.now);
  const wait = (ms: number): boolean => { clock.now += ms; return show.tick(); };
  const states = (): string => show.places.map((p) => p.state).join(' ');
  return { clock, show, wait, states };
}

it('hides the premiere from everybody but the admin, and mentions it nowhere', async (t) => {
  const site = await startSite(t);
  const [guest, member, admin] = [site.visitor(), site.visitor(), site.visitor()];
  await member.signIn('someone@example.com', 'somebody');
  await admin.signIn('boss@example.com', 'the_admin');
  for (const who of [guest, member]) {
    for (const path of ['/xxdd', '/xxdd/host', `/xxdd/events?key=${KEY(1)}`, '/xxdd/game/worker.js']) {
      const page = await who.get(path);
      assert.equal(page.status, 404);
      assert.match(page.body, /Page not found/);
    }
    assert.equal((await who.post('/xxdd/do/take', { key: KEY(1) })).status, 404);
  }
  assert.equal((await admin.get('/xxdd')).status, 200);
  assert.equal((await admin.get('/xxdd/host')).status, 200);
  assert.match((await admin.get('/xxdd/game/worker.js')).headers.get('content-type')!, /javascript/);
  for (const path of ['/', '/games', '/admin']) assert.doesNotMatch((await admin.get(path)).body, /xxdd|premiere/i);
  for (const path of ['/robots.txt', '/sitemap.xml']) assert.doesNotMatch((await guest.get(path)).body, /xxdd/);
});

it('lets only the creator page run the premiere', async (t) => {
  const site = await startSite(t);
  const admin = site.visitor();
  await admin.signIn('boss@example.com', 'the_admin');
  const post = (what: string, body: object) => fetch(`${site.base}/xxdd/do/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: `shelf_session=${admin.cookie}` }, body: JSON.stringify(body) });
  const plan = { title: 'Tin Harbor', minutes: '5', startsAt: Date.now() };
  assert.equal((await post('prepare', { ...plan, key: KEY(1) })).status, 404); // no creator page is open
  const stop = new AbortController();
  const line = await fetch(`${site.base}/xxdd/events?host=1&key=${KEY(1)}`, { headers: { cookie: `shelf_session=${admin.cookie}` }, signal: stop.signal });
  const reader = line.body!.getReader();
  await reader.read();
  assert.equal((await post('prepare', { ...plan, key: KEY(2) })).status, 404);
  assert.equal((await post('prepare', { ...plan, title: ' ', key: KEY(1) })).status, 409);
  assert.equal((await post('prepare', { ...plan, key: KEY(1) })).status, 204);
  assert.equal((await post('take', { place: 0, name: 'Mia', key: KEY(2) })).status, 204);
  assert.equal((await post('constructor', { key: KEY(1) })).status, 404);
  let seen = '';
  while (!seen.includes('Mia')) seen += new TextDecoder().decode((await reader.read()).value);
  assert.ok(!seen.includes(KEY(2)), 'nobody learns the key of somebody else');
  stop.abort();
});

it('gives each place to one person, and one place to each person', () => {
  const { show } = planned();
  assert.equal(show.take(1, 'Mia', KEY(1)), null);
  assert.match(show.take(1, 'Tom', KEY(2))!, /faster/);
  assert.match(show.take(2, 'Mia', KEY(1))!, /already/);
  assert.match(show.take(2, '', KEY(2))!, /name/);
  assert.ok(show.take(9, 'Tom', KEY(2)));
  show.leave(KEY(1));
  assert.equal(show.take(1, 'Tom', KEY(2)), null);
});

it('calls the players one after another and ends a turn on time', () => {
  const { show, wait, states } = planned(5);
  show.take(0, 'Mia', KEY(1));
  show.take(2, 'Tom', KEY(2));
  assert.equal(show.begin(KEY(1)), false); // not live yet
  show.goLive();
  assert.equal(show.begin(KEY(2)), false); // not his turn
  assert.equal(show.playerKey, null);
  assert.equal(show.begin(KEY(1)), true);
  assert.equal(show.playerKey, KEY(1));
  assert.equal(wait(5 * MIN - 1), false);
  assert.equal(wait(1), true);
  assert.equal(states(), 'played free called free free free');
  assert.equal(show.playerKey, null);
  wait(5 * MIN + WAIT_MS - 1); // Tom is called early, but keeps his place until 2 minutes after his own time
  assert.equal(states(), 'played free called free free free');
  wait(1);
  assert.equal(states(), 'played free missed free free free');
  show.take(4, 'Kenji', KEY(3)); // nobody was waiting, so it is his turn at once
  assert.equal(show.begin(KEY(3)), true);
  show.leave(KEY(3));
  assert.equal(states(), 'played free missed free played free');
});

it('stops the clock while the picture is gone', () => {
  const { show, wait } = planned(5);
  show.take(0, 'Mia', KEY(1));
  show.goLive();
  show.begin(KEY(1));
  wait(MIN);
  show.picture = false;
  for (let i = 0; i < 20; i++) assert.equal(wait(MIN), false);
  show.goLive();
  assert.equal(wait(4 * MIN - 1), false);
  assert.equal(wait(1), true);
  show.stop();
  assert.equal(show.phase, 'over');
  assert.ok(show.take(3, 'Tom', KEY(2)));
});
