// What search engines and link previews need: the list of pages, what to leave alone, and a description for each page.
import { Router } from 'express';
import type { Config } from '../config.js';
import type { DB } from '../db.js';

const PAGES: Record<string, string> = {
  '/': '',
  '/games': 'Every game on Indie Shelf. Search by name, creator, genre, platform, engine or how long one session takes.',
  '/in-development': 'Indie games that are still being made, with a picture and the planned release. Found one you like? Save it and come back later.',
  '/premieres': 'Play indie games live from their creator\'s own computer, at a time you book. In the browser, without a download or an account.',
  '/premieres/guide': 'How to get the web version of your game ready for a premiere, in Unity, Godot, GameMaker, Construct, RPG Maker and other engines.',
  '/testers': 'Indie games that need someone to try them. Pick one, play it, and tell the person who made it how it went. No account needed.',
  '/groups': 'Facebook and Instagram groups for people who make and play indie games.',
  '/why': 'Why Indie Shelf exists: indie games disappear from social feeds in a day or two. No comments, no ratings, no rankings.',
  '/protect-your-game': 'A short guide for indie developers: what copyright covers in a game, what to write and keep, and where to report a copy on Steam, itch.io and other stores.',
  '/privacy': 'What Indie Shelf keeps about you, and what it does not.',
};
const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function searchEngineRoutes(db: DB, config: Config): Router {
  const router = Router();

  router.get('/robots.txt', (_req, res) => {
    const closed = ['/admin', '/account', '/tested', '/shelf', '/login', '/premieres/host'].map((p) => `Disallow: ${p}`).join('\n');
    res.type('text/plain').send(`User-agent: *\n${closed}\n\nSitemap: ${config.appUrl}/sitemap.xml\n`);
  });

  router.get('/sitemap.xml', (_req, res) => {
    const games = db.prepare('SELECT slug, updated_at FROM public_games ORDER BY id DESC LIMIT 40000').all() as { slug: string; updated_at: string }[];
    const urls = [
      ...Object.keys(PAGES).map((page) => `<url><loc>${xml(config.appUrl + page)}</loc></url>`),
      ...games.map((g) => `<url><loc>${xml(`${config.appUrl}/games/${encodeURIComponent(g.slug)}`)}</loc><lastmod>${g.updated_at.slice(0, 10)}</lastmod></url>`),
    ];
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
  });

  // The front page and the game pages set their own.
  router.use((req, res, next) => {
    const description = PAGES[req.path];
    if (description) Object.assign(res.locals, { description, pageUrl: config.appUrl + req.path, shareImage: `${config.appUrl}/assets/share.jpg` });
    next();
  });
  return router;
}
