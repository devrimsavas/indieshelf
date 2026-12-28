import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import type { Mail } from '../src/mailer.js';
import { PictureStore } from '../src/pictures.js';
import { createServer } from '../src/server.js';

export function testDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'indieshelf-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A running copy of the site with an empty database and a mailbox instead of real email. */
export async function startSite(t: TestContext, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'indieshelf-'));
  const db = openDb(dir);
  const mails: Mail[] = [];
  const pictures = new PictureStore(dir);
  const site = { db, mails, pictures, mailFails: false };
  const app = createServer(db, loadConfig({ ADMIN_EMAIL: 'boss@example.com', ...env }), async (mail) => {
    if (site.mailFails) throw new Error('mail is down');
    mails.push(mail);
  }, pictures);
  const server = app.listen(0);
  await new Promise((ok) => server.once('listening', ok));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  return Object.assign(site, { base, visitor: () => new Visitor(base, mails) });
}

/** A browser for tests: remembers its cookie and does not follow redirects. */
export class Visitor {
  jar = new Map<string, string>();
  get cookie(): string { return this.jar.get('shelf_session') ?? ''; }
  constructor(private base: string, private mails: Mail[]) {}

  private async send(path: string, init: RequestInit) {
    const res = await fetch(this.base + path, { redirect: 'manual', ...init, headers: { cookie: [...this.jar].map((c) => c.join('=')).join('; '), ...init.headers } });
    for (const set of res.headers.getSetCookie()) {
      const [name, value] = set.split(';')[0]!.split('=') as [string, string];
      this.jar.set(name, value);
    }
    return { status: res.status, headers: res.headers, location: res.headers.get('location'), body: await res.text() };
  }
  get(path: string) { return this.send(path, {}); }
  post(path: string, form: Record<string, string> | FormData = {}, headers: Record<string, string> = {}) {
    return this.send(path, { method: 'POST', body: form instanceof FormData ? form : new URLSearchParams(form), headers });
  }
  lastToken(): string { return this.mails.at(-1)!.text.match(/token=(\S+)/)![1]!; }
  async signIn(email: string, name = '') {
    const asked = await this.post('/login', { email, name });
    if (asked.status !== 200) throw new Error(`login answered ${asked.status}`);
    return this.post('/login/verify', { token: this.lastToken() });
  }
}
