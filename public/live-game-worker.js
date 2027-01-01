// Hands the creator's own game to its frame, from this browser's storage. See live-game.js.
const PLACE = '/premieres/game/';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || !url.pathname.startsWith(PLACE)) return; // everything else goes its normal way
  event.respondWith((async () => {
    const path = url.pathname === PLACE ? `${PLACE}index.html` : url.pathname;
    const found = await (await caches.open('live-game')).match(path);
    if (!found) return new Response('This file is not in the game.', { status: 404 });
    // Sound and film are asked for in pieces.
    const part = /^bytes=(\d+)-(\d*)$/.exec(event.request.headers.get('range') ?? '');
    if (!part) return found;
    const blob = await found.blob();
    const from = Number(part[1]), to = Math.min(part[2] ? Number(part[2]) : Infinity, blob.size - 1);
    if (from > to) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${blob.size}` } });
    return new Response(blob.slice(from, to + 1), { status: 206, headers: { 'Content-Type': found.headers.get('Content-Type'), 'Content-Range': `bytes ${from}-${to}/${blob.size}`, 'Accept-Ranges': 'bytes' } });
  })());
});
