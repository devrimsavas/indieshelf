import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { LETTERS_PER_DAY, letterPost } from '../src/letters.js';
import { loadConfig } from '../src/config.js';
import { startSite } from './helpers.js';

async function withMembers(t: TestContext) {
  const site = await startSite(t);
  const [admin, mia, tom] = [site.visitor(), site.visitor(), site.visitor()];
  await admin.signIn('boss@example.com', 'the_admin');
  await mia.signIn('mia@example.com', 'mudlark');
  await tom.signIn('tom@example.com', 'tom_the_dev');
  site.mails.length = 0;
  const settled = async (n: number) => { for (let i = 0; i < 100 && site.mails.length < n; i++) await new Promise((ok) => setTimeout(ok, 10)); await new Promise((ok) => setTimeout(ok, 30)); };
  return Object.assign(site, { admin, mia, tom, settled });
}
const NEWS = { subject: 'What is new', body: 'There are tags now.\r\n\r\nSee them here:\r\nhttps://indieshelf.no/games\r\n\r\n<b>Bye</b>' };

it('shows a letter first, and sends it to every member only then', async (t) => {
  const s = await withMembers(t);
  for (const who of [s.mia, s.visitor()]) assert.equal((await who.post('/admin/letters/send', NEWS)).status, 404);
  const looked = await s.admin.post('/admin/letters/check', NEWS);
  assert.match(looked.body, /Send to all 2 members/);
  assert.match((await s.admin.post('/admin/letters/check', { ...NEWS, body: ' ' })).body, /Write a subject and a message/);
  assert.equal(s.mails.length, 0);
  await s.admin.post('/admin/letters/test', NEWS);
  assert.deepEqual(s.mails.map((m) => m.to), ['boss@example.com']);
  s.mails.length = 0;

  assert.equal((await s.admin.post('/admin/letters/send', NEWS)).location, '/admin?tab=letters&sent=1');
  assert.equal((await s.admin.post('/admin/letters/send', NEWS)).status, 409); // pressed twice
  await s.settled(2);
  assert.deepEqual(s.mails.map((m) => m.to).sort(), ['mia@example.com', 'tom@example.com']);
  const mail = s.mails.find((m) => m.to.startsWith('mia'))!;
  assert.match(mail.text, /^Hi mudlark,\n\nThere are tags now\.\n\nSee them here:/);
  assert.match(mail.html!, /<a href="https:\/\/indieshelf\.no\/games"/);
  assert.doesNotMatch(mail.html!, /<b>Bye/);
  assert.match((await s.admin.get('/admin?tab=letters')).body, /To all members[^<]*2 sent\./);
});

it('stops the news with one link, without signing in, and only for that person', async (t) => {
  const s = await withMembers(t);
  await s.admin.post('/admin/letters/send', NEWS);
  await s.settled(2);
  const mail = s.mails.find((m) => m.to.startsWith('mia'))!;
  const link = new URL(mail.text.match(/https?:\S+\/news\/stop\?key=\w+/)![0]);
  assert.equal(mail.headers!['List-Unsubscribe'], `<${link.href}>`);
  assert.notEqual(s.mails.find((m) => m.to.startsWith('tom'))!.headers!['List-Unsubscribe'], `<${link.href}>`);
  const [path, guest] = [link.pathname + link.search, s.visitor()];
  await guest.get(path); // only looking changes nothing
  assert.match((await s.admin.get('/admin?tab=letters')).body, /All members \(2\)/);
  assert.match((await guest.post(path, { 'List-Unsubscribe': 'One-Click' })).body, /No more news/);
  assert.equal((await guest.post('/news/stop?key=wrong')).status, 404);
  assert.equal((await guest.post('/news/stop')).status, 404);
  s.mails.length = 0;
  await s.admin.post('/admin/letters/send', { ...NEWS, subject: 'More news' });
  await s.settled(1);
  assert.deepEqual(s.mails.map((m) => m.to), ['tom@example.com']);
  // A letter about her own game still reaches her, and she can turn the news on again.
  const id = String(s.db.prepare("SELECT id FROM users WHERE email = 'mia@example.com'").pluck().get());
  await s.admin.post('/admin/letters/send', { subject: 'Your game', body: 'One link is broken.', to: id });
  await s.settled(2);
  assert.equal(s.mails[1]!.to, 'mia@example.com');
  assert.doesNotMatch(s.mails[1]!.text, /Stop these/);
  assert.match((await s.mia.get('/account')).body, /Send me the news/);
  await s.mia.post('/account/news', { news: 'on' });
  assert.match((await s.admin.get('/admin?tab=letters')).body, /All members \(2\)/);
});

it('leaves room for sign-in links, tries again after a failure, and never sends twice', async (t) => {
  const s = await startSite(t);
  const add = s.db.prepare("INSERT INTO users (email, name, name_key, slug, created_at) VALUES (?, ?, ?, ?, '2026-12-31')");
  for (let i = 0; i < LETTERS_PER_DAY + 5; i++) add.run(`m${i}@example.com`, `member${i}`, `member${i}`, `member${i}`);
  s.db.prepare("INSERT INTO letters (id, subject, body, created_at) VALUES (1, 'News', 'Hello', '2026-12-31')").run();
  s.db.prepare('INSERT INTO letter_mails (letter_id, user_id) SELECT 1, id FROM users').run();
  const sent: string[] = [];
  let broken = true;
  const post = letterPost(s.db, loadConfig({}), async (m) => { if (broken && m.to === 'm3@example.com') throw new Error('mail is down'); sent.push(m.to); }, 0);
  await Promise.all([post(), post()]);
  assert.equal(sent.length, LETTERS_PER_DAY);
  broken = false;
  await post();
  assert.equal(sent.length, LETTERS_PER_DAY); // enough for today
  s.db.prepare("UPDATE letter_mails SET sent_at = '2026-12-01' WHERE sent_at IS NOT NULL").run(); // the next day
  await post();
  assert.equal(sent.length, LETTERS_PER_DAY + 5);
  assert.equal(new Set(sent).size, sent.length);
});
