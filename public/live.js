// The premiere as a visitor sees it: watch, take a place, and play when it is your turn.
(() => {
  const { on, act, signal, hour, left, node, drawPlaces } = window.liveLink;
  const el = (id) => document.getElementById(id);
  const [video, screen, name] = [el('video'), el('screen'), el('name')];
  let show = null, peer = null, keys = null, moves = null, playing = false;
  try { name.value = localStorage.getItem('live-name') || ''; } catch { /* storage is off */ }

  // ---- the page
  const mine = () => show?.places.find((p) => p.yours && ['booked', 'called', 'playing'].includes(p.state));
  on('show', (next) => { show = next; draw(); });
  function draw() {
    el('none').hidden = Boolean(show);
    el('premiere').hidden = !show;
    el('news').hidden = !show || show.phase === 'over';
    if (!show) return;
    const free = show.places.filter((p) => p.state === 'free').length;
    const end = hour(show.startsAt + show.places.length * show.minutes * 60_000);
    const current = show.places.find((p) => p.state === 'playing' || p.state === 'called');
    const me = mine();
    el('news').replaceChildren(node('b', show.phase === 'live' ? 'Live now' : `Starts at ${hour(show.startsAt)}`), ` ${show.title}. ${free === 1 ? '1 place' : `${free} places`} left`);
    el('title').textContent = show.title;
    el('when').textContent = `${new Date(show.startsAt).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}, ${hour(show.startsAt)} to ${end}, your time. Played live from its creator's own computer.`;
    el('minutes').textContent = show.minutes;
    el('note').hidden = !show.note;
    el('note').lastElementChild.textContent = show.note;
    el('watching').textContent = `${show.watching} here`;
    el('sign').textContent = show.phase === 'live' && show.picture ? '\u25CF Live' : show.phase === 'over' ? 'Over' : 'Not live yet';
    el('name-field').hidden = Boolean(me) || show.phase === 'over';
    el('begin').hidden = me?.state !== 'called' || !show.picture;
    el('who').textContent = !current ? (show.phase === 'live' ? 'Nobody is playing. Take a free place.' : '')
      : current.yours ? (current.state === 'playing' ? 'You are playing' : 'It is your turn')
        : current.state === 'playing' ? `${current.name} is playing` : `Waiting for ${current.name}`;

    playing = me?.state === 'playing';
    screen.toggleAttribute('data-playing', playing);
    el('premiere').toggleAttribute('data-playing', playing);
    el('quality').hidden = !playing;
    if (playing && document.activeElement !== screen && document.activeElement !== name) screen.focus({ preventScroll: true });
    cover();
    drawPlaces(show, (p, i) => {
      const button = (label, run) => { const b = node('button', label, 'button'); b.type = 'button'; b.addEventListener('click', run); return b; };
      if (p.state === 'free' && !me && show.phase !== 'over') return button('Take this place', () => take(i));
      if (p.yours && me === p) return button(p.state === 'playing' ? 'Stop playing' : 'Give it back', () => act('leave'));
      return null;
    });
    count();
  }
  function cover() {
    const seen = show?.picture && video.srcObject && video.videoWidth > 0;
    el('cover').textContent = seen ? '' : !show ? '' : show.phase === 'over' ? 'This premiere is over. Thank you for coming.'
      : show.phase === 'before' ? `The picture starts at ${hour(show.startsAt)}` : show.picture ? 'Connecting...' : 'The picture stopped. Waiting for the creator, the clock stands still.';
    el('full').hidden = !seen;
    el('sound').hidden = !seen || !video.srcObject.getAudioTracks().length || !video.muted;
  }
  function count() { el('left').textContent = !show?.until || !show.picture ? '' : `${left(show.until)} left`; }
  setInterval(count, 500);

  async function take(place) {
    try { localStorage.setItem('live-name', name.value.trim()); } catch { /* storage is off */ }
    if (!name.value.trim()) name.focus();
    await act('take', { place, name: name.value });
  }
  el('begin').addEventListener('click', () => { if (video.srcObject?.getAudioTracks().length) video.muted = false; void act('begin'); });
  el('sound').addEventListener('click', () => { video.muted = false; cover(); });
  el('full').addEventListener('click', () => { (document.fullscreenElement ? document.exitFullscreen() : screen.requestFullscreen()).catch(() => {}); screen.focus(); });
  el('quality').addEventListener('click', (e) => {
    const chosen = e.target.closest('button');
    if (!chosen) return;
    for (const b of el('quality').children) b.setAttribute('aria-pressed', String(b === chosen));
    tell({ quality: chosen.value });
    screen.focus();
  });

  // ---- the picture: the creator's page calls, this page answers
  const tell = (data) => { if (keys?.readyState === 'open') keys.send(JSON.stringify(data)); };
  let queue = Promise.resolve();
  on('signal', ({ from, data }) => { queue = queue.then(() => heard(from, data)).catch((e) => console.warn(e)); });
  async function heard(from, data) {
    if (data.offer) {
      peer?.close();
      peer = new RTCPeerConnection();
      const mineNow = peer;
      peer.ontrack = ({ streams, receiver }) => {
        if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0; // show a picture as soon as it is here
        if (video.srcObject !== streams[0]) video.srcObject = streams[0];
      };
      peer.ondatachannel = ({ channel }) => {
        if (channel.label === 'keys') keys = channel; else moves = channel;
        channel.onmessage = ({ data: text }) => { const m = JSON.parse(text); if (m.pong) measure(performance.now() - m.pong); };
      };
      peer.onicecandidate = ({ candidate }) => { if (candidate && peer === mineNow) signal(from, { ice: candidate }); };
      await peer.setRemoteDescription(data.offer);
      await peer.setLocalDescription();
      signal(from, { answer: peer.localDescription });
    } else if (data.ice) await peer?.addIceCandidate(data.ice);
  }
  for (const e of ['loadedmetadata', 'resize']) video.addEventListener(e, () => { video.play().catch(() => {}); cover(); });

  // ---- the delay: the way there and back, plus how long the picture waits and is unpacked in this browser
  const trips = [];
  let before = null;
  setInterval(() => { if (moves?.readyState === 'open') moves.send(JSON.stringify({ ping: performance.now() })); }, 1000);
  async function measure(trip) {
    trips.push(trip);
    if (trips.length > 5) trips.shift();
    let inside = 0;
    for (const s of (await peer.getStats()).values()) {
      if (s.type !== 'inbound-rtp' || s.kind !== 'video') continue;
      const frames = s.jitterBufferEmittedCount - (before?.jitterBufferEmittedCount ?? 0);
      if (frames > 0) inside = 1000 * ((s.jitterBufferDelay - (before?.jitterBufferDelay ?? 0)) + ((s.totalDecodeTime ?? 0) - (before?.totalDecodeTime ?? 0))) / frames;
      before = s;
    }
    const ms = Math.round([...trips].sort((a, b) => a - b)[trips.length >> 1] + inside + 20); // about one picture to catch and pack it
    el('delay').textContent = `Delay about ${ms} ms, ${ms < 90 ? 'good for quick games' : ms < 180 ? 'fine for calm games' : 'playing will feel slow'}`;
  }

  // ---- mouse, touch and keys of the player, as a share of the picture so its size does not matter
  const point = (e) => {
    const box = video.getBoundingClientRect();
    const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight);
    const [w, h] = [video.videoWidth * scale, video.videoHeight * scale];
    return { x: (e.clientX - box.left - (box.width - w) / 2) / w, y: (e.clientY - box.top - (box.height - h) / 2) / h };
  };
  const inside = ({ x, y }) => x >= 0 && x <= 1 && y >= 0 && y <= 1;
  let last = null, sent = 0;
  screen.addEventListener('pointermove', (e) => {
    if (!playing || !video.videoWidth) return;
    last = { move: point(e), touch: e.pointerType === 'touch' };
    if (sent) return;
    sent = requestAnimationFrame(() => { sent = 0; if (moves?.readyState === 'open' && inside(last.move)) moves.send(JSON.stringify(last)); });
  });
  screen.addEventListener('pointerdown', (e) => {
    if (!playing || !video.videoWidth || !inside(point(e))) return;
    e.preventDefault();
    screen.focus({ preventScroll: true });
    screen.setPointerCapture(e.pointerId);
    tell({ down: point(e), button: e.button, touch: e.pointerType === 'touch' });
  });
  for (const type of ['pointerup', 'pointercancel']) screen.addEventListener(type, (e) => { if (playing) tell({ up: point(e), button: e.button, touch: e.pointerType === 'touch' }); });
  screen.addEventListener('contextmenu', (e) => { if (playing) e.preventDefault(); });
  screen.addEventListener('wheel', (e) => { if (playing) { e.preventDefault(); tell({ wheel: point(e), dx: e.deltaX, dy: e.deltaY }); } }, { passive: false });
  for (const type of ['keydown', 'keyup']) screen.addEventListener(type, (e) => {
    if (!playing || e.ctrlKey || e.metaKey || e.altKey) return; // those belong to the player's own browser
    e.preventDefault();
    tell({ [type]: e.key, code: e.code, shift: e.shiftKey, repeat: e.repeat });
  });
  screen.addEventListener('blur', () => { if (playing) tell({ release: true }); });
})();
