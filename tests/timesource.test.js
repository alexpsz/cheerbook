'use strict'; // Test the editor's time sources with a synthetic clock.
const { suite, pairs, test, assert, expectAll, fakeClock, settled } = require('./helpers.cjs');
let createTransport;
test.before(async () => {
  ({ createTransport } = await require('./fixtures/editor-module.cjs')('timesource'));
});
/** A video player as the transport is given one, `length` seconds long: it only does as it is told. */
const fakeVideo = length => ({
  time: 0,
  paused: true,
  length,
  rate: 1,
  position() {
    return this.time;
  },
  duration() {
    return this.length;
  },
  play() {
    this.paused = false;
  },
  pause() {
    this.paused = true;
  },
  seek(to) {
    this.time = to;
  },
  setRate(rate) {
    this.rate = rate;
  },
});
function setup() {
  const clock = fakeClock();
  const audio = {
    paused: true,
    currentTime: 0,
    duration: NaN,
    playbackRate: 1,
    listeners: {},
    addEventListener(name, fn) {
      (this.listeners[name] ||= []).push(fn);
    },
    fire(name) {
      for (const fn of this.listeners[name] || []) fn();
    },
    play() {
      this.paused = false;
      queueMicrotask(() => this.fire('play'));
      return Promise.resolve();
    }, // Play and pause events arrive later.
    pause() {
      if (!this.paused) {
        this.paused = true;
        queueMicrotask(() => this.fire('pause'));
      }
    },
  };
  const transport = createTransport(audio, {
    now: () => clock.state.now,
    schedule: clock.timers.setTimeout,
    cancel: clock.timers.clearTimeout,
  });
  const events = [];
  for (const name of ['play', 'pause', 'ended', 'seeked']) transport.on(name, () => events.push(name));
  const positionAfter = seconds => {
    clock.advance(seconds);
    return transport.position();
  };
  const silent = length => {
    transport.useSilent(length);
    return transport;
  };
  const playSilent = async (length, seconds = 0) => {
    await silent(length).play();
    if (seconds) clock.advance(seconds);
    return transport;
  };
  const seekTo = seconds => {
    transport.seek(seconds);
    return transport.position();
  };
  const useVideo = (source, start) => {
    transport.useVideo(source, start);
    return transport;
  };
  const setOffset = seconds => {
    transport.setVideoOffset(seconds);
    return transport.videoOffset;
  };
  function clip(length) {
    const video = fakeVideo(length),
      at = seconds => {
        video.time = seconds;
        return transport;
      };
    const seek = seconds => {
      transport.seek(seconds);
      return video.time;
    };
    return { video, at, seek };
  }
  return { transport, audio, events, clock, silent, playSilent, positionAfter, seekTo, setOffset, useVideo, clip };
}
suite
  .from('nothing plays until a source with a length is chosen', setup, async ({ transport, silent }) => {
    expectAll.equal(transport.kind, 'none').equal(transport.ready, false);
    await assert.rejects(transport.play());
    expectAll.equal(silent(0).kind, 'silent').equal(transport.ready, false);
    await assert.rejects(transport.play());
    assert.equal(silent(NaN).duration(), 0);
  })
  .from(
    'the silent clock runs at the rate, pauses, seeks and stops itself at the end',
    setup,
    async ({ transport, events, silent, positionAfter, seekTo }) => {
      expectAll.equal(silent(10).ready, true).equal(transport.paused, true);
      await transport.play();
      expectAll.equal(transport.paused, false).equal(positionAfter(2), 2);
      transport.setRate(0.5);
      assert.equal(positionAfter(2), 3);
      transport.pause();
      expectAll.equal(positionAfter(5), 3).equal(seekTo(9), 9);
      transport.setRate(1);
      await transport.play();
      expectAll.equal(positionAfter(0.5), 9.5).equal(positionAfter(0.5), 10);
      expectAll.equal(transport.paused, true).deepEqual(events, ['play', 'pause', 'seeked', 'play', 'pause', 'ended']);
      await transport.play();
      assert.equal(transport.position(), 0, 'Replay from the end must start over as with audio');
    }
  )
  .from(
    'seeking while it runs keeps it running, within the song',
    setup,
    async ({ playSilent, positionAfter, seekTo }) => {
      await playSilent(10);
      expectAll.equal(seekTo(-3), 0).equal(positionAfter(1), 1).equal(seekTo(99), 10);
    }
  )
  .test('a silent seek reports once before returning, and only the last deadline can end the clock', async () => {
    for (const length of [0.5, 10, 90])
      for (const rate of [0.5, 1, 2])
        for (const playing of [true, false]) {
          const { transport, positionAfter, clock } = setup(),
            reports = [];
          transport.useSilent(length);
          transport.on('seeked', () => reports.push(transport.shownPosition()));
          if (playing) await transport.play();
          for (const to of [length + 1, -1, length / 2, 0, length / 4]) {
            transport.seek(to);
            expectAll
              .deepEqual(reports.splice(0), [Math.max(0, Math.min(length, to))])
              .equal(clock.pending(), Number(playing));
          }
          transport.setRate(rate);
          assert.equal(positionAfter(length / 2 / rate), (playing ? 0.75 : 0.25) * length);
          expectAll.equal(positionAfter(length / 4 / rate), playing ? length : length / 4).ok(transport.paused);
          assert.equal(clock.pending(), 0);
        }
  })
  .rows(
    'short backward reports never change the recorded time, and a real seek releases the display',
    () => pairs([-7200, -1, 0, 6.2, 86400], [0.001, 0.05, 0.24, 0.349, 0.351, 2]),
    ([offset, delay]) => {
      const { transport } = setup();
      let time = 6.25;
      transport.useVideo({ position: () => time, paused: false }, offset);
      const before = transport.shownSongTime();
      time -= delay;
      expectAll.equal(transport.songTime(), time - offset).equal(transport.position(), Math.max(0, time - offset));
      assert.equal(transport.shownSongTime(), delay < 0.35 ? before : time - offset);
      transport.notify('seeked');
      assert.equal(transport.shownSongTime(), time - offset);
    }
  );
