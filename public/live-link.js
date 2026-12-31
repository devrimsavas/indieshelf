// What both premiere pages share: the open line to the server, and drawing the list of places.
// The picture and the keys go straight from browser to browser. A video server will take that over
// when visitors come from outside, so everything about the connection stays in this file.
window.liveLink = (() => {
  const isHost = document.getElementById('live').dataset.page === 'host';
  // A tab is one person. The key proves it, so it stays between this tab and the server.
  const storage = isHost ? 'live-host-key' : 'live-key';
  const makeKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  let key = makeKey();
  try { key = sessionStorage.getItem(storage) || key; sessionStorage.setItem(storage, key); } catch { /* storage is off: a reload makes a new person */ }

  let me = '';
  let clock = 0; // how far the server's clock is ahead of this one
  const line = new EventSource(`/xxdd/events?key=${key}${isHost ? '&host=1' : ''}`);
  const on = (event, run) => line.addEventListener(event, (e) => run(JSON.parse(e.data)));
  on('hello', (d) => { me = d.id; });

  const post = (path, body) => fetch(`/xxdd/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, ...body }) });
  const message = document.getElementById('message');
  const say = (text) => { message.textContent = text; message.dataset.state = text ? 'bad' : ''; };
  /** Asks the server to do something, and shows why if it does not want to. */
  const act = async (what, body = {}) => {
    say('');
    try {
      const res = await post(`do/${what}`, body);
      if (!res.ok) say((await res.json().catch(() => ({}))).error || 'That did not work. Reload the page and try again.');
      return res.ok;
    } catch { say('No connection to the site.'); return false; }
  };
  const signal = (to, data) => { void post('signal', { from: me, to, data }); };

  const hour = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const left = (until) => { const s = Math.max(0, Math.ceil((until - Date.now() - clock) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const node = (tag, text, className) => { const n = document.createElement(tag); n.textContent = text; if (className) n.className = className; return n; };
  // A sign and a word for every state, so nothing depends on colour.
  const STATES = { booked: 'Booked', called: '\u2691 Next', playing: '\u25B6 Playing', played: '\u2713 Played', missed: '\u2013 Not here', free: 'Free' };
  /** The list of places. "button" may add what somebody can press on a line. */
  const drawPlaces = (show, button = () => null) => {
    clock = show.now - Date.now();
    document.getElementById('places').replaceChildren(...show.places.map((p, i) => {
      const li = node('li', '');
      li.dataset.state = p.state;
      if (p.yours) li.dataset.yours = '';
      li.append(node('time', hour(p.at)), node('b', p.yours ? `${p.name} (you)` : p.name), button(p, i) ?? node('span', STATES[p.state]));
      return li;
    }));
  };
  return { on, act, say, signal, hour, left, node, drawPlaces, line };
})();
