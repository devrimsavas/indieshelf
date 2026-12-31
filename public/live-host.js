// The creator's page: shows the game, sends its picture to everybody, and passes on the keys of the one who plays.
(() => {
  const { on, act, say, signal, left, node, drawPlaces } = window.liveLink;
  const el = (id) => document.getElementById(id);
  const game = el('game');
  const peers = new Map(); // one per visitor
  let show = null, stream = null, player = null;

  // ---- the plan
  const plan = el('plan');
  const local = (d) => new Date(d - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  plan.elements.startsAt.value = local(Math.ceil(Date.now() / 900_000) * 900_000); // the next quarter
  let ready = false;
  const picked = (title, text) => {
    ready = true;
    el('picked').textContent = `\u2713 ${text}`;
    el('pick').lastChild.textContent = 'Choose another game';
    plan.elements.title.value = title;
    return window.liveGame.open(game);
  };
  el('pick').addEventListener('click', () => el('zip').click());
  el('zip').addEventListener('change', async () => {
    const [zip] = el('zip').files;
    if (!zip) return;
    say('');
    ready = false;
    el('pick').disabled = true;
    try {
      const title = await window.liveGame.choose(zip, (n, all) => { el('picked').textContent = `Opening ${zip.name}: ${n} of ${all} files`; });
      await picked(title || zip.name.replace(/\.zip$/i, ''), `${zip.name} is ready`);
    } catch (e) {
      el('picked').textContent = '';
      say(e instanceof window.liveGame.Problem ? e.message : 'This zip could not be opened. Is there enough free space on your computer?');
      console.warn(e);
    }
    el('pick').disabled = false;
    el('zip').value = '';
  });
  window.liveGame?.last().then((title) => title && picked(title, `${title} is still here from last time`)).catch((e) => console.warn(e));
  plan.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ready) return say('Choose your game first.');
    const f = Object.fromEntries(new FormData(plan));
    void act('prepare', { ...f, startsAt: new Date(f.startsAt).getTime() });
  });

  on('show', (next) => {
    show = next;
    plan.hidden = Boolean(show) && show.phase !== 'over';
    el('desk').hidden = !show;
    if (!show) return;
    if (show.player !== player) {
      toGame({ release: true }); // let go of everything the last player still held down
      player = show.player;
      for (const [id, p] of peers) void setQuality(p, id === player ? 'sharp' : 'watch');
    }
    const current = show.places.find((p) => p.state === 'playing' || p.state === 'called');
    el('go').hidden = show.phase === 'over' || show.picture;
    el('go').lastChild.textContent = show.phase === 'live' ? 'Share the picture again' : 'Go live';
    el('next').hidden = show.phase !== 'live' || !current;
    el('stop').hidden = show.phase !== 'live';
    el('watching').textContent = `${show.watching} ${show.watching === 1 ? 'person has' : 'people have'} the page open.`;
    drawPlaces(show);
    who();
  });
  function who() {
    const current = show?.places.find((p) => p.state === 'playing' || p.state === 'called');
    el('who').textContent = !show || show.phase === 'over' ? 'The premiere is over.' : show.phase === 'before' ? 'Not live yet. People can take places now.'
      : !show.picture ? 'Nobody sees the game. Share the picture again.'
        : !current ? 'Nobody is waiting.' : `${current.state === 'playing' ? `${current.name} is playing` : `Waiting for ${current.name}`}, ${left(show.until)} left`;
  }
  setInterval(who, 500);
  el('next').addEventListener('click', () => act('next'));
  el('restart').addEventListener('click', () => { game.contentWindow.location.reload(); });
  el('stop').addEventListener('click', () => { stopPicture(); void act('stop'); });
  addEventListener('beforeunload', (e) => { if (show?.phase === 'live') e.preventDefault(); });

  // ---- the picture: this tab, cut down to the game
  el('go').addEventListener('click', async () => {
    if (!window.CropTarget) return say('Please use Chrome or Edge on a computer for this page. Players can use any browser.');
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
    if (await act('live')) for (const id of [...peers.keys()]) void call(id);
    else stopPicture();
  });
  function stopPicture() {
    for (const t of stream?.getTracks() ?? []) t.stop();
    stream = null;
    for (const p of peers.values()) p?.link.close();
    for (const id of peers.keys()) peers.set(id, null);
  }

  // ---- one connection per visitor
  on('came', ({ id }) => { if (!peers.has(id)) peers.set(id, null); if (stream) void call(id); });
  on('went', ({ id }) => { peers.get(id)?.link.close(); peers.delete(id); });
  on('signal', ({ from, data }) => {
    const p = peers.get(from);
    if (!p) return;
    p.queue = p.queue.then(async () => {
      if (data.answer) { await p.link.setRemoteDescription(data.answer); await setQuality(p, from === player ? 'sharp' : 'watch'); }
      if (data.ice) await p.link.addIceCandidate(data.ice);
    }).catch((e) => console.warn(e));
  });
  async function call(id) {
    peers.get(id)?.link.close();
    const link = new RTCPeerConnection();
    const p = { link, queue: Promise.resolve(), video: null };
    peers.set(id, p);
    for (const track of stream.getTracks()) { const sender = link.addTrack(track, stream); if (track.kind === 'video') p.video = sender; }
    // Keys and clicks must all arrive. A mouse position that got lost is old news anyway.
    const channels = [link.createDataChannel('keys'), link.createDataChannel('moves', { ordered: false, maxRetransmits: 0 })];
    for (const channel of channels) channel.onmessage = ({ data }) => heard(id, p, channel, data);
    link.onicecandidate = ({ candidate }) => { if (candidate) signal(id, { ice: candidate }); };
    await link.setLocalDescription();
    signal(id, { offer: link.localDescription });
  }
  // The player gets a flowing picture first and a sharp one second. Those who watch need less.
  const QUALITY = {
    sharp: { maxBitrate: 6_000_000, maxFramerate: 60, scaleResolutionDownBy: 1 },
    smooth: { maxBitrate: 1_500_000, maxFramerate: 60, scaleResolutionDownBy: 2 },
    watch: { maxBitrate: 2_000_000, maxFramerate: 30, scaleResolutionDownBy: 1.5 },
  };
  async function setQuality(p, wanted) {
    const settings = p?.video?.getParameters();
    if (!settings?.encodings?.length) return;
    settings.degradationPreference = 'maintain-framerate';
    Object.assign(settings.encodings[0], QUALITY[wanted]);
    await p.video.setParameters(settings).catch(() => {});
  }

  // ---- what the player does goes to the game, and only to the game
  function heard(id, p, channel, text) {
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (typeof m?.ping === 'number') return channel.send(JSON.stringify({ pong: m.ping }));
    if (id !== player) return; // everybody else only watches, whatever their page sends
    if (m.quality === 'smooth' || m.quality === 'sharp') return void setQuality(p, m.quality);
    toGame(m);
  }
  const toGame = (m) => { game.contentWindow?.postMessage({ indieShelf: m }, location.origin); };
  const connect = () => {
    const page = game.contentDocument;
    if (!page?.head || page.URL === 'about:blank' || page.getElementById('indie-shelf-input')) return;
    page.head.append(Object.assign(page.createElement('script'), { id: 'indie-shelf-input', src: '/assets/live-input.js' }));
  };
  game.addEventListener('load', connect);
})();
