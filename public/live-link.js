// What the premiere pages share: the open line to the site, and drawing the list of times.
window.liveLink = (() => {
  const root = document.getElementById('live');
  const isHost = root.dataset.page === 'host', base = root.dataset.base;
  // A browser is one person, so whoever booked yesterday is known today. The key proves it and stays between this browser and the site.
  // A creator is known by their account instead.
  const storage = 'live-key';
  const makeKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  let key = makeKey();
  try { key = localStorage.getItem(storage) || key; localStorage.setItem(storage, key); } catch { /* storage is off: a reload makes a new person */ }

  let me = '';
  let clock = 0; // how far the site's clock is ahead of this one
  // The line opens when every script of the page is ready. Earlier, and the first messages come while nobody listens yet.
  const listeners = [];
  const on = (event, run) => listeners.push([event, run]);
  document.addEventListener('DOMContentLoaded', () => {
    const line = new EventSource(`${base}/events${isHost ? '' : `?key=${key}`}`);
    for (const [event, run] of listeners) line.addEventListener(event, (e) => run(JSON.parse(e.data)));
    line.addEventListener('moved', () => { line.close(); say('You opened this page a second time. That one works, this one has stopped.'); });
    line.addEventListener('error', () => { if (line.readyState === EventSource.CLOSED) say('This premiere is full right now, or the site cannot be reached. Reload the page in a moment.'); });
  });
  on('hello', (d) => { me = d.id; });

  const post = (path, body) => fetch(`${base}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, ...body }) });
  const message = document.getElementById('message');
  const say = (text) => { message.textContent = text; message.dataset.state = text ? 'bad' : ''; };
  /** Asks the site to do something, and shows why if it does not want to. */
  const act = async (what, body = {}) => {
    say('');
    try {
      const res = await post(`do/${what}`, body);
      if (!res.ok) say((await res.json().catch(() => ({}))).error || 'That did not work. Reload the page and try again.');
      return res.ok;
    } catch { say('No connection to the site.'); return false; }
  };
  const signal = (to, data) => { void post('signal', { from: me, to, data }); };
  const pass = async () => (await post('pass', { from: me })).json();

  const hour = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const seconds = (until) => Math.max(0, Math.ceil((until - Date.now() - clock) / 1000));
  const left = (until) => { const s = seconds(until); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const node = (tag, text, className) => { const n = document.createElement(tag); n.textContent = text; if (className) n.className = className; return n; };
  // A sign and a word for every state, so nothing depends on colour.
  const STATES = { booked: 'Booked', called: '\u2691 Next', playing: '\u25B6 Playing', played: '\u2713 Played', left: '\u2715 Left', missed: '\u2013 Did not come', free: 'Free' };
  /** The list of times. "button" may add what somebody can press on a line. */
  const drawPlaces = (show, button = () => null) => {
    clock = show.now - Date.now();
    document.getElementById('places').replaceChildren(...show.places.map((p, i) => {
      const li = node('li', '');
      li.dataset.state = p.state;
      if (p.yours) li.dataset.yours = '';
      li.append(node('time', hour(p.at)), node('b', p.yours ? `${p.name} (you)` : p.name), button(p, i) ?? node('span', p.state === 'playing' && show.away ? '\u2715 Gone' : STATES[p.state]));
      return li;
    }));
  };
  return { on, act, say, signal, pass, hour, left, seconds, node, drawPlaces };
})();
