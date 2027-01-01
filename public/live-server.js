// The picture goes through our own LiveKit server: the creator sends it once, however many people watch,
// and nobody sees the home address of anybody else. Offers the same as live-direct.js.
window.liveVideo = (() => {
  const { on, pass, say } = window.liveLink;
  const { Room, RoomEvent, Track, VideoPreset, VideoQuality } = window.LivekitClient;
  const text = new TextEncoder(), read = new TextDecoder();

  /** Joins as soon as the site knows this page, and again after the line to the site broke. */
  function join(room) {
    let turn = Promise.resolve();
    on('hello', () => {
      turn = turn.then(async () => {
        await room.disconnect();
        const { url, pass: ticket } = await pass();
        await room.connect(url, ticket);
      }).catch((e) => { console.warn(e); say('The picture cannot get through. Reload the page, or try another network.'); });
    });
  }

  function sender(heard) {
    const room = new Room({ dynacast: true });
    let stream = null;
    room.on(RoomEvent.DataReceived, (data, who, _kind, _topic, _encryption, name) => {
      const id = who?.identity ?? name; // the list of people can be a moment behind the first message
      if (!id) return;
      heard(id, JSON.parse(read.decode(data)), (answer) => room.localParticipant.publishData(text.encode(JSON.stringify(answer)), { reliable: false, destinationIdentities: [id] }));
    });
    const publish = async () => {
      for (const track of stream?.getTracks() ?? []) {
        if (track.kind === 'video') {
          await room.localParticipant.publishTrack(track, {
            source: Track.Source.ScreenShare, simulcast: true, degradationPreference: 'maintain-framerate',
            screenShareEncoding: { maxBitrate: 6_000_000, maxFramerate: 60 }, screenShareSimulcastLayers: [new VideoPreset(960, 540, 1_500_000, 30)],
          });
        } else await room.localParticipant.publishTrack(track, { source: Track.Source.ScreenShareAudio, dtx: false });
      }
    };
    room.on(RoomEvent.Connected, () => { void publish().catch((e) => console.warn(e)); }); // also after a break
    join(room);
    return {
      async start(taken) { stream = taken; if (room.state === 'connected') await publish(); },
      stop() { const old = stream; stream = null; for (const track of old?.getTracks() ?? []) void room.localParticipant.unpublishTrack(track).catch(() => {}); },
      play() {}, // every visitor asks for the size they need
    };
  }

  function receiver(seen, heard) {
    const room = new Room();
    const stream = new MediaStream();
    let picture = null, publication = null, wanted = VideoQuality.LOW;
    room.on(RoomEvent.TrackSubscribed, (track, published) => {
      for (const old of stream.getTracks()) if (old.kind === track.kind) stream.removeTrack(old);
      stream.addTrack(track.mediaStreamTrack);
      track.setPlayoutDelay(0); // show a picture as soon as it is here
      if (track.kind === Track.Kind.Video) { picture = track; publication = published; published.setVideoQuality(wanted); }
      seen(stream);
    });
    room.on(RoomEvent.DataReceived, (data, who, _kind, _topic, _encryption, name) => { if ((who?.identity ?? name) === 'host') heard(JSON.parse(read.decode(data))); });
    join(room);
    const send = (m, reliable) => { if (room.state === 'connected') void room.localParticipant.publishData(text.encode(JSON.stringify(m)), { reliable, destinationIdentities: ['host'] }).catch(() => {}); };
    const quality = (name) => { wanted = name === 'sharp' ? VideoQuality.HIGH : VideoQuality.LOW; publication?.setVideoQuality(wanted); };
    return { send: (m) => send(m, true), move: (m) => send(m, false), quality, play: (yes) => quality(yes ? 'sharp' : 'watch'), stats: () => picture?.getRTCStatsReport() };
  }
  return { sender, receiver };
})();
