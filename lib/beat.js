'use strict';
// Track 4/4 bars using Ellis (2007), “Beat tracking by dynamic programming”.
// Seed tempo from mel-band flux autocorrelation, reject offbeats and refit supported attacks.
// Stored spectra cost about 14 KB/s regardless of the input rate.
const MIN_SECONDS = 6; // Shorter audio cannot show a steady tempo.
const ANALYSIS_BOTTOM = 30,
  ANALYSIS_TOP = 5500,
  BANDS = 32; // Keep the same frequencies at every input rate.
const LOW_TOP = 200; // Kick and bass, also used separately to locate the downbeat.
const REGIONS = [
  [LOW_TOP, 1],
  [800, 1],
  [2500, 0.6],
  [Infinity, 0.3],
]; // Upper edge (Hz) and onset weight.
const FLOOR_PERCENTILE = 0.3; // A band's quiet level: this share of its frames are quieter.
const FLOOR_DB = 80; // Floors never go further than this below the loudest band.
const PRIOR_LOW = 80,
  PRIOR_HIGH = 160,
  PRIOR_WIDTH = 0.5; // BPM, BPM, octaves.
const EVEN_BEATS = 0.4,
  EVEN_BEATS_FAST = 0.55; // Demand more even accents above PRIOR_HIGH to reject off-beats.
