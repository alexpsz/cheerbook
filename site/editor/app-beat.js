// The beat: analysing the audio, the grid and its corrections, the metronome, tap tempo and reaction calibration.
import {
  $,
  root,
  t,
  state,
  transport,
  S,
  duration,
  lyricLines,
  hasAudio,
  position,
  E,
  cheer,
  documentDraft,
} from '/editor/app.js';
import { notify } from '/editor/app-status.js';
import { syncSuggestLabel, renderTimeline } from '/editor/app-timeline.js';
import { saveDraft, saveNow } from '/editor/app-drafts.js';
let desktopMixHint = 'editor.mix.libraryHint'; // Keep desktop text, including the MIX hint before a grid exists.
export function syncMixHint() {
  $('mix-hint').textContent = root.dataset.phone
    ? t(state.grid ? 'editor.mix.insertOnBeatPhone' : 'editor.mix.insertHere')
    : t(desktopMixHint);
}
/** A short tone handed to the audio clock: at `when` it rises to `volume`, has died away `fade` seconds on, and stops `length` seconds on. */
function tone(context, high, when, volume, fade, length) {
  const osc = context.createOscillator(),
    gain = context.createGain();
  osc.frequency.value = high ? 1320 : 880;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(volume, when + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + fade);
  osc.connect(gain).connect(context.destination);
  osc.start(when);
  osc.stop(when + length);
  return osc;
}
export const click = {
  // Synthesize beat ticks to check typed or tapped tempos even without audio.
  on: false,
  context: null,
  next: null,
  pending: [],
  /** Forgets where it was and silences the ticks already handed over (a seek, a pause, a new rate or grid). */
  reset() {
    this.next = null;
    const now = this.context ? this.context.currentTime : 0;
    for (const { osc, when } of this.pending)
      if (when > now) {
        try {
          osc.stop();
        } catch {
          /* already stopped */
        }
      }
    this.pending = [];
  },
  enable(on) {
    this.on = on;
    if (on && !this.context && window.AudioContext) this.context = new window.AudioContext();
    if (on && this.context && this.context.state === 'suspended') this.context.resume();
    this.reset();
  },
  tick(pos) {
    const grid = state.grid,
      context = this.context;
    if (!this.on || !context || !grid || transport.paused) return;
    const rate =
      transport.kind === 'video' && state.video && state.video.player
        ? state.video.player.rate
        : Number($('rate').value) || 1;
    const horizon = pos + 0.15 * rate; // Beats in the next 0.15 s of real time are handed to the audio clock, which keeps them even.
    let index = this.next ?? Math.ceil((pos - grid.anchor) / grid.beat - 1e-6);
    for (; grid.anchor + index * grid.beat <= horizon; index++) {
      const at = grid.anchor + index * grid.beat;
      if (at < pos - 0.02) continue;
      const when = context.currentTime + Math.max(0, (at - pos) / rate);
      this.pending.push({ osc: tone(context, ((index % 4) + 4) % 4 === 0, when, 0.25, 0.06, 0.08), when });
    }
    if (this.pending.length > 16) this.pending = this.pending.filter(tick => tick.when > context.currentTime - 0.1);
    this.next = index;
  },
};
export async function analyseBeat(file) {
  const run = ++state.analysisRun;
  state.autoGrid = null;
  const typed = typedForThisAudio() ? S.gridFromBPM(state.manualGrid.bpm, state.manualGrid.anchor, duration()) : null; // Metadata gives the length.
  const kept = typed || (state.grid?.source === 'words' ? state.grid : null);
  setGrid(kept, () => (kept ? handNote(kept, 'analysing') : t('editor.beat.analysing')));
  if (state.worker) {
    state.worker.terminate();
    state.worker = null;
  }
  try {
    const buffer = await decodeForAnalysis(await file.arrayBuffer());
    if (run !== state.analysisRun) return;
    const channels = [];
    for (let i = 0; i < Math.min(2, buffer.numberOfChannels); i++)
      channels.push(new Float32Array(buffer.getChannelData(i)));
    const worker = new Worker('/editor/analysis-worker.js', { type: 'module' });
    state.worker = worker;
    let reply;
    try {
      reply = await new Promise((resolve, reject) => {
        Object.assign(worker, {
          onmessage: event => resolve(event.data),
          onerror: event => reject(new Error(event.message || t('editor.beat.workerError'))),
        });
        worker.postMessage(
          { channels, sampleRate: buffer.sampleRate },
          channels.map(channel => channel.buffer)
        );
      });
    } finally {
      worker.terminate();
      if (state.worker === worker) state.worker = null;
    }
    if (run !== state.analysisRun) return;
    if (!reply.ok) throw new Error(reply.message);
    const found = reply.result;
    if (found) {
      const note =
        found.confidence >= 0.66
          ? 'editor.beat.autoHigh'
          : found.confidence >= 0.4
            ? 'editor.beat.autoMedium'
            : 'editor.beat.autoLow';
      Object.assign(state, {
        autoGrid: S.makeGrid(found.beat, found.anchor, 'beatMap'),
        autoNote: () => t(note, { bpm: Math.round(found.bpm) }),
      });
    }
    const hand = handMade(state.grid); // A grid tapped or typed in by hand stays over the analysis.
    if (hand) {
      setGrid(hand, () => (found ? handNote(hand, 'found', { detected: Math.round(found.bpm) }) : handNote(hand)));
      notify.hint(hand.source === 'manual' ? 'editor.status.audio.manualTempo' : 'editor.status.audio.tappedTempo', {
        bpm: bpmText(hand),
      });
      return;
    }
    const guessed = state.grid && state.grid.source === 'words' ? state.grid : null; // Keep the tapped grid if analysis finds none.
    if (!found && guessed) {
      setGrid(guessed, () => t('editor.beat.wordsNoTempo', { bpm: bpmText(guessed) }));
      notify.done('editor.status.beat.useWordTempo');
      return;
    }
    if (!found) {
      setGrid(null, () => t('editor.beat.noTempo'));
      notify.done('editor.status.beat.noTempo');
      return;
    }
    const doubtful = found.confidence < 0.4 || (found.downbeatConfidence ?? 1) < 0.5;
    setGrid(state.autoGrid, state.autoNote);
    notify.hint(lyricLines().length ? 'editor.status.audio.beatReady' : 'editor.status.audio.beatReadyNoLyrics', {
      bpm: Math.round(found.bpm),
    });
    if (doubtful) notify.action('editor.status.beat.uncertain');
  } catch (error) {
    if (run !== state.analysisRun) return;
    const hand = handMade(state.grid) || (state.grid && state.grid.source === 'words' ? state.grid : null);
    setGrid(hand, () =>
      hand
        ? handNote(hand, 'failed', { reason: error.message })
        : t('editor.beat.analysisFailed', { reason: error.message })
    );
  }
}
/** Decode directly at 11025 Hz when supported to save memory. Always close the audio context. */
async function decodeForAnalysis(bytes) {
  for (const rate of [11025, 22050]) {
    try {
      return await new window.OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.slice(0));
    } catch {
      /* try the next rate */
    }
  }
  const context = new window.AudioContext();
  try {
    return await context.decodeAudioData(bytes.slice(0));
  } finally {
    context.close();
  }
}
/** A grid's tempo as shown: whole BPM, or up to two decimals for one typed in by hand. */
const bpmText = grid => String(grid.source === 'manual' ? Math.round(grid.bpm * 100) / 100 : Math.round(grid.bpm));
// Persist only a tapped or typed grid. Word timing estimates yield to audio analysis.
export const handMade = grid => (grid && grid.source !== 'beatMap' && grid.source !== 'words' ? grid : null);
/** The grid status for a tapped or typed-in grid, with an optional note on the analysis. */
const handNotes = {
  ready: { manual: 'editor.beat.manual', words: 'editor.beat.words', tapped: 'editor.beat.tapped' },
  analysing: {
    manual: 'editor.beat.manualAnalysing',
    words: 'editor.beat.wordsAnalysing',
    tapped: 'editor.beat.tappedAnalysing',
  },
  found: { manual: 'editor.beat.manualFound', tapped: 'editor.beat.tappedFound' },
  failed: { manual: 'editor.beat.manualFailed', words: 'editor.beat.wordsFailed', tapped: 'editor.beat.tappedFailed' },
};
export function handNote(grid, analysis = 'ready', params = {}) {
  const method = grid.source === 'manual' ? 'manual' : grid.source === 'words' ? 'words' : 'tapped';
  return t(handNotes[analysis][method], { bpm: bpmText(grid), ...params });
}
export function syncMetronomeTitle() {
  $('metronome-row').title = t(state.grid ? 'editor.beat.metronomeReady' : 'editor.beat.metronomeUnavailable');
}
export function setGrid(grid, note) {
  state.grid = grid;
  state.gridNote = typeof note === 'function' ? note : () => note; // Kept as a function so a language switch can say the same thing again.
  $('grid-status').textContent = state.gridNote();
  for (const id of ['grid-double', 'grid-half', 'grid-shift']) $(id).hidden = !grid;
  desktopMixHint = grid ? 'editor.mix.insertOnBeat' : 'editor.mix.insertHere';
  syncMixHint();
  $('metronome').disabled = !grid;
  syncMetronomeTitle();
  if (!grid && click.on) {
    click.enable(false);
    $('metronome').checked = false;
  }
  click.reset();
  state.suggestions = null;
  syncSuggestLabel();
  if ($('grid-dialog').open) syncGridRestore(); // The analysis can finish while the beat dialog is open.
  renderTimeline();
}
/** Manual corrections for the usual estimator slips: double / half tempo, bar line a beat off. */
export function adjustGrid(kind) {
  const grid = state.grid;
  if (!grid) return;
  const beat = kind === 'double' ? grid.beat / 2 : kind === 'half' ? grid.beat * 2 : grid.beat;
  if (60 / beat < S.GRID_BPM.min || 60 / beat > S.GRID_BPM.max) return;
  const anchor = kind === 'shift' ? grid.anchor + grid.beat : grid.anchor,
    next = S.makeGrid(beat, anchor, grid.source);
  if (handMade(next)) rememberManualGrid(next);
  setGrid(next, () => t('editor.beat.adjusted', { bpm: bpmText(next) }));
  notify.brief(kind === 'shift' ? 'editor.status.beat.barShifted' : 'editor.status.beat.tempoChanged', {
    bpm: bpmText(next),
  });
}
// Manual tempo and first bar correct octave errors and recordings whose beat starts late.
/** Whether the remembered typed grid is for the loaded audio: same file name and length. */
export const typedForThisAudio = () =>
  !!state.manualGrid &&
  (!hasAudio() || state.manualGrid.audioName === state.audioName) &&
  Math.abs(state.manualGrid.duration - duration()) <= 0.5;
