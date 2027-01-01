// The creator's page: shows the game, sends its picture to everybody, and passes on the keys of the one who plays.
(() => {
  const { on, act, say, hour, left, seconds, node, drawPlaces } = window.liveLink;
  const el = (id) => document.getElementById(id);
  const game = el('game');
  let show = null, stream = null, player = null, turn = null, ended = false;

  // ---- a browser game runs in this page, a Windows game runs by itself and gets its keys through Premiere Helper
  const helper = window.liveWindows;
  let kind = 'browser';
  const isWindows = () => kind === 'windows';
  function choose(next) {
    kind = next === 'windows' ? 'windows' : 'browser';
    try { localStorage.setItem('live-kind', kind); } catch { /* storage is off */ }
    for (const b of el('kind').children) b.setAttribute('aria-pressed', String(b.value === kind));
    for (const id of ['browser-part', 'browser-help', 'game', 'restart']) el(id).hidden = isWindows();
    for (const id of ['windows-part', 'windows-help', 'own-view']) el(id).hidden = !isWindows();
    if (isWindows()) helper.start(); else helper.stop();
    drawHelper();
  }
  function drawHelper() {
    const s = helper.state;
    el('helper').textContent = s.connected ? '\u2713 Premiere Helper is open and connected.' : '\u2026 Waiting for Premiere Helper. You can announce the premiere without it, and open it on the day.';
    el('own-cover').textContent = stream ? '' : !s.connected ? 'Open Premiere Helper.' : !s.open ? 'In Premiere Helper, open your game and press Let players in.' : 'Your game is ready. Press Go live.';
  }
  el('kind').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { say(''); choose(b.value); } });

  // ---- the plan
  const plan = el('plan');
  const field = plan.elements;
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const start = new Date(Math.ceil(Date.now() / 900_000) * 900_000); // the next quarter
  field.day.value = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
  field.from.value = clock(start);
  field.to.value = clock(new Date(start.getTime() + 3_600_000));
  /** Start and end as moments. An end before the start is on the next day: 23:30 to 00:30. */
  const times = () => {
    const [from, to] = [field.from.value, field.to.value].map((t) => new Date(`${field.day.value}T${t}`));
    if (to <= from) to.setDate(to.getDate() + 1);
    return [from.getTime(), to.getTime()];
  };
  const preview = () => {
    const [from, to] = times();
    const each = Number(field.minutes.value) * 60_000;
    const count = Math.floor((to - from) / each);
    const most = Number(plan.dataset.most);
    el('preview').textContent = !Number.isFinite(count) ? '' : count < 1 ? 'Too short for one player.' : count > most ? `That is room for ${count} players. ${most} is the most.`
      : `${count === 1 ? '1 player' : `${count} players`}: ${Array.from({ length: count }, (_, i) => hour(from + i * each)).join(', ')}`;
  };
  plan.addEventListener('input', () => { say(''); preview(); });
  preview();
  let ready = false;
  const picked = (text) => {
    ready = true;
    el('picked').textContent = `\u2713 ${text}`;
    el('drop').hidden = false;
    el('pick').lastChild.textContent = 'Choose another zip';
    return window.liveGame.open(game);
  };
  el('pick').addEventListener('click', () => el('zip').click());
  async function dropGame() {
    ready = false;
    await window.liveGame.remove();
    await forget();
    game.removeAttribute('src');
    el('picked').textContent = '';
    el('drop').hidden = true;
    el('pick').lastChild.textContent = 'Choose its zip';
  }
  el('drop').addEventListener('click', () => void dropGame());
  el('zip').addEventListener('change', async () => {
    const [zip] = el('zip').files;
    if (!zip) return;
    say('');
    ready = false;
    el('pick').disabled = true;
    try {
      await window.liveGame.choose(zip, (n, all) => { el('picked').textContent = `Opening ${zip.name}: ${n} of ${all} files`; });
      await picked(`${zip.name} is ready`);
    } catch (e) {
      el('picked').textContent = '';
      say(e instanceof window.liveGame.Problem ? e.message : 'This zip could not be opened. Is there enough free space on your computer?');
      console.warn(e);
    }
    el('pick').disabled = false;
    el('zip').value = '';
  });
  window.liveGame?.last().then((title) => title && picked(`${title} is still here from last time. Is it the right one?`)).catch((e) => console.warn(e));
  plan.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!isWindows() && !ready) return say('Choose the zip of your game first.');
    const [startsAt, endsAt] = times();
    void act('prepare', { game: field.game.value, note: field.note.value, minutes: field.minutes.value, startsAt, endsAt });
  });

  on('show', (next) => {
    show = next;
    const over = show?.phase === 'over';
    plan.hidden = Boolean(show) || 'empty' in plan.dataset;
    el('end').hidden = !over;
    el('stage').hidden = over;
    if (over && !ended && isWindows()) { stopPicture(); helper.over(); }
    el('desk').hidden = !show;
    el('public').href = show ? `/premieres/${show.id}` : '/premieres';
    if (!show) return;
    el('share').hidden = over;
    el('address').value = `${location.origin}/premieres/${show.id}`;
    if (show.player !== player) {
      toGame({ release: true }); // let go of everything the last player still held down
      player = show.player;
      link.play(player);
    }
    if (turn !== null && show.turn > turn && !isWindows()) void fresh(); // the next one starts at the beginning
    turn = show.turn;
    const current = show.places.find((p) => p.state === 'playing' || p.state === 'called');
    el('go').hidden = show.phase === 'over' || show.picture || (isWindows() && Boolean(stream));
    el('go').lastChild.textContent = show.phase === 'live' ? 'Share the picture again' : 'Go live';
    el('next').hidden = show.phase !== 'live' || !current;
    el('stop').hidden = show.phase !== 'live';
    el('cancel').hidden = show.phase !== 'before';
    const played = show.places.filter((p) => p.state === 'played' || p.state === 'left').length;
    el('result').textContent = `${played === 1 ? '1 person' : `${played || 'Nobody'}${played ? ' people' : ''}`} played ${show.title}${show.notes.length ? `, and you got ${show.notes.length === 1 ? '1 note' : `${show.notes.length} notes`}, ${show.notes.length === 1 ? 'it is' : 'they are'} below.` : '.'}`;
    if (over && !ended) scrollTo({ top: 0 });
    ended = over;
    el('watching').textContent = `${show.watching} ${show.watching === 1 ? 'person has' : 'people have'} the page open.`;
    drawPlaces(show, (p, i) => {
      if (p.state !== 'booked') return null;
      const b = node('button', 'Booked', 'button');
      Object.assign(b, { type: 'button', title: `Take ${p.name} off the list` });
      b.append(node('span', ' \u2715'));
      b.setAttribute('aria-label', `Take ${p.name} off the list`);
      b.addEventListener('click', () => act('free', { place: i }));
      return b;
    });
    drawNotes();
    who();
    settle();
  });
  /** One line that says what is going on, and one that says what to do now. */
  function who() {
    const current = show?.places.find((p) => p.state === 'playing' || p.state === 'called');
    const booked = show?.places.filter((p) => p.state === 'booked').length;
    const [now, next] = !show ? ['', '']
      : show.phase === 'over' ? ['', '']
        : isWindows() && stream && !helper.state.reaches ? [show.phase === 'live' ? 'Your players are waiting, and the clock stands still.' : 'One step to go.',
          !helper.state.connected ? 'Open Premiere Helper.' : !helper.state.open ? 'Press Let players in, in Premiere Helper.' : 'Click your game, so that it is in front. A minimized game cannot be played.']
        : show.phase === 'before' ? [`Announced for ${hour(show.startsAt)}. ${booked === 1 ? '1 person has' : `${booked} people have`} booked.`, 'Press Go live when it is time. Up to an hour early is fine, the times move along.']
          : !show.picture ? ['Nobody sees the game right now.', 'Press Share the picture again. The clock stands still, and after 10 minutes the premiere ends by itself.']
            : !current ? ['You are live. Nobody is waiting.', 'As soon as somebody books a free time, it is their turn.']
              : show.away ? [`${current.name} is gone.`, `If they are not back in ${seconds(show.away)} seconds, the next player gets the turn.`]
                : current.state === 'playing' ? [`${current.name} is playing, ${left(show.until)} left.`, 'Nothing to do. Watch where they stop and what they miss.']
                  : [`Waiting for ${current.name}, ${left(show.until)} left.`, isWindows() ? 'Take your game back to its beginning. They press Start playing on their page.' : 'They have to press Start playing on their page.'];
    el('who').textContent = now;
    el('todo').textContent = next;
  }
  setInterval(who, 500);
  el('next').addEventListener('click', () => act('next'));
  el('restart').addEventListener('click', () => fresh());
  /** Starts the game again without anything the last player left behind. The site's own settings stay. */
  async function fresh() {
    await forget();
    game.contentWindow.location.reload();
  }
  async function forget() {
    for (const name of Object.keys(localStorage)) if (!['theme', 'view', 'live-name', 'live-key', 'live-kind'].includes(name)) localStorage.removeItem(name);
    for (const base of await indexedDB.databases?.() ?? []) indexedDB.deleteDatabase(base.name);
  }
  el('copy').addEventListener('click', async () => { el('address').select(); try { await navigator.clipboard.writeText(el('address').value); el('copy').textContent = '\u2713 Copied'; } catch { document.execCommand('copy'); } });
  el('cancel').addEventListener('click', () => act('clear'));
  el('again').addEventListener('click', () => act('clear'));
  el('finish').addEventListener('click', async () => { if (await act('clear') && !isWindows()) await dropGame(); });
  el('stop').addEventListener('click', () => { stopPicture(); void act('stop'); });
  addEventListener('beforeunload', (e) => { if (show?.phase === 'live') e.preventDefault(); });

  // ---- what the players wrote
  function drawNotes() {
    el('notes').hidden = !show.notes.length;
    el('note-list').replaceChildren(...show.notes.map((n) => { const li = node('li', ''); li.append(node('b', `${n.name}, ${hour(n.at)}`), node('p', n.text)); return li; }));
  }
  el('save-notes').addEventListener('click', () => {
    const text = [`${show.title}, ${new Date(show.startsAt).toLocaleDateString()}`, ...show.notes.map((n) => `${n.name}, ${hour(n.at)}\n${n.text}`)].join('\n\n');
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: 'player-notes.txt' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  });

  // ---- the picture of a Windows game: its window
  async function shareWindow() {
    if (!helper.state.connected) return say('Open Premiere Helper first. It is the small program that gives the players\u2019 keys to your game.');
    let taken;
    try {
      taken = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 60 }, cursor: 'never', displaySurface: 'window' }, audio: { suppressLocalAudioPlayback: false }, windowAudio: 'window',
        selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude',
      });
    } catch { return say('Nothing is shared, so nobody can see the game.'); }
    const [picture] = taken.getVideoTracks();
    if (picture.getSettings().displaySurface !== 'window') {
      for (const t of taken.getTracks()) t.stop();
      return say('Choose the window of your game, not a tab or the whole screen. Nothing was sent.');
    }
    picture.contentHint = 'motion';
    picture.addEventListener('ended', () => { stopPicture(); void act('paused'); });
    stream = taken;
    el('own').srcObject = taken;
    el('go').hidden = true;
    helper.propose(picture.label);
    drawHelper();
    who();
    settle();
  }
  // The premiere is live exactly as long as the player can reach the game. A short moment in another window does not count.
  let settling = false, sent = null, pause = null;
  async function settle() {
    if (!isWindows() || !stream || !show || show.phase === 'over' || settling) return;
    const reaches = helper.state.reaches;
    if (reaches) { clearTimeout(pause); pause = null; }
    if (reaches && !show.picture) {
      settling = true;
      const mine = stream;
      if (!await act('live')) stopPicture();
      else if (sent !== mine && stream === mine) { sent = mine; await link.start(mine).catch((e) => console.warn(e)); }
      settling = false;
      settle();
    } else if (!reaches && show.picture) pause ??= setTimeout(() => { pause = null; if (!helper.state.reaches) void act('paused'); }, 1500);
  }
  helper.watch(() => { drawHelper(); who(); settle(); });

  // ---- the picture of a browser game: this tab, cut down to the game
  el('go').addEventListener('click', async () => {
    if (!window.CropTarget) return say('Please use Chrome or Edge on a computer for this page. Players can use any browser.');
    if (isWindows()) return shareWindow();
    let taken;
    try {
      taken = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 60 }, cursor: 'never' }, audio: { suppressLocalAudioPlayback: false },
        preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude',
      });
      const [picture] = taken.getVideoTracks();
      await picture.cropTo(await CropTarget.fromElement(game)); // fails for every other tab or window, and then nothing is sent
      picture.contentHint = 'motion';
      picture.addEventListener('ended', () => { stopPicture(); void act('paused'); });
    } catch (e) {
      for (const t of taken?.getTracks() ?? []) t.stop();
      return say(taken ? 'Choose this tab, not another one. Nothing was sent.' : 'Nothing is shared, so nobody can see the game.');
    }
    stream = taken;
    if (await act('live')) await link.start(stream);
    else stopPicture();
  });
  function stopPicture() {
    for (const t of stream?.getTracks() ?? []) t.stop();
    link.stop();
    stream = null;
    el('own').srcObject = null;
    drawHelper();
  }

  // ---- what the player does goes to the game, and only to the game
  const link = window.liveVideo.sender((id, m, answer) => {
    if (typeof m?.ping === 'number') answer({ pong: m.ping, looks: isWindows() && helper.state.looks });
    else if (id === player) toGame(m); // everybody else only watches, whatever their page sends
  });
  const toGame = (m) => { if (isWindows()) helper.play(m); else game.contentWindow?.postMessage({ indieShelf: m }, location.origin); };
  const connect = () => {
    const page = game.contentDocument;
    if (!page?.head || page.URL === 'about:blank' || page.getElementById('indie-shelf-input')) return;
    page.head.append(Object.assign(page.createElement('script'), { id: 'indie-shelf-input', src: '/assets/live-input.js' }));
  };
  game.addEventListener('load', connect);
  try { choose(localStorage.getItem('live-kind')); } catch { choose('browser'); }
})();