const TIGHTNESS = 100; // How strongly the tracker keeps the period (Ellis's alpha).
const MIN_PULSE = 0.1; // Autocorrelation below this at the best lag: no usable pulse.
const MIN_BEATS = 8;
const WEAK_BEAT = 0.4; // A beat with less onset than this share of the median beat's is re-spaced.
const DOWNBEAT_MARGIN = 8; // Standard errors between the best and second phase for full downbeat confidence.
const LATENCY = 0.007; // Synthetic kicks, snares and clicks at 70–190 BPM place the flux peak 7 ms before the attack.
/** Average channels into a new Float32Array, stopping at the shortest. No channels gives no samples. */ function toMono(
  channels
) {
  if (!Array.isArray(channels)) throw new TypeError('toMono expects an array of channels');
  if (!channels.length) return new Float32Array(0);
  let length = Infinity;
  for (const channel of channels) length = Math.min(length, channel.length);
  const out = new Float32Array(length),
    scale = 1 / channels.length;
  for (const channel of channels) for (let i = 0; i < length; i++) out[i] += channel[i];
  if (scale !== 1) for (let i = 0; i < length; i++) out[i] *= scale;
  return out;
}
/** Dot product at an integer offset, counting samples beyond the signal as zero. */ function dot(
  samples,
  first,
  weights
) {
  const end = Math.min(weights.length, samples.length - first);
  let sum = 0;
  for (let i = Math.max(0, -first); i < end; i++) sum += samples[first + i] * weights[i];
  return sum;
}
// Resample mono audio in Hz, rounding the new length to the nearest sample. Interpolate linearly up,
// use a Blackman-windowed sinc down. At 11,025 Hz the filter is flat to 3 kHz and below −60 dB from 7 kHz.
function resample(samples, fromRate, toRate) {
  if (!(fromRate > 0 && toRate > 0 && Number.isFinite(fromRate) && Number.isFinite(toRate)))
    throw new RangeError('resample needs positive sample rates');
  const n = samples.length,
    outLength = Math.round((n * toRate) / fromRate),
    out = new Float32Array(outLength),
    ratio = fromRate / toRate;
  if (ratio === 1) {
    out.set(samples);
    return out;
  }
  if (ratio < 1) {
    for (let m = 0; m < outLength; m++) {
      const x = m * ratio,
        i = Math.floor(x),
        f = x - i,
        a = i < n ? samples[i] : 0,
        b = i + 1 < n ? samples[i + 1] : a;
      out[m] = a + (b - a) * f;
    }
    return out;
  }
  // One unit-gain filter per fractional sample, in steps of 1/256. Integer ratios only use phase zero.
  const phases = 256,
    zeros = 6,
    cutoff = 0.45 / ratio,
    half = Math.ceil(zeros / (2 * cutoff)),
    taps = 2 * half;
  const weights = new Float32Array((Number.isInteger(ratio) ? 1 : phases + 1) * taps),
    ready = new Uint8Array(phases + 1);
  function prepare(phase, offset) {
    const fraction = phase / phases;
    let sum = 0;
    for (let j = 0; j < taps; j++) {
      const t = j - half + 1 - fraction,
        x = 2 * cutoff * t,
        sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const window =
        Math.abs(t) >= half
          ? 0
          : 0.42 + 0.5 * Math.cos((Math.PI * t) / half) + 0.08 * Math.cos((2 * Math.PI * t) / half);
      const gain = sinc * window;
      weights[offset + j] = gain;
      sum += gain;
    }
    for (let j = 0; j < taps; j++) weights[offset + j] /= sum;
  }
  for (let m = 0; m < outLength; m++) {
    const x = m * ratio,
      base = Math.floor(x),
      phase = Math.round((x - base) * phases),
      offset = phase * taps;
    if (!ready[phase]) {
      prepare(phase, offset);
      ready[phase] = 1;
    }
    const first = base - half + 1,
      end = Math.min(taps, n - first);
    let acc = 0,
      j = Math.max(0, -first);
    for (; j + 1 < end; j += 2) {
      // Preserve addition order so every sample rounds identically.
      acc += samples[first + j] * weights[offset + j];
      acc += samples[first + j + 1] * weights[offset + j + 1];
    }
    if (j < end) acc += samples[first + j] * weights[offset + j];
    out[m] = acc;
  }
  return out;
}
/** Pack two real, windowed frames into a single radix-2 transform. */ function frameFFT(samples, size) {
  const window = new Float64Array(size),
    reverse = new Uint32Array(size),
    cos = new Float64Array(size / 2),
    sin = new Float64Array(size / 2);
  for (let i = 0; i < size; i++) {
    reverse[i] = (reverse[i >>> 1] >>> 1) + (i & 1) * (size / 2);
    const angle = (2 * Math.PI * i) / size;
    window[i] = 0.5 - 0.5 * Math.cos(angle);
    if (i < size / 2) {
      cos[i] = Math.cos(angle);
      sin[i] = -Math.sin(angle);
    }
  }
  const load = (out, start) => {
    // Load in bit-reversed order so the butterflies can start immediately.
    const lo = Math.max(0, -start),
      hi = Math.min(size, samples.length - start);
    if (lo || hi < size) out.fill(0);
    for (let i = lo; i < hi; i++) out[reverse[i]] = samples[start + i] * window[i];
  };
  return (re, im, first, second) => {
    load(re, first);
    if (second) load(im, first + size / 4);
    else im.fill(0);
    for (let span = 2; span <= size; span <<= 1) {
      const half = span >> 1,
        step = size / span;
      for (let start = 0; start < size; start += span)
        for (let k = 0, w = 0; k < half; k++, w += step) {
          const a = start + k,
            b = a + half,
            wr = cos[w],
            wi = sin[w],
            xr = re[b] * wr - im[b] * wi,
            xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
    }
  };
}
function peak(values, from = 0, to = values.length) {
  let high = 0;
  for (let i = Math.max(0, from), end = Math.min(to, values.length); i < end; i++)
    if (values[i] > high) high = values[i];
  return high;
}
const mel = hz => 2595 * Math.log10(1 + hz / 700);
/** Band levels in dB, positive spectral flux and bass power at each hop, or null for silence. */ function onsetFeatures(
  samples,
  sampleRate
) {
  const length = samples.length;
  let first = 0;
  while (first < length && !(Math.abs(samples[first]) > 1e-4)) first++;
  if (first === length) return null;
  const size = 2 ** Math.round(Math.log2(0.046 * sampleRate)),
    hop = size / 4,
    half = size / 2,
    frames = Math.floor(length / hop) + 1;
  const binHz = sampleRate / size,
    firstBin = Math.max(1, Math.ceil(ANALYSIS_BOTTOM / binHz));
  const lastBin = Math.min(half, Math.floor(Math.min(sampleRate / 2, ANALYSIS_TOP) / binHz)),
    lowLast = Math.min(lastBin, Math.floor(LOW_TOP / binHz));
  const bandOf = new Int32Array(half + 1).fill(-1),
    melLow = mel(firstBin * binHz),
    melHigh = mel(lastBin * binHz) + 1e-9;
  const regions = REGIONS.map(([top, share]) => ({ top, share, bands: [] })); // Split across occupied bands only so hi-hats can't swamp the kick.
  for (let k = firstBin; k <= lastBin; k++) {
    const band = Math.min(BANDS - 1, Math.floor(((mel(k * binHz) - melLow) / (melHigh - melLow)) * BANDS));
    bandOf[k] = band;
    if (bandOf[k - 1] === band) continue; // Frequency bins visit each band in order.
    const hz = 700 * (10 ** ((melLow + ((band + 0.5) / BANDS) * (melHigh - melLow)) / 2595) - 1);
    regions.find(region => hz < region.top).bands.push(band);
  }
  const total = regions.reduce((sum, { share, bands }) => (bands.length ? sum + share : sum), 0),
    weight = new Float64Array(BANDS);
  for (const { share, bands } of regions) for (const band of bands) weight[band] = share / bands.length / total;
  const fft = frameFFT(samples, size),
    re = new Float64Array(size),
    im = new Float64Array(size),
    level = new Float32Array(frames * BANDS),
    low = new Float32Array(frames);
  for (let t = 0; t < frames; t += 2) {
    const second = t + 1 < frames;
    fft(re, im, t * hop - half, second);
    const rowA = t * BANDS,
      rowB = rowA + BANDS; // Two real frames: X1[k] = (Z[k] + conj Z[N−k])/2, X2[k] = (Z[k] − conj Z[N−k])/2i.
    for (let k = firstBin; k <= lastBin; k++) {
      const j = (size - k) & (size - 1),
        ar = re[k] + re[j],
        ai = im[k] - im[j],
        br = im[k] + im[j],
        bi = re[j] - re[k];
      const powerA = 0.25 * (ar * ar + ai * ai),
        powerB = 0.25 * (br * br + bi * bi),
        band = bandOf[k];
      level[rowA + band] += powerA;
      if (second) level[rowB + band] += powerB;
      if (k <= lowLast) {
        low[t] += powerA;
        if (second) low[t + 1] += powerB;
      }
    }
  }
  const silence = peak(level) * 10 ** (-FLOOR_DB / 10) + 1e-30; // Floor steady noise per band within FLOOR_DB of the loudest band.
  const stride = Math.max(1, Math.floor(frames / 4096)),
    sample = new Float32Array(Math.ceil(frames / stride)),
    floors = new Float64Array(BANDS);
  for (let band = 0; band < BANDS; band++) {
    for (let i = 0; i < sample.length; i++) sample[i] = level[i * stride * BANDS + band];
    floors[band] = Math.max(silence, sample.sort()[Math.floor(sample.length * FLOOR_PERCENTILE)]);
  }
  const envelope = new Float32Array(frames);
  for (let t = 0; t < frames; t++) {
    let rise = 0;
    for (let band = 0, i = t * BANDS; band < BANDS; band++, i++) {
      level[i] = 10 * Math.log10(level[i] + floors[band]);
      if (t && level[i] > level[i - BANDS]) rise += (level[i] - level[i - BANDS]) * weight[band]; // Read back the rounded Float32 for both frames.
    }
    envelope[t] = rise;
  }
  return { envelope, level, low, frames, fps: sampleRate / hop };
}
/** Remove slow swells for autocorrelation. All candidate tempos share the original envelope’s scale. */ function envelopeStats(
  envelope,
  radius
) {
  const n = envelope.length,
    prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + envelope[i];
  const mean = prefix[n] / n,
    centered = new Float32Array(n);
  let variance = 0;
  for (let i = 0; i < n; i++) {
    variance += (envelope[i] - mean) ** 2;
    const lo = Math.max(0, i - radius),
      hi = Math.min(n, i + radius + 1);
    centered[i] = envelope[i] - (prefix[hi] - prefix[lo]) / (hi - lo);
  }
  return { centered, scale: 1 / (Math.sqrt(variance / Math.max(1, n - 1)) || 1) };
}
/** Normalised autocorrelation for lags 0…maxLag (each lag divided by its overlap). */ function autocorrelation(
  x,
  maxLag
) {
  const n = x.length,
    r = new Float64Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag && lag < n; lag++) r[lag] = dot(x, lag, x) / (n - lag);
  const zero = r[0] || 1;
  for (let lag = 0; lag <= maxLag; lag++) r[lag] /= zero;
  return r;
}
/** Linear interpolation of r at a fractional lag. */ function at(r, lag) {
  const i = Math.floor(lag);
  if (i < 0) return r[0];
  return i + 1 >= r.length ? r[r.length - 1] : r[i] + (r[i + 1] - r[i]) * (lag - i);
}
function tempoPrior(bpm) {
  if (bpm >= PRIOR_LOW && bpm <= PRIOR_HIGH) return 1;
  const octaves = bpm < PRIOR_LOW ? Math.log2(PRIOR_LOW / bpm) : Math.log2(bpm / PRIOR_HIGH);
  return Math.exp(-0.5 * (octaves / PRIOR_WIDTH) ** 2);
}
/** Sub-frame location of the parabola through a peak and its two neighbours. */ function peakPosition(values, i) {
  if (i === 0 || i === values.length - 1) return i;
  const left = values[i - 1],
    right = values[i + 1],
    curve = left - 2 * values[i] + right;
  return curve < 0 ? i + Math.max(-0.5, Math.min(0.5, (0.5 * (left - right)) / curve)) : i;
}
/** The best period in frames by prior-weighted autocorrelation, or null. */ function bestLag(r, fps, minBpm, maxBpm) {
  const lo = Math.max(2, Math.ceil((60 * fps) / maxBpm)),
    hi = Math.min(r.length - 2, Math.floor((60 * fps) / minBpm));
  let best = -1,
    bestScore = 0;
  for (let lag = lo; lag <= hi; lag++) {
    if (!(r[lag] > 0 && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1])) continue;
    const score = r[lag] * tempoPrior((60 * fps) / lag);
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  return best < 0 ? null : peakPosition(r, best);
}
/** The envelope scaled to unit deviation and smoothed with a Gaussian of period/32 frames (Ellis). */ function localScore(
  envelope,
  period,
  scale
) {
  const sigma = Math.max(0.5, period / 32),
    reach = Math.ceil(3 * sigma),
    kernel = new Float64Array(2 * reach + 1);
  for (let k = -reach; k <= reach; k++) kernel[k + reach] = Math.exp(-0.5 * (k / sigma) ** 2);
  const out = new Float32Array(envelope.length);
  for (let i = 0; i < out.length; i++) out[i] = dot(envelope, i - reach, kernel) * scale;
  return out;
}
const upperMedian = values => values.slice().sort((a, b) => a - b)[values.length >> 1];
/** Ellis's dynamic programme: beat frames best explaining the score at about `period` frames apart. */ function trackBeats(
  score,
  period
) {
  const n = score.length,
    lo = Math.max(1, Math.round(period / 2)),
    hi = Math.max(lo + 1, Math.round(period * 2)),
    penalty = new Float64Array(hi + 1);
  for (let d = lo; d <= hi; d++) penalty[d] = TIGHTNESS * Math.log(d / period) ** 2;
  const total = new Float64Array(score),
    back = new Int32Array(n).fill(-1),
    threshold = 0.01 * peak(score);
  let started = false;
  for (let t = lo; t < n; t++) {
    let best = -Infinity,
      from = -1;
    for (let d = lo, end = Math.min(hi, t); d <= end; d++) {
      const value = total[t - d] - penalty[d];
      if (value > best) {
        best = value;
        from = t - d;
      }
    }
    if (from < 0) continue;
    total[t] += best;
    if (started || score[t] >= threshold) {
      back[t] = from;
      started = true;
    }
  }
  const peaks = []; // The last beat: the last local maximum of the running total that is not weak.
  for (let t = 1; t < n - 1; t++) if (total[t] > total[t - 1] && total[t] >= total[t + 1]) peaks.push(t);
  if (!peaks.length) return [];
  const minimum = 0.5 * upperMedian(peaks.map(t => total[t])),
    last = peaks.findLast(t => total[t] >= minimum) ?? peaks.at(-1),
    beats = [];
  for (let t = last; t >= 0; t = back[t]) beats.push(t);
  beats.reverse();
  const cut = upperMedian(beats.map(t => score[t])) / 3,
    kept = t => !(score[t] < cut); // Median resists downbeat accents that inflate a mean.
  return beats.slice(beats.findIndex(kept), beats.findLastIndex(kept) + 1);
}
/** The strongest envelope frame within `reach` of a tracked beat frame. */ function peakNear(envelope, t, reach) {
  let best = t;
  for (let j = Math.max(1, t - reach); j <= Math.min(envelope.length - 2, t + reach); j++)
    if (envelope[j] > envelope[best]) best = j;
  return best;
}
/** Measured attacks, in fractional frames. Only these can anchor a fitted or interpolated beat. */ function measuredBeats(
  frames,
  envelope,
  period
) {
  const reach = Math.max(1, Math.round(period / 16)),
    positions = frames.map(t => peakPosition(envelope, peakNear(envelope, t, reach)));
  const support = positions.map(p => envelope[peakNear(envelope, Math.round(p), reach)]),
    cut = WEAK_BEAT * upperMedian(support);
  return positions.filter((_, i) => support[i] >= cut);
}
const beatCount = (span, period) => Math.max(1, Math.round(span / period));
/** Count whole beats across each break, fit a line through the measured attacks, then refit without outliers. */ function fitPeriod(
  positions,
  period
) {
  if (positions.length < 2) return period;
  const xs = [0];
  for (let i = 1; i < positions.length; i++) xs.push(xs[i - 1] + beatCount(positions[i] - positions[i - 1], period));
  const fit = keep => {
    let n = 0,
      sx = 0,
      sy = 0,
      sxx = 0,
      sxy = 0;
    xs.forEach((x, j) => {
      if (!keep(j)) return;
      const y = positions[j];
      n++;
      sx += x;
      sy += y;
      sxx += x * x;
      sxy += x * y;
    });
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    return { origin: (sy - slope * sx) / n, period: slope };
  };
  const first = fit(() => true),
    second = fit(j => Math.abs(positions[j] - (first.origin + first.period * xs[j])) <= 0.25 * first.period);
  return [second.period, first.period].find(p => Number.isFinite(p) && p > 0) ?? period;
}
/** Interpolate only between measured beats. The downbeat analysis counts measured accents only. */ function regularize(
  measured,
  period
) {
  const positions = [],
    measuredIndices = measured.map((position, i) => {
      const previous = measured[i - 1] ?? position,
        span = position - previous,
        count = beatCount(span, period);
      for (let k = 1; k < count; k++) positions.push(previous + (span * k) / count);
      return positions.push(position) - 1;
    });
  return { positions, measuredIndices };
}
/** A weak/strong ratio near zero flags off-beats. Adjacent pairs tolerate a phase slip in a break. */ function alternation(
  envelope,
  beats
) {
  let weaker = 0,
    stronger = 0,
    before = -1;
  for (const t of beats) {
    const strength = peak(envelope, t - 2, t + 3);
    if (before >= 0) {
      weaker += Math.min(before, strength);
      stronger += Math.max(before, strength);
    }
    before = strength;
  }
  return stronger > 0 ? weaker / stronger : 1;
}
/** Score each bar phase by bass accents and spectral changes, using only measured beats for evidence. */
function downbeatPhase(features, beats, measuredIndices) {
  const { low, level, frames } = features,
    count = beats.length,
    lowMean = low.reduce((sum, power) => sum + power, 0) / frames || 1;
  const accent = new Float64Array(count),
    novelty = new Float64Array(count),
    previous = new Float64Array(BANDS),
    current = new Float64Array(BANDS);
  for (let i = 0; i < count; i++) {
    const t = beats[i];
    accent[i] = Math.log(1 + peak(low, t - 1, t + 4) / lowMean);
    const end = Math.max(t + 1, Math.min(frames, beats[i + 1] ?? 2 * t - beats[i - 1]));
    current.fill(0);
    for (let f = t; f < end; f++) for (let b = 0; b < BANDS; b++) current[b] += level[f * BANDS + b];
    let distance = 0;
    for (let b = 0; b < BANDS; b++) {
      current[b] /= end - t;
      if (i) distance += (current[b] - previous[b]) ** 2;
    }
    novelty[i] = Math.sqrt(distance / BANDS);
    previous.set(current);
  }
  novelty[0] = novelty[1] ?? 0;
  const typical = upperMedian(novelty) || 1;
  for (let i = 0; i < count; i++) novelty[i] = Math.log(1 + novelty[i] / typical);
  const standardized = values => {
    // Remove the local four-beat mean before comparing phase means in standard errors.
    const sums = [0, 0, 0, 0],
      squares = [0, 0, 0, 0],
      counts = [0, 0, 0, 0];
    for (const i of measuredIndices) {
      if (i < 2 || i + 2 >= count) continue;
      const x = values[i] - (0.5 * values[i - 2] + values[i - 1] + values[i] + values[i + 1] + 0.5 * values[i + 2]) / 4;
      sums[i % 4] += x;
      squares[i % 4] += x * x;
      counts[i % 4]++;
    }
    let n = 0,
      total = 0;
    for (let p = 0; p < 4; p++) {
      n += counts[p];
      total += squares[p] - (counts[p] ? sums[p] ** 2 / counts[p] : 0);
    }
    const deviation = Math.sqrt(total / Math.max(1, n - 4));
    return sums.map((sum, p) =>
      deviation > 0 && counts[p] ? sum / counts[p] / (deviation / Math.sqrt(counts[p])) : 0
    );
  };
  const a = standardized(accent),
    d = standardized(novelty),
    scores = a.map((value, p) => value + d[p]),
    order = [0, 1, 2, 3].sort((x, y) => scores[y] - scores[x]);
  return { phase: order[0], margin: scores[order[0]] - scores[order[1]] };
}
const clamp01 = x => Math.max(0, Math.min(1, x)),
  round = (x, places) => Math.round(x * 10 ** places) / 10 ** places;
