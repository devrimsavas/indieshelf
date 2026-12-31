// The words of every email the site sends. Each one is written once, and goes out as plain text and as simple HTML.
// No pictures: they send small new domains to the spam folder, and a sign-in link must arrive.
import type { Config } from './config.js';
import { copyrightLine } from './labels.js';
import type { Mail } from './mailer.js';

type Part = string | { button: string; href: string } | { link: string; href: string } | { quote: string };

const escape = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function write(config: Config, to: string, subject: string, parts: Part[], after: Part[] = []): Mail {
  const all: Part[] = [...parts, 'Devrim\nIndie Shelf', ...after];
  const text = all.map((p) => (typeof p === 'string' ? p : 'quote' in p ? `  ${p.quote}` : 'link' in p && p.href.endsWith(`://${p.link}`) ? p.href : `${'button' in p ? p.button : p.link}:\n${p.href}`)).join('\n\n');
  const html = all.map((p) => {
    if (typeof p === 'string') return `<p style="margin:0 0 18px">${escape(p).replace(/\n/g, '<br>')}</p>`;
    if ('quote' in p) return `<p style="margin:0 0 18px;padding:12px 16px;background:#e6dfcf;border-radius:8px"><strong>${escape(p.quote)}</strong></p>`;
    if ('link' in p) return `<p style="margin:0 0 18px"><a href="${escape(p.href)}" style="color:#1c2fd6">${escape(p.link)}</a></p>`;
    return `<p style="margin:0 0 22px"><a href="${escape(p.href)}" style="display:inline-block;padding:13px 22px;background:#ecb50c;color:#1a1c3a;border-radius:8px;font-weight:bold;text-decoration:none">${escape(p.button)}</a></p>`;
  }).join('\n');
  return {
    to, subject, text,
    html: `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#f3f0e9"><div style="max-width:520px;margin:0 auto;font:16px/1.6 Arial,Helvetica,sans-serif;color:#1a1c3a">\n${html}\n</div></body></html>`,
    ...(config.mailReplyTo ? { replyTo: config.mailReplyTo } : {}),
  };
}

/** Replies only reach someone if the site knows where to send them. */
const writeBack = (config: Config, why: string): Part =>
  config.mailReplyTo ? `${why} Reply to this email, it comes straight to me.` : { link: `${why} Write to me here`, href: `${config.appUrl}/feedback` };

/** `name` is null for someone who has no account yet. What they typed is not used: anyone can type any address, so it could be used to send a message to a stranger. */
export function signInMail(config: Config, to: string, link: string, name: string | null, draft: boolean): Mail {
  const hello = name && !/^developer\d+$/.test(name) ? `Hi ${name},` : 'Hi,';
  const welcome = name === null
    ? 'Welcome, and thank you for coming. Indie Shelf is a small free site I made so indie games don\'t get lost.'
    : 'Good to see you again.';
  return write(config, to, 'Your sign-in link for Indie Shelf', [
    hello,
    `${welcome} ${draft ? 'Your game is waiting: sign in and it goes on the shelf.' : 'Here is your way in:'}`,
    { button: 'Sign in to Indie Shelf', href: link },
    'The link works once, for 15 minutes. If you did not ask for it, just ignore this email.',
    writeBack(config, 'Want to tell me something?'),
  ]);
}

export interface ShelvedGame { email: string; creator: string; title: string; slug: string; release_date: string | null; created_at: string; rights: string | null; rights_holder: string | null }

/** Sent once per game, when its first picture is approved. */
export function onTheShelfMail(config: Config, g: ShelvedGame): Mail {
  const page = `${config.appUrl}/games/${encodeURIComponent(g.slug)}`;
  return write(config, g.email, `${g.title} is on the shelf`, [
    `Hi ${g.creator},`,
    `The picture of ${g.title} is approved, and your game now has its own place on Indie Shelf. Thank you for sharing it.`,
    { button: 'See your game', href: page },
    'Your game is yours. Listing it here changes nothing about that. This is the line on its page, and you can use it in the game too:',
    { quote: copyrightLine((g.release_date ?? g.created_at).slice(0, 4), g.rights_holder ?? g.creator, g.rights) },
    { link: 'How to protect your game', href: `${config.appUrl}/protect-your-game` },
    { link: 'See how often its page is opened (only you can)', href: `${page}/visits` },
    'You can change, hide or delete the game whenever you want.',
    writeBack(config, 'Is something wrong or missing?'),
  ]);
}

/** News from the admin. An address on its own line becomes a link. `key` is for the link that stops the news, null in a letter to one person. */
export function letterMail(config: Config, to: { email: string; name: string }, letter: { subject: string; body: string }, key: string | null): Mail {
  const hello = /^developer\d+$/.test(to.name) ? 'Hi,' : `Hi ${to.name},`;
  const parts = letter.body.split(/\n{2,}/).flatMap((block): Part[] => {
    const out: Part[] = [];
    let lines: string[] = [];
    const flush = (): void => { if (lines.length) out.push(lines.join('\n')); lines = []; };
    for (const line of block.split('\n')) {
      if (/^https?:\/\/\S+$/.test(line.trim())) { flush(); out.push({ link: line.trim().replace(/^https?:\/\//, ''), href: line.trim() }); } else if (line.trim()) lines.push(line);
    }
    flush();
    return out;
  });
  const stop = `${config.appUrl}/news/stop?key=${key}`;
  const mail = write(config, to.email, letter.subject, [hello, ...parts, writeBack(config, 'Want to answer?')], key ? ['You get this because you are a member of Indie Shelf.', { link: 'Stop these emails', href: stop }] : []);
  return key ? { ...mail, headers: { 'List-Unsubscribe': `<${stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : mail;
}
