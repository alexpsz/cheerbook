'use strict'; // Generate drum tracks locally with known beats and bars, including noise, swing, drift and silence.
const { suite, checkEach, assert, expectAll } = require('./helpers.cjs'),
  { toMono, resample, estimateBeats } = require('../lib/beat');
const RATE = 11025;
/** Deterministic noise (mulberry32). */ function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function kick(out, rate, at, amp) {
  const start = Math.round(at * rate);
  let phase = 0;
  for (let i = 0; i < 0.25 * rate && start + i < out.length; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * (45 + 75 * Math.exp(-t / 0.03))) / rate;
    out[start + i] += amp * Math.sin(phase) * Math.exp(-t / 0.12);
  }
}
function noiseBurst(out, rate, at, amp, decay, next, bright) {
  const start = Math.round(at * rate);
  let previous = 0;
  for (let i = 0; i < 6 * decay * rate && start + i < out.length; i++) {
    const white = next() * 2 - 1;
    out[start + i] += amp * (bright ? white - previous : white) * Math.exp(-i / rate / decay);
    previous = white;
  }
}
function tone(out, rate, at, amp, hz, decay) {
  const start = Math.round(at * rate);
  for (let i = 0; i < 6 * decay * rate && start + i < out.length; i++)
    out[start + i] += amp * Math.sin((2 * Math.PI * hz * i) / rate) * Math.exp(-i / rate / decay);
}
// Anchor at offset. Ramp BPM from 1 − drift/2 to 1 + drift/2 times nominal. Swing at ⅔. Omit hits during pauses.
function drums({
  bpm,
  pattern,
  seconds = 40,
  offset = 1.37,
  noise = 0.03,
  seed = 1,
  drift = 0,
  swing = false,
  pause = null,
  rate = RATE,
}) {
  const out = new Float32Array(Math.round(seconds * rate)),
    next = random(seed),
    beats = [];
  for (let t = offset; t < seconds;) {
    beats.push(t);
    t += 60 / (bpm * (1 - drift / 2 + (drift * t) / seconds));
  }
  beats.forEach((t, i) => {
    if (pause && t >= pause[0] && t < pause[1]) return;
    const off = t + ((beats[i + 1] ?? t + 60 / bpm) - t) * (swing ? 2 / 3 : 1 / 2),
      down = i % 4 === 0;
    if (pattern === 'click') {
      tone(out, rate, t, down ? 0.8 : 0.4, down ? 1600 : 1000, 0.02);
      if (down) tone(out, rate, t, 0.4, 90, 0.05);
    } else if (pattern === 'kickhat') {
      kick(out, rate, t, down ? 0.9 : 0.5);
      noiseBurst(out, rate, off, 0.12, 0.03, next, true);
    } else if (pattern === 'backbeat') {
      if (i % 2 === 0) kick(out, rate, t, down ? 0.9 : 0.5);
      else {
        noiseBurst(out, rate, t, 0.3, 0.07, next, false);
        tone(out, rate, t, 0.25, 190, 0.06);
      }
      noiseBurst(out, rate, t, 0.06, 0.025, next, true);
      noiseBurst(out, rate, off, 0.06, 0.025, next, true);
    } else if (pattern === 'bassline') {
      kick(out, rate, t, 0.5); // Equal kicks on every beat: only the bass note, changing at each bar line, shows the bars.
      noiseBurst(out, rate, off, 0.1, 0.03, next, true);
      if (down) {
        const hz = [55, 73.4, 61.7, 82.4][(i / 4) % 4];
        tone(out, rate, t, 0.25, hz, 0.6);
        tone(out, rate, t, 0.12, hz * 4, 0.6);
        tone(out, rate, t, 0.08, hz * 5, 0.6);
      }
    }
  });
  for (let i = 0; i < out.length; i++) out[i] += noise * (next() * 2 - 1);
  return { samples: out, beats, bars: beats.filter((_, i) => i % 4 === 0) };
}
const distance = (time, list) => Math.min(...list.map(other => Math.abs(time - other))),
  share = (list, ok) => list.filter(ok).length / list.length;