function estimateBeats(samples, sampleRate, options) {
  // Mono PCM ≥4 kHz. BPM bounds resolve octaves. Seconds, scores 0–1. No pulse gives null.
  const { minBpm = 60, maxBpm = 200 } = options || {};
  if (!samples || typeof samples.length !== 'number') throw new TypeError('estimateBeats expects an array of samples');
  if (!(Number.isFinite(sampleRate) && sampleRate >= 4000))
    throw new RangeError('estimateBeats needs a sample rate of at least 4000 Hz');
  if (!(minBpm >= 20 && maxBpm <= 400 && maxBpm > minBpm))
    throw new RangeError('estimateBeats needs 20 <= minBpm < maxBpm <= 400');
  if (samples.length < MIN_SECONDS * sampleRate) return null;
  const features = onsetFeatures(samples, sampleRate);
  if (!features) return null;
  const { envelope, fps } = features,
    bpmOf = lag => (60 * fps) / lag,
    { centered, scale } = envelopeStats(envelope, Math.round(fps));
  const r = autocorrelation(centered, Math.ceil((60 * fps) / minBpm) + 2),
    lag = bestLag(r, fps, minBpm, maxBpm);
  if (lag === null || at(r, lag) < MIN_PULSE) return null;
  let period = lag; // Track at the fastest level of this tempo family within range, then halve while alternate beats are off-beats.
  while (bpmOf(period / 2) <= maxBpm) period /= 2;
  function track(period, refit = false) {
    const frames = trackBeats(localScore(envelope, period, scale), period);
    if (frames.length < MIN_BEATS) return null;
    if (!refit && bpmOf(period * 2) >= minBpm && frames.length >= 2 * MIN_BEATS) {
      const minimum = bpmOf(period) > PRIOR_HIGH ? EVEN_BEATS_FAST : EVEN_BEATS;
      if (!(alternation(envelope, frames) >= minimum)) return track(period * 2);
    }
    const measured = measuredBeats(frames, envelope, period),
      fitted = fitPeriod(measured, period);
    return !refit && fitted > 0.8 * period && fitted < 1.25 * period ? track(fitted, true) : { measured, fitted }; // Correct the period once.
  }
  const result = track(period);
  if (!result) return null;
  const { positions, measuredIndices } = regularize(result.measured, result.fitted);
  if (positions.length < MIN_BEATS) return null;
  const beatSeconds = result.fitted / fps,
    times = positions.map(p => p / fps + LATENCY);
  const { phase, margin } = downbeatPhase(features, positions.map(Math.round), measuredIndices),
    downbeats = times.filter((_, i) => i % 4 === phase);
  let regular = 0;
  for (let i = 1; i < times.length; i++)
    if (Math.abs(times[i] - times[i - 1] - beatSeconds) <= 0.1 * beatSeconds) regular++;
  const pulse = at(r, Math.min(result.fitted, r.length - 2)),
    confidence = clamp01(pulse / 0.5) * (regular / Math.max(1, times.length - 1));
  return {
    bpm: round(60 / beatSeconds, 2),
    beat: round(beatSeconds, 5),
    anchor: round(downbeats[0], 3),
    confidence: round(confidence, 3),
    beats: times.map(t => round(t, 3)),
    downbeats: downbeats.map(t => round(t, 3)),
    downbeatConfidence: round(clamp01(margin / DOWNBEAT_MARGIN), 3),
  };
}
module.exports = { toMono, resample, estimateBeats };
