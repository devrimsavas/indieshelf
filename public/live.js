// The premiere as a visitor sees it: watch, take a place, and play when it is your turn.
(() => {
  const { on, act, hour, left, node, drawPlaces } = window.liveLink;
  const el = (id) => document.getElementById(id);
  const [video, screen, name] = [el('video'), el('screen'), el('name')];
  let show = null, playing = false;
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
    el('news').replaceChildren(node('b', show.phase === 'live' ? (show.picture ? 'Live now' : 'Paused') : `Starts at ${hour(show.startsAt)}`), ` ${show.title}. ${free === 1 ? '1 time is still free' : free ? `${free} times are still free` : 'All times are booked, but everybody can watch'}`);
    el('when').textContent = `${new Date(show.startsAt).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}, ${hour(show.startsAt)} to ${end}, your time. Played live from its creator's own computer.`;
    el('minutes').textContent = show.minutes;
    el('note').hidden = !show.note;
    el('note').lastElementChild.textContent = show.note;
    el('watching').textContent = `${show.watching} here`;
    el('sign').textContent = show.phase === 'live' && show.picture ? '\u25CF Live' : show.phase === 'over' ? 'Over' : show.phase === 'live' ? 'Paused' : 'Not live yet';
    const played = show.places.some((p) => p.yours && ['playing', 'played', 'left'].includes(p.state));
    el('tell').hidden = !played;
    el('name-field').hidden = Boolean(me) || show.phase === 'over';
    el('begin').hidden = me?.state !== 'called' || !show.picture;
    el('who').textContent = !current ? (show.phase === 'live' ? 'Nobody is playing. Book a free time and it is your turn.' : '')
      : current.yours ? (current.state === 'playing' ? 'You are playing' : 'It is your turn')
        : show.away ? `${current.name} is gone. Waiting a moment` : current.state === 'playing' ? `${current.name} is playing` : `Waiting for ${current.name}`;

    const wasPlaying = playing;
    playing = me?.state === 'playing';
    if (!playing) setLooks(false);
    if (playing !== wasPlaying) link.play(playing);
    // Never leave anybody in a full screen with nothing to press.
    const over = show.phase === 'over', done = over || (played && !me);
    el('end').hidden = !done;
    el('to-note').hidden = !played;
    el('end').querySelector('h2').textContent = over ? 'This premiere is over' : 'Your turn is over';
    el('end').querySelector('p').textContent = over ? (played ? 'Thank you for playing.' : 'Thank you for watching.') : 'Thank you for playing. You can stay and watch the others.';
    if (done && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (done && wasPlaying) setTimeout(() => el('end').scrollIntoView({ block: 'center' }), 300);
    screen.toggleAttribute('data-playing', playing);
    el('premiere').toggleAttribute('data-playing', playing);
    el('quality').hidden = !playing;
    if (playing && document.activeElement !== screen && document.activeElement !== el('words')) screen.focus({ preventScroll: true });
    cover();
    drawPlaces(show, (p, i) => {
      const button = (label, run) => { const b = node('button', label, 'button'); b.type = 'button'; b.addEventListener('click', run); return b; };
      if (p.state === 'free' && !me && show.phase !== 'over') return button('Book this time', () => take(i));
      if (p.yours && me === p) return button(p.state === 'playing' ? 'Stop playing' : 'Give it back', () => act('leave'));
      return null;
    });
    count();
  }
  function cover() {
    const seen = show?.picture && video.srcObject && video.videoWidth > 0;
    el('cover').textContent = seen ? '' : !show ? '' : show.phase === 'over' ? 'This premiere is over'
      : show.phase === 'before' ? `The picture starts at ${hour(show.startsAt)}` : show.picture ? 'Connecting...' : 'The creator is away for a moment. The clock stands still. If they do not come back in 10 minutes, the premiere ends.';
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
  el('begin').addEventListener('click', () => { if (video.srcObject?.getAudioTracks().length) video.muted = false; if (matchMedia('(pointer: coarse)').matches) void wide(); void act('begin'); });
  /** On a phone the game needs the whole screen, lying down. Where the browser does not allow it, the page asks to turn the phone. */
  async function wide() { try { await screen.requestFullscreen(); await window.screen.orientation.lock('landscape'); } catch { /* an iPhone, for example */ } }
  el('sound').addEventListener('click', () => { video.muted = false; cover(); });
  el('full').addEventListener('click', () => { (document.fullscreenElement ? document.exitFullscreen() : screen.requestFullscreen()).catch(() => {}); screen.focus(); });
  el('to-note').addEventListener('click', () => { el('words').focus(); el('tell').scrollIntoView({ block: 'center' }); });
  el('tell').addEventListener('submit', async (e) => {
    e.preventDefault();
    el('told').textContent = '';
    if (await act('tell', { text: el('words').value })) { el('words').value = ''; el('told').textContent = '\u2713 Sent. Only the creator can read it.'; }
  });
  el('quality').addEventListener('click', (e) => {
    const chosen = e.target.closest('button');
    if (!chosen) return;
    for (const b of el('quality').children) b.setAttribute('aria-pressed', String(b === chosen));
    link.quality(chosen.value);
    screen.focus();
  });

  // ---- the picture
  const link = window.liveVideo.receiver((stream) => { if (video.srcObject !== stream) video.srcObject = stream; cover(); }, (m) => { if (m.pong) { void measure(performance.now() - m.pong); setLooks(Boolean(m.looks)); } });
  const tell = link.send;
  for (const e of ['loadedmetadata', 'resize']) video.addEventListener(e, () => { video.play().catch(() => {}); cover(); });

  // ---- the delay: the way there and back, plus how long the picture waits and is unpacked in this browser
  const trips = [];
  let before = null;
  setInterval(() => link.move({ ping: performance.now() }), 1000);
  async function measure(trip) {
    trips.push(trip);
    if (trips.length > 5) trips.shift();
    let inside = 0;
    for (const s of (await link.stats())?.values() ?? []) {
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
    return { near: e.pointerType === 'touch' ? 24 / w : 0, x: (e.clientX - box.left - (box.width - w) / 2) / w, y: (e.clientY - box.top - (box.height - h) / 2) / h };
  };
  const inside = ({ x, y }) => x >= 0 && x <= 1 && y >= 0 && y <= 1;
  let last = null, sent = 0;
  // Some games take the mouse to look around with it. Then this page takes the player's mouse too, and sends how far it moved.
  // On a phone a finger that slides looks around, and a short touch is a click.
  let looks = false, slide = null, by = { x: 0, y: 0 };
  const hasMouse = () => document.pointerLockElement === screen;
  function setLooks(next) {
    looks = next && playing;
    if (!looks && hasMouse()) document.exitPointerLock();
    el('take-mouse').hidden = !looks || hasMouse() || matchMedia('(pointer: coarse)').matches;
  }
  document.addEventListener('pointerlockchange', () => setLooks(looks));
  function look(dx, dy) {
    const w = video.getBoundingClientRect().width;
    by = { x: by.x + dx / w, y: by.y + dy / w };
    sent ||= requestAnimationFrame(() => { sent = 0; link.move({ look: by }); by = { x: 0, y: 0 }; });
  }
  screen.addEventListener('pointermove', (e) => {
    if (!playing || !video.videoWidth) return;
    if (looks) {
      if (hasMouse()) look(e.movementX, e.movementY);
      else if (slide?.id === e.pointerId) { look((e.clientX - slide.x) * 2, (e.clientY - slide.y) * 2); slide.far += Math.abs(e.clientX - slide.x) + Math.abs(e.clientY - slide.y); slide.x = e.clientX; slide.y = e.clientY; }
      return;
    }
    last = { move: point(e), touch: e.pointerType === 'touch' };
    if (sent) return;
    sent = requestAnimationFrame(() => { sent = 0; if (inside(last.move)) link.move(last); });
  });
  screen.addEventListener('pointerdown', (e) => {
    if (!playing || !video.videoWidth || (!hasMouse() && !inside(point(e)))) return;
    e.preventDefault();
    screen.focus({ preventScroll: true });
    if (looks) {
      if (e.pointerType === 'touch') slide = { id: e.pointerId, x: e.clientX, y: e.clientY, far: 0, at: e.timeStamp };
      else if (hasMouse()) tell({ down: {}, button: e.button });
      else void screen.requestPointerLock(); // the first click only takes the mouse
      return;
    }
    screen.setPointerCapture(e.pointerId);
    tell({ down: point(e), button: e.button, touch: e.pointerType === 'touch' });
  });
  for (const type of ['pointerup', 'pointercancel']) screen.addEventListener(type, (e) => {
    if (!playing) return;
    if (slide?.id === e.pointerId) {
      if (looks && slide.far < 12 && e.timeStamp - slide.at < 400) { tell({ down: {}, button: 0 }); setTimeout(() => tell({ up: {}, button: 0 }), 60); }
      slide = null;
    } else tell({ up: point(e), button: e.button, touch: e.pointerType === 'touch' });
  });
  screen.addEventListener('contextmenu', (e) => { if (playing) e.preventDefault(); });
  screen.addEventListener('wheel', (e) => { if (playing) { e.preventDefault(); tell({ wheel: point(e), dx: e.deltaX, dy: e.deltaY }); } }, { passive: false });
  for (const type of ['keydown', 'keyup']) screen.addEventListener(type, (e) => {
    if (!playing || e.ctrlKey || e.metaKey || e.altKey) return; // those belong to the player's own browser
    e.preventDefault();
    tell({ [type]: e.key, code: e.code, shift: e.shiftKey, repeat: e.repeat });
  });
  screen.addEventListener('blur', () => { if (playing) tell({ release: true }); });
})();