/** The common checks: tempo within 1 %, anchor on a bar line, beats and downbeats on the grid. */ function assertGrid(
  result,
  track,
  bpm,
  label
) {
  assert.ok(result, `${label}: no result`);
  assert.ok(Math.abs(result.bpm / bpm - 1) < 0.01, `${label}: ${result.bpm} BPM`);
  assert.ok(Math.abs(result.beat - 60 / result.bpm) < 1e-3, label);
  assert.ok(
    distance(result.anchor, track.bars) <= 0.04,
    `${label}: anchor ${result.anchor} is ${distance(result.anchor, track.bars)} s from a bar line`
  );
  assert.ok(share(result.beats, time => distance(time, track.beats) <= 0.04) >= 0.95, `${label}: beats off the grid`);
  assert.ok(
    share(result.downbeats, time => distance(time, track.bars) <= 0.04) >= 0.95,
    `${label}: downbeats off the bar lines`
  );
  assert.ok(
    result.beats.every((time, i) => i === 0 || time > result.beats[i - 1]),
    `${label}: beats not ascending`
  );
  assert.ok(result.confidence > 0.5 && result.confidence <= 1, `${label}: confidence ${result.confidence}`);
  assert.ok(result.downbeatConfidence >= 0 && result.downbeatConfidence <= 1, label);
}

suite
  .from(
    'toMono averages the channels over the shortest length',
    () => toMono([Float32Array.of(1, 0.5, 0.25), [0, 0.5]]),
    mono => {
      assert.ok(mono instanceof Float32Array);
      assert.deepEqual(Array.from(mono), [0.5, 0.5]);
      const single = Float32Array.of(0.1, 0.2),
        copy = toMono([single]);
      expectAll.notEqual(copy, single).deepEqual(copy, Float32Array.of(0.1, 0.2));
      assert.equal(toMono([]).length, 0);
      assert.throws(() => toMono(Float32Array.of(1)), TypeError);
    }
  )
  .test('resample keeps the band and removes what would alias', () => {
    const sine = (hz, rate, seconds) =>
      Float32Array.from({ length: rate * seconds }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate));
    const level = samples => {
      let sum = 0,
        n = 0;
      for (let i = 2000; i < samples.length - 2000; i++) {
        sum += samples[i] ** 2;
        n++;
      }
      return Math.sqrt((2 * sum) / n);
    };
    checkEach(
      [44100, 48000, 22050],
      from => resample(sine(1000, from, 1), from, RATE),
      (down, from) => {
        expectAll.equal(down.length, RATE).ok(Math.abs(level(down) - 1) < 0.01, `${from}: 1 kHz level ${level(down)}`);
        assert.ok(level(resample(sine(8000, from, 1), from, RATE)) < 0.001, `${from}: 8 kHz leaks through`);
      }
    );
    const slow = resample(sine(100, 44100, 1), 44100, RATE);
    assert.ok(
      Math.abs(slow[5000] - Math.sin((2 * Math.PI * 100 * 5000) / RATE)) < 0.01,
      'A 100 Hz sine must stay in phase after resampling'
    );
    assert.deepEqual(resample(Float32Array.of(1, 2, 3), 8000, 8000), Float32Array.of(1, 2, 3));
    assert.deepEqual(resample(Float32Array.of(0, 1), 1, 2), Float32Array.of(0, 0.5, 1, 1));
    assert.throws(() => resample(Float32Array.of(0), 0, RATE), RangeError);
    assert.throws(() => resample(Float32Array.of(0), 44100, NaN), RangeError);
  });
for (const pattern of ['click', 'kickhat'])
  for (const [bpm, offset] of [
    [92, 1.37],
    [120, 0.81],
    [150, 2.05],
    [174, 1.13],
  ]) {
    suite.from(
      `${pattern} track at ${bpm} BPM: tempo, beats and bar lines`,
      () => drums({ bpm, pattern, offset, seed: bpm }),
      track => {
        assertGrid(estimateBeats(track.samples, RATE), track, bpm, `${pattern} ${bpm}`);
      }
    );
  }