const audioKnown = () => duration() > 0;
/** One of the grid's bar lines inside the recording: its own, or else the first after 0:00 (after many "移一拍"). */
export const barLineInside = grid =>
  grid.anchor >= 0 && grid.anchor <= duration() ? grid.anchor : Math.max(0, S.barLine(grid, 0));
/** Remembers (or with null forgets) the typed grid for the loaded audio, with the draft. */
function rememberManualGrid(grid) {
  state.manualGrid = grid
    ? { bpm: grid.bpm, anchor: barLineInside(grid), audioName: state.audioName, duration: duration() }
    : null;
  saveDraft();
}
function syncGridRestore() {
  $('grid-auto').hidden = !state.autoGrid || state.grid === state.autoGrid;
}
export function openGridDialog() {
  if (!audioKnown()) return notify.action('editor.status.beat.needDuration');
  const grid = state.grid;
  $('grid-bpm').value = grid ? String(Math.round(grid.bpm * 100) / 100) : '';
  Object.assign($('grid-anchor'), {
    value: String(cheer.roundSeconds(grid ? barLineInside(grid) : 0)),
    max: String(Math.floor(duration() * 1000) / 1000),
  });
  state.gridDialogShown = { grid, bpm: $('grid-bpm').value, anchor: $('grid-anchor').value }; // Unchanged values must preserve the grid source.
  syncGridRestore();
  $('grid-dialog').returnValue = '';
  $('grid-dialog').showModal();
}
/** The current position for the first bar line; a click while playing lands late, as taps do. */
export function gridAnchorHere() {
  const at = position() - (transport.paused ? 0 : state.ed.compensation);
  $('grid-anchor').value = String(cheer.roundSeconds(Math.max(0, at)));
}
export function applyGridDialog() {
  const shown = state.gridDialogShown;
  if (
    shown &&
    shown.grid &&
    shown.grid === state.grid &&
    $('grid-bpm').value === shown.bpm &&
    $('grid-anchor').value === shown.anchor
  )
    return;
  if (!audioKnown()) return;
  const grid = S.gridFromBPM(Number($('grid-bpm').value), Number($('grid-anchor').value), duration());
  if (!grid) return notify.action('editor.status.beat.invalid', { min: S.GRID_BPM.min, max: S.GRID_BPM.max });
  rememberManualGrid(grid);
  setGrid(grid, () => handNote(grid));
  notify.action('editor.status.beat.set', { bpm: bpmText(grid), anchor: grid.anchor.toFixed(3) });
}
export function restoreAutoGrid() {
  if (!state.autoGrid) return;
  if (typedForThisAudio()) rememberManualGrid(null);
  setGrid(state.autoGrid, state.autoNote);
  $('grid-dialog').close('cancel');
  notify.brief('editor.status.beat.restored');
}
// Tap tempo and reaction calibration.
export function clearTempoTaps() {
  state.taps = null;
  syncTapButton();
}
export function syncTapButton() {
  $('tap-tempo').textContent = state.taps?.length
    ? t('editor.beat.tapProgress', { count: state.taps.length })
    : t('editor.beat.tapTempo');
}
export function tapTempo() {
  const playing = transport.ready && !transport.paused;
  if (!playing && (hasAudio() || transport.kind === 'video')) {
    // Only the silent clock accepts taps without playback.
    clearTempoTaps();
    notify.action(root.dataset.phone ? 'editor.status.beat.playAndTapPhone' : 'editor.status.beat.playAndTapDesktop');
    return;
  }
  if (!playing && !(duration() > 0)) return notify.action('editor.status.beat.needDurationToTap');
  const now = performance.now() / 1000; // Wall time determines tempo only. Bar position requires playback.
  if (!state.taps || state.wallTaps === playing || (!playing && now - state.taps.at(-1) > 3)) state.taps = [];
  state.wallTaps = !playing;
  state.taps.push(playing ? position() - state.ed.compensation : now); // Subtract reaction time during playback as for stick presses.
  state.tapsAt = now;
  if (state.taps.length < 8) {
    syncTapButton();
    const progress = { count: state.taps.length };
    if (playing) notify.action('editor.status.beat.tapProgress', progress);
    else
      notify.action(
        root.dataset.phone ? 'editor.status.beat.silentTapsPhone' : 'editor.status.beat.silentTapsDesktop',
        progress
      );
    return;
  }
  let grid = S.gridFromTaps(state.taps),
    first;
  clearTempoTaps();
  if (grid && !playing) {
    first = lyricLines()[0];
    grid = S.gridFromBPM(Math.round(grid.bpm * 10) / 10, first ? Math.min(first.start, duration()) : 0, duration());
  }
  if (!grid) return notify.action('editor.status.beat.unsteady');
  rememberManualGrid(grid); // The taps replace a grid typed in for this recording.
  const bpm = () => (playing ? Math.round(grid.bpm) : bpmText(grid));
  setGrid(grid, () => t('editor.beat.tapped', { bpm: bpm() }));
  if (playing) notify.brief('editor.status.beat.tapsAligned', { bpm: bpm() });
  else notify.done(first ? 'editor.status.beat.tappedFirstLine' : 'editor.status.beat.tappedZero', { bpm: bpm() });
}
export async function calibrate() {
  const context = new window.AudioContext(),
    beat = 0.6,
    count = 8,
    startAt = context.currentTime + 0.8;
  const pulses = Array.from({ length: count }, (_, i) => startAt + i * beat);
  pulses.forEach((at, i) => tone(context, i % 4 === 0, at, 0.4, 0.08, 0.1));
  const taps = [],
    button = $('calibrate'),
    note = $('calibrate-result');
  state.calibrating = true;
  const label = button.textContent;
  button.textContent = t('editor.calibrate.press');
  note.textContent = t(root.dataset.phone ? 'editor.calibrate.phoneHint' : 'editor.calibrate.desktopHint', { count });
  const onTap = event => {
    if (event.type === 'keydown' && event.key !== ' ') return;
    event.preventDefault();
    taps.push(context.currentTime);
  };
  window.addEventListener('keydown', onTap, true);
  button.addEventListener('pointerdown', onTap);
  await new Promise(resolve => setTimeout(resolve, (0.8 + count * beat + 0.6) * 1000));
  window.removeEventListener('keydown', onTap, true);
  button.removeEventListener('pointerdown', onTap);
  context.close();
  state.calibrating = false;
  button.textContent = label;
  const reaction = E.calibrationReaction(taps, pulses);
  if (reaction === null || reaction === undefined) {
    note.textContent = t('editor.calibrate.retry');
    return;
  }
  setCompensation(reaction);
  note.textContent = t('editor.calibrate.result', { count: Math.round(reaction * 1000) });
}
export function setCompensation(seconds) {
  state.ed.compensation = E.clampedCompensation(seconds);
  $('compensation').value = String(cheer.roundSeconds(state.ed.compensation));
  documentDraft.changeCompensation(state.ed.compensation);
  saveNow();
}
