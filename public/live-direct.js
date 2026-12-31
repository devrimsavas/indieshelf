// The picture goes straight from the creator's browser to every visitor. Good for trying a premiere on one computer.
// With a video server, live-server.js does the same job and this file is not loaded.
window.liveVideo = (() => {
  const { on, signal } = window.liveLink;

  /** The creator's side. "heard" gets what a visitor sends, together with a way to answer. */
  function sender(heard) {
    const peers = new Map();
    let stream = null, player = null;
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
    async function call(id) {
      peers.get(id)?.link.close();
      const link = new RTCPeerConnection();
      const p = { link, queue: Promise.resolve(), video: null };
      peers.set(id, p);
      for (const track of stream.getTracks()) { const sending = link.addTrack(track, stream); if (track.kind === 'video') p.video = sending; }
      // Keys and clicks must all arrive. A mouse position that got lost is old news anyway.
      const channels = [link.createDataChannel('keys'), link.createDataChannel('moves', { ordered: false, maxRetransmits: 0 })];
      for (const channel of channels) channel.onmessage = ({ data }) => {
        const m = JSON.parse(data);
        if (m.quality) { if (id === player && Object.hasOwn(QUALITY, m.quality)) void setQuality(p, m.quality); } else heard(id, m, (answer) => channel.send(JSON.stringify(answer)));
      };
      link.onicecandidate = ({ candidate }) => { if (candidate) signal(id, { ice: candidate }); };
      await link.setLocalDescription();
      signal(id, { offer: link.localDescription });
    }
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
    return {
      async start(taken) { stream = taken; for (const id of [...peers.keys()]) await call(id); },
      stop() { stream = null; for (const [id, p] of peers) { p?.link.close(); peers.set(id, null); } },
      play(id) { player = id; for (const [who, p] of peers) void setQuality(p, who === id ? 'sharp' : 'watch'); },
    };
  }

  /** The visitor's side. "seen" gets the picture, "heard" what the creator's page answers. */
  function receiver(seen, heard) {
    let peer = null, keys = null, moves = null, queue = Promise.resolve();
    on('signal', ({ from, data }) => { queue = queue.then(() => answer(from, data)).catch((e) => console.warn(e)); });
    async function answer(from, data) {
      if (data.offer) {
        peer?.close();
        const mine = peer = new RTCPeerConnection();
        mine.ontrack = ({ streams, receiver: incoming }) => { if ('jitterBufferTarget' in incoming) incoming.jitterBufferTarget = 0; seen(streams[0]); }; // show a picture as soon as it is here
        mine.ondatachannel = ({ channel }) => {
          if (channel.label === 'keys') keys = channel; else moves = channel;
          channel.onmessage = ({ data: text }) => heard(JSON.parse(text));
        };
        mine.onicecandidate = ({ candidate }) => { if (candidate && peer === mine) signal(from, { ice: candidate }); };
        await mine.setRemoteDescription(data.offer);
        await mine.setLocalDescription();
        signal(from, { answer: mine.localDescription });
      } else if (data.ice) await peer?.addIceCandidate(data.ice);
    }
    const send = (channel, m) => { if (channel?.readyState === 'open') channel.send(JSON.stringify(m)); };
    return { send: (m) => send(keys, m), move: (m) => send(moves, m), quality: (wanted) => send(keys, { quality: wanted }), play() {}, stats: () => peer?.getStats() };
  }
  return { sender, receiver };
})();