suite
  .rows(
    'kick-snare backbeats keep their tempo octave, fast and slow',
    () => [92, 128, 174, 186],
    bpm => {
      const track = drums({ bpm, pattern: 'backbeat', seed: bpm });
      assertGrid(estimateBeats(track.samples, RATE), track, bpm, `backbeat ${bpm}`);
    }
  )
  .rows(
    'bar lines found from bass-note changes alone',
    () => [118, 164],
    bpm => {
      const track = drums({ bpm, pattern: 'bassline', offset: 0.6, seed: bpm });
      assertGrid(estimateBeats(track.samples, RATE), track, bpm, `bassline ${bpm}`);
    }
  )
  .from(
    'swing, slight drift, heavy noise and a break',
    () => drums({ bpm: 132, pattern: 'kickhat', swing: true, seed: 3 }),
    swung => {
      assertGrid(estimateBeats(swung.samples, RATE), swung, 132, 'swing 132');
      const drifting = drums({ bpm: 120, pattern: 'kickhat', drift: 0.03, seconds: 60, seed: 4 }); // Mean tempo, tracking each beat over 60 s.
      assertGrid(estimateBeats(drifting.samples, RATE), drifting, 120, 'drift 120');
      const noisy = drums({ bpm: 140, pattern: 'backbeat', noise: 0.2, seed: 5 });
      assertGrid(estimateBeats(noisy.samples, RATE), noisy, 140, 'noisy 140');
      const pause = [25, 25 + (32 * 60) / 92],
        broken = drums({ bpm: 92, pattern: 'kickhat', seconds: 60, pause, seed: 6 });
      const result = estimateBeats(broken.samples, RATE);
      assertGrid(result, broken, 92, 'break 92');
      assert.equal(
        result.beats.filter(time => time > pause[0] - 0.1 && time < pause[1] - 0.1).length,
        32,
        'Beat and bar alignment across 8 drumless bars'
      );
    }
  )
  .from(
    'other sample rates give the same grid, directly or resampled',
    () => drums({ bpm: 150, pattern: 'backbeat', rate: 44100, seed: 7 }),
    track => {
      const direct = estimateBeats(track.samples, 44100),
        resampled = estimateBeats(resample(track.samples, 44100, RATE), RATE);
      assertGrid(direct, track, 150, '44.1 kHz');
      assertGrid(resampled, track, 150, '44.1 kHz resampled');
      assert.ok(Math.abs(direct.anchor - resampled.anchor) <= 0.01);
    }
  )
  .from(
    'the tempo range chooses the octave',
    () => drums({ bpm: 92, pattern: 'kickhat', seed: 8 }),
    slow => {
      const doubled = estimateBeats(slow.samples, RATE, { minBpm: 100, maxBpm: 200 });
      assert.ok(Math.abs(doubled.bpm / 184 - 1) < 0.01, `${doubled.bpm}`);
      // Kicks on every beat, the first of each bar louder: the half-tempo beats fall on beats 1 and 3.
      const fast = drums({ bpm: 174, pattern: 'kickhat', seed: 9 }),
        halved = estimateBeats(fast.samples, RATE, { minBpm: 60, maxBpm: 120 });
      assert.ok(Math.abs(halved.bpm / 87 - 1) < 0.01, `${halved.bpm}`);
      assert.ok(distance(halved.anchor, fast.bars) <= 0.04);
      // A backbeat forced to half tempo keeps the tempo; which pair of beats it lands on is open.
      const backbeat = drums({ bpm: 174, pattern: 'backbeat', seed: 9 }),
        half = estimateBeats(backbeat.samples, RATE, { minBpm: 60, maxBpm: 120 });
      assert.ok(Math.abs(half.bpm / 87 - 1) < 0.01, `${half.bpm}`);
      assert.ok(share(half.beats, time => distance(time, backbeat.beats) <= 0.04) >= 0.95);
    }
  )
  .test('no pulse gives null: silence, noise, a steady tone, too short', () => {
    assert.equal(estimateBeats(new Float32Array(30 * RATE), RATE), null);
    checkEach([1, 2, 3], random, (next, seed) => {
      const noise = Float32Array.from({ length: 30 * RATE }, () => 0.3 * (next() * 2 - 1));
      assert.equal(estimateBeats(noise, RATE), null, `white noise ${seed}`);
    });
    const hum = Float32Array.from({ length: 30 * RATE }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / RATE));
    expectAll
      .equal(estimateBeats(hum, RATE), null)
      .equal(estimateBeats(drums({ bpm: 120, pattern: 'kickhat', seconds: 5 }).samples, RATE), null);
  })
  .from(
    'estimateBeats refuses bad arguments',
    () => new Float32Array(10 * RATE),
    samples => {
      assert.throws(() => estimateBeats(null, RATE), TypeError);
      assert.throws(() => estimateBeats(samples, 2000), RangeError);
      assert.throws(() => estimateBeats(samples, RATE, { minBpm: 150, maxBpm: 100 }), RangeError);
      assert.throws(() => estimateBeats(samples, RATE, { minBpm: 0 }), RangeError);
      assert.throws(() => estimateBeats(samples, RATE, { maxBpm: 1e6 }), RangeError);
      assert.throws(() => estimateBeats(samples, RATE, { minBpm: NaN }), RangeError);
      assert.equal(estimateBeats(samples, RATE, null), null);
    }
  )
  .from(
    'a 240 s track at 11025 Hz is analysed in well under 3 s',
    () => drums({ bpm: 168, pattern: 'backbeat', seconds: 240, seed: 10 }),
    (track, t) => {
      const started = performance.now(),
        result = estimateBeats(track.samples, RATE),
        elapsed = performance.now() - started;
      t.diagnostic(`240 s analysed in ${elapsed.toFixed(0)} ms`);
      assertGrid(result, track, 168, '240 s');
      assert.ok(elapsed < 3000, `${elapsed} ms`);
    }
  );
