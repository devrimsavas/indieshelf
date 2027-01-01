// Opens the zip of a browser game and runs it on this computer. Nothing is uploaded: the files go from the zip
// into this browser's own storage, and the helper in live-game-worker.js hands them to the game from there.
window.liveGame = (() => {
  const PLACE = '/premieres/game/';
  const STORE = 'live-game';
  const TYPES = {
    html: 'text/html', htm: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', webmanifest: 'application/manifest+json', txt: 'text/plain', xml: 'text/xml',
    wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon',
    mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', mp4: 'video/mp4', webm: 'video/webm',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  };
  const typeOf = (name) => TYPES[name.split('.').pop().toLowerCase()] ?? 'application/octet-stream';
  const address = (path) => PLACE + path.split('/').map(encodeURIComponent).join('/');
  class Problem extends Error {} // its text is meant for the person

  /** The list at the end of a zip: which files are in it, and where. */
  async function contents(zip) {
    const from = Math.max(0, zip.size - 65_557); // the end mark, with the longest comment there can be
    const tail = new DataView(await zip.slice(from).arrayBuffer());
    let end = tail.byteLength - 22;
    while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Problem('This is not a zip file. Choose the zip with the web version of your game.');
    const [count, size, start] = [tail.getUint16(end + 10, true), tail.getUint32(end + 12, true), tail.getUint32(end + 16, true)];
    if (count === 0xffff || start === 0xffffffff) throw new Problem('This zip is too big for the browser.');
    const list = new DataView(await zip.slice(start, start + size).arrayBuffer());
    const files = [];
    for (let i = 0, at = 0; i < count; i++) {
      if (list.getUint32(at, true) !== 0x02014b50) throw new Problem('This zip is damaged. Make it again and try once more.');
      const [nameSize, extra, comment] = [28, 30, 32].map((o) => list.getUint16(at + o, true));
      const name = new TextDecoder().decode(new Uint8Array(list.buffer, at + 46, nameSize)).replaceAll('\\', '/');
      if (list.getUint16(at + 8, true) & 1) throw new Problem('This zip has a password. Make one without it.');
      if (!name.endsWith('/')) files.push({ name, method: list.getUint16(at + 10, true), size: list.getUint32(at + 20, true), at: list.getUint32(at + 42, true) });
      at += 46 + nameSize + extra + comment;
    }
    return files;
  }
  async function unpack(zip, file) {
    const head = new DataView(await zip.slice(file.at, file.at + 30).arrayBuffer());
    const start = file.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const packed = zip.slice(start, start + file.size);
    if (file.method === 0) return packed;
    if (file.method !== 8) throw new Problem('This zip was made in an unusual way. Make it with the normal zip of your computer.');
    return new Response(packed.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  }

  /** Puts a new game in place of the old one. Gives back its name, taken from its own page. */
  async function choose(zip, progress = () => {}) {
    const all = await contents(zip);
    const depth = (name) => name.split('/').length;
    const pages = all.filter((f) => /(^|\/)index\.html$/i.test(f.name) && !f.name.startsWith('__MACOSX/')).sort((a, b) => depth(a.name) - depth(b.name));
    if (!pages[0]) throw new Problem('There is no index.html in this zip, so it is not the web version of a game. The guide shows how to make one.');
    const root = pages[0].name.slice(0, -'index.html'.length);
    const files = all.filter((f) => f.name.startsWith(root) && !f.name.split('/').includes('..'));

    await caches.delete(STORE);
    const store = await caches.open(STORE);
    let done = 0, title = '';
    for (const file of files) {
      let name = file.name.slice(root.length);
      let blob = await unpack(zip, file);
      if (file === pages[0]) {
        name = 'index.html';
        title = new DOMParser().parseFromString(await blob.text(), 'text/html').title.trim();
        continue; // comes last, so half a game never looks like a whole one
      }
      const packed = /\.(gz|br)$/i.exec(name)?.[1].toLowerCase(); // Unity packs its files once more
      if (packed) {
        let open;
        try { open = new DecompressionStream(packed === 'gz' ? 'gzip' : 'brotli'); } catch { throw new Problem('This game is packed with Brotli, and your browser cannot open that. In Unity, set Compression Format to Gzip and build again.'); }
        blob = await new Response(blob.stream().pipeThrough(open)).blob();
      }
      await store.put(address(name), new Response(blob, { headers: { 'Content-Type': typeOf(packed ? name.slice(0, -3) : name) } }));
      progress(++done, files.length);
    }
    title = title.slice(0, 80);
    await store.put(address('index.html'), new Response(await unpack(zip, pages[0]), { headers: { 'Content-Type': 'text/html', 'X-Game-Title': encodeURIComponent(title) } }));
    return title;
  }
  /** The game from last time, if this browser still has it. */
  async function last() {
    const page = await (await caches.open(STORE)).match(address('index.html'));
    return page ? decodeURIComponent(page.headers.get('X-Game-Title') ?? '') || 'Your game' : null;
  }
  /** Takes the game out of this browser. The zip itself stays where it is. */
  const remove = () => caches.delete(STORE);
  async function open(frame) {
    const helper = await navigator.serviceWorker.register(`${PLACE}worker.js`);
    const worker = helper.installing ?? helper.waiting ?? helper.active;
    if (worker.state !== 'activated') await new Promise((ok) => worker.addEventListener('statechange', () => { if (worker.state === 'activated') ok(); }));
    frame.src = `${PLACE}index.html`;
  }
  return { choose, last, remove, open, Problem };
})();
