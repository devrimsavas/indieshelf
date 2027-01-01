// Talks to Premiere Helper, a small program on the creator's own computer (its code is in the folder "helper").
// It gives the player's mouse and keys to a Windows game. The line stays inside this computer.
window.liveWindows = (() => {
  const ADDRESS = 'ws://127.0.0.1:47811';
  const NOTHING = { connected: false, game: '', front: false, open: false, reaches: false, looks: false };
  let line = null, wanted = false, state = NOTHING, timer = null, changed = () => {};
  const set = (next) => { state = next; changed(state); };

  function connect() {
    clearTimeout(timer);
    if (!wanted || line) return;
    const mine = line = new WebSocket(ADDRESS);
    mine.onopen = () => set({ ...NOTHING, connected: true });
    mine.onmessage = (e) => set({ ...NOTHING, ...JSON.parse(e.data), connected: true });
    mine.onclose = () => {
      if (line !== mine) return;
      line = null;
      set(NOTHING);
      timer = setTimeout(connect, 2000); // it may be opened any moment
    };
  }
  const send = (m) => {
    const text = JSON.stringify(m);
    if (line?.readyState === WebSocket.OPEN && text.length < 1000) line.send(text);
  };
  return {
    get state() { return state; },
    watch(run) { changed = run; },
    start() { wanted = true; connect(); },
    stop() { wanted = false; clearTimeout(timer); line?.close(); },
    /** What the player did. The program takes it for the game only, and only after the creator let players in. */
    play: (m) => send({ player: m }),
    /** Which window the browser shows, if it says so: "window:1234:0". The creator still confirms it in the program. */
    propose(label) { const id = Number(/^window:(\d+):/.exec(label)?.[1]); if (id) send({ window: id }); },
    over: () => send({ over: true }),
  };
})();