suite
  .from(
    'a new length keeps the position, and stops a clock that is now past the end',
    setup,
    async ({ transport, events, silent, playSilent, positionAfter }) => {
      await playSilent(10, 4);
      expectAll.equal(silent(20).paused, false).equal(positionAfter(1), 5);
      expectAll.equal(silent(3).position(), 3).equal(transport.paused, true).deepEqual(events, ['play', 'pause']);
    }
  )
  .from(
    'audio takes over from the silent clock and hands back its position',
    setup,
    async ({ transport, audio, events, playSilent }) => {
      await playSilent(10, 1);
      audio.duration = 200;
      transport.useAudio();
      expectAll.equal(transport.kind, 'audio').deepEqual(events, ['play', 'pause']);
      expectAll
        .equal(transport.duration(), 200)
        .equal(audio.currentTime, 1, 'Start audio where the silent clock stopped');
      audio.currentTime = 42;
      await transport.play();
      await settled();
      expectAll
        .equal(transport.paused, false)
        .equal(transport.position(), 42)
        .deepEqual(events, ['play', 'pause', 'play']);
      transport.seek(500);
      assert.equal(audio.currentTime, 200);
      audio.currentTime = 7;
      transport.useSilent(10);
      assert.deepEqual(
        events,
        ['play', 'pause', 'play', 'pause'],
        'Emit pause once even when the audio element reports it later'
      );
      await settled();
      expectAll.deepEqual(events, ['play', 'pause', 'play', 'pause']).equal(audio.paused, true);
      expectAll.equal(transport.kind, 'silent').equal(transport.paused, true).equal(transport.position(), 7);
      const seen = events.length;
      audio.fire('seeked');
      assert.equal(events.length, seen, 'Ignore the audio element while the silent clock is active');
    }
  )
  .from(
    'a video player is the time, shifted by where the song starts in it',
    setup,
    async ({ transport, events, playSilent, setOffset, useVideo, clip }) => {
      const { video, at, seek } = clip(300);
      await playSilent(100, 2);
      expectAll.equal(useVideo(video, 30).kind, 'video').deepEqual(events, ['play', 'pause']);
      expectAll.equal(transport.ready, true).equal(transport.duration(), 270).equal(at(12).position(), 0);
      expectAll.equal(at(42.5).position(), 12.5).equal(transport.videoPosition(), 42.5).equal(seek(10), 40);
      await transport.play();
      assert.equal(transport.paused, false);
      transport.setRate(0.5);
      assert.equal(video.rate, 0.5);
      transport.notify('play');
      transport.notify('seeked');
      assert.deepEqual(
        events,
        ['play', 'pause', 'play', 'seeked'],
        'Forward player events only while the video is the active source'
      );
      assert.equal(setOffset(35), 35);
      expectAll
        .equal(transport.position(), 5)
        .deepEqual(events, ['play', 'pause', 'play', 'seeked', 'seeked'])
        .equal(setOffset(Number.NaN), 0);
      transport.setVideoOffset(35);
      transport.useSilent(100);
      expectAll
        .equal(video.paused, true, 'Stop the player when leaving video')
        .equal(transport.kind, 'silent')
        .equal(transport.position(), 5);
      const seen = events.length;
      transport.notify('play');
      assert.equal(events.length, seen);
      assert.equal(
        useVideo({ ...video, duration: () => 20, position: () => 0 }, 30).ready,
        false,
        'A video shorter than the offset has no playable song'
      );
      assert.equal(transport.duration(), 0);
    }
  )
  .from(
    'a video seek that switches to a silent clock cannot also seek the new source',
    setup,
    ({ transport, events }) => {
      for (const target of [0, 7.5, 120]) {
        transport.useVideo({ ...fakeVideo(200), time: 10, seek: () => transport.useSilent(60) }, 2);
        transport.seek(target);
        expectAll.equal(transport.kind, 'silent').equal(transport.position(), 8, 'Keep the song time at the switch');
        assert.deepEqual(events, [], 'The silent clock did not receive the video command');
      }
    }
  )
  .from(
    'before the song starts in a video its time is negative, and a negative start means the video begins mid-song',
    setup,
    ({ transport, silent, setOffset, useVideo, clip }) => {
      const { video, at, seek } = clip(200);
      transport.useVideo(video, 2);
      expectAll
        .equal(at(0.5).position(), 0, 'The song must remain unstarted during the two-second intro')
        .equal(transport.songTime(), -1.5);
      expectAll
        .equal(at(2.25).songTime(), 0.25)
        .equal(transport.position(), 0.25)
        .equal(setOffset(-12.5), -12.5, 'Video starts 12.5 s into the song');
      expectAll.equal(at(0).position(), 12.5).equal(transport.songTime(), 12.5).equal(transport.duration(), 212.5);
      expectAll.equal(seek(5), 0, 'Clamp unreachable song times to the start of the video').equal(seek(20), 7.5);
      expectAll
        .equal(setOffset(-9000), -7200, 'Clamp starts to the format limits')
        .equal(useVideo(video, 1e6).videoOffset, 86400);
      assert.equal(
        useVideo({ ...video, duration: () => 0 }, -12.5).ready,
        false,
        'A negative start cannot make a video ready before its length arrives'
      );
      expectAll
        .equal(transport.duration(), 0)
        .equal(silent(100).songTime(), transport.position(), 'Other sources have no time before the song');
    }
  )
  .from(
    "while a video plays the time drawn never runs back a little; what is recorded is the player's own; a jump, a seek or a pause lets it go",
    setup,
    ({ transport, silent, useVideo, clip }) => {
      const near = (a, b) => Math.abs(a - b) < 1e-9,
        { video, at } = clip(300),
        shownAt = seconds => at(seconds).shownPosition();
      useVideo(video, 2);
      video.paused = false;
      assert.ok(near(shownAt(13.6), 11.6), 'The estimate just crossed the line at 11.5 s');
      for (const late of [13.45, 13.5, 13.58]) {
        assert.ok(near(shownAt(late), 11.6));
        assert.ok(near(transport.shownSongTime(), 11.6));
        assert.ok(near(transport.position(), late - 2), 'Use the actual player time for taps and presses');
        assert.ok(near(transport.songTime(), late - 2));
      }
      assert.ok(near(shownAt(13.7), 11.7));
      assert.ok(near(shownAt(13.2), 11.2), 'Allow a jump-sized step backwards');
      const heldThenReleased = (release, after) => {
        video.paused = false;
        shownAt(50);
        release();
        assert.ok(near(shownAt(49.9), after()), String(release));
      };
      heldThenReleased(
        () => transport.notify('seeked'),
        () => 49.9 - transport.videoOffset
      );
      heldThenReleased(
        () => transport.notify('pause'),
        () => 49.9 - transport.videoOffset
      );
      heldThenReleased(
        () => transport.notify('ended'),
        () => 49.9 - transport.videoOffset
      );
      heldThenReleased(
        () => transport.setVideoOffset(3),
        () => 46.9
      ); // New start.
      transport.seek(10);
      assert.equal(transport.shownPosition(), 10, 'Honor the page’s backward seek');
      video.paused = false;
      shownAt(20);
      video.paused = true;
      assert.ok(near(shownAt(19.9), 16.9), 'Use the player position while paused');
      video.paused = false;
      shownAt(30);
      assert.ok(
        near(
          useVideo(
            {
              ...video,
              time: 29.9,
              position() {
                return this.time;
              },
            },
            3
          ).shownPosition(),
          26.9
        ),
        'Start the new video without a held position'
      );
      assert.equal(silent(100).shownPosition(), transport.position(), 'Use silent and audio time as reported');
    }
  );
