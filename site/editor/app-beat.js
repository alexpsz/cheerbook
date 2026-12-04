// The beat: analysing the audio, the grid and its corrections, the metronome, tap tempo and reaction calibration.
import { $, root, t, state, transport, S, duration, lyricLines, hasAudio, position, E, documentDraft } from '/editor/app.js';
import { status, statusWord } from '/editor/app-status.js';
import { syncSuggestLabel, renderTimeline } from '/editor/app-timeline.js';
import { saveDraft, saveNow } from '/editor/app-drafts.js';

// Keep the original desktop wording, including the initial MIX hint before a grid is set.
let desktopMixHint = 'editor.mix.libraryHint';

export function syncMixHint() {
  $('mix-hint').textContent = root.dataset.phone ? t(state.grid ? 'editor.mix.insertOnBeatPhone' : 'editor.mix.insertHere') : t(desktopMixHint);
}

// 节拍提示音: a tick on each beat of the grid while the clock runs, so a tempo typed or tapped
// without audio can be checked by ear. It is synthesised here; nothing is loaded.
export const click = {
  on: false, context: null, next: null, pending: [],
  /** Forgets where it was and silences the ticks already handed over (a seek, a pause, a new rate or grid). */
  reset() {
    this.next = null;
    const now = this.context ? this.context.currentTime : 0;
    for (const { osc, when } of this.pending) if (when > now) { try { osc.stop(); } catch { /* already stopped */ } }
    this.pending = [];
  },
  enable(on) {
    this.on = on;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (on && !this.context && Context) this.context = new Context();
    if (on && this.context && this.context.state === 'suspended') this.context.resume();
    this.reset();
  },
  tick(pos) {
    const grid = state.grid, context = this.context;
    if (!this.on || !context || !grid || transport.paused) return;
    const rate = transport.kind === 'video' && state.video && state.video.player ? state.video.player.rate : Number($('rate').value) || 1;
    // Beats in the next 0.15 s of real time are handed to the audio clock, which keeps them even.
    const horizon = pos + 0.15 * rate;
    let index = this.next ?? Math.ceil((pos - grid.anchor) / grid.beat - 1e-6);
    for (; grid.anchor + index * grid.beat <= horizon; index++) {
      const at = grid.anchor + index * grid.beat;
      if (at < pos - 0.02) continue;
      const when = context.currentTime + Math.max(0, (at - pos) / rate);
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.frequency.value = ((index % 4) + 4) % 4 === 0 ? 1320 : 880;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(0.25, when + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
      osc.connect(gain).connect(context.destination);
      osc.start(when);
      osc.stop(when + 0.08);
      this.pending.push({ osc, when });
    }
    if (this.pending.length > 16) this.pending = this.pending.filter(tick => tick.when > context.currentTime - 0.1);
    this.next = index;
  },
};

export async function analyseBeat(file) {
  const run = ++state.analysisRun;
  state.autoGrid = null;
  // Called once the metadata is in, so the length is known.
  const typed = typedForThisAudio() ? S.gridFromBPM(state.manualGrid.bpm, state.manualGrid.anchor, duration()) : null;
  const kept = typed || (state.grid?.source === 'words' ? state.grid : null);
  setGrid(kept, () => kept ? handNote(kept, 'analysing') : t('editor.beat.analysing'));
  if (state.worker) { state.worker.terminate(); state.worker = null; }
  try {
    const bytes = await file.arrayBuffer();
    const buffer = await decodeForAnalysis(bytes);
    if (run !== state.analysisRun) return;
    const channels = [];
    for (let i = 0; i < Math.min(2, buffer.numberOfChannels); i++) channels.push(new Float32Array(buffer.getChannelData(i)));
    const worker = new Worker('/editor/analysis-worker.js', { type: 'module' });
    state.worker = worker;
    let reply;
    try {
      reply = await new Promise((resolve, reject) => {
        worker.onmessage = event => resolve(event.data);
        worker.onerror = event => reject(new Error(event.message || t('editor.beat.workerError')));
        worker.postMessage({ channels, sampleRate: buffer.sampleRate }, channels.map(channel => channel.buffer));
      });
    } finally {
      worker.terminate();
      if (state.worker === worker) state.worker = null;
    }
    if (run !== state.analysisRun) return;
    if (!reply.ok) throw new Error(reply.message);
    const found = reply.result;
    if (found) {
      const note = found.confidence >= 0.66 ? 'editor.beat.autoHigh' : found.confidence >= 0.4 ? 'editor.beat.autoMedium' : 'editor.beat.autoLow';
      state.autoGrid = S.makeGrid(found.beat, found.anchor, 'beatMap');
      state.autoNote = () => t(note, { bpm: Math.round(found.bpm) });
    }
    // A grid tapped or typed in by hand stays over the analysis.
    const hand = handMade(state.grid);
    if (hand) {
      setGrid(hand, () => found ? handNote(hand, 'found', { detected: Math.round(found.bpm) }) : handNote(hand));
      status(statusWord(hand.source === 'manual' ? 'editor.status.audio.manualTempo' : 'editor.status.audio.tappedTempo', { bpm: bpmText(hand) }), false, { brief: true });
      return;
    }
    // A grid guessed from word taps stays when the analysis finds none.
    const guessed = state.grid && state.grid.source === 'words' ? state.grid : null;
    if (!found && guessed) { setGrid(guessed, () => t('editor.beat.wordsNoTempo', { bpm: bpmText(guessed) })); status(statusWord('editor.status.beat.useWordTempo'), true, { kind: 'done' }); return; }
    if (!found) { setGrid(null, () => t('editor.beat.noTempo')); status(statusWord('editor.status.beat.noTempo'), true, { kind: 'done' }); return; }
    const doubtful = found.confidence < 0.4 || (found.downbeatConfidence ?? 1) < 0.5;
    setGrid(state.autoGrid, state.autoNote);
    status(statusWord(lyricLines().length ? 'editor.status.audio.beatReady' : 'editor.status.audio.beatReadyNoLyrics', { bpm: Math.round(found.bpm) }), false, { brief: true });
    if (doubtful) status(statusWord('editor.status.beat.uncertain'), true);
  } catch (error) {
    if (run !== state.analysisRun) return;
    const hand = handMade(state.grid) || (state.grid && state.grid.source === 'words' ? state.grid : null);
    setGrid(hand, () => hand ? handNote(hand, 'failed', { reason: error.message }) : t('editor.beat.analysisFailed', { reason: error.message }));
  }
}

/**
 * Decodes the file at the analysis rate (11025 Hz) where the browser allows it, which needs a
 * fraction of the memory of full-rate audio; otherwise at the browser's own rate. Any context
 * opened is closed again, whatever happens.
 */
async function decodeForAnalysis(bytes) {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  for (const rate of [11025, 22050]) {
    try { return await new Offline(1, 1, rate).decodeAudioData(bytes.slice(0)); } catch { /* try the next rate */ }
  }
  const Context = window.AudioContext || window.webkitAudioContext;
  const context = new Context();
  try { return await context.decodeAudioData(bytes.slice(0)); } finally { context.close(); }
}

/** A grid's tempo as shown: whole BPM, or up to two decimals for one typed in by hand. */
const bpmText = grid => String(grid.source === 'manual' ? Math.round(grid.bpm * 100) / 100 : Math.round(grid.bpm));
/**
 * The grid when it was tapped or typed in rather than analysed, else null. A grid guessed from
 * word-by-word tapping ('words') is only a stand-in until the audio is analysed, as in Liveglow,
 * where the song's beat map comes before it.
 */
export const handMade = grid => (grid && grid.source !== 'beatMap' && grid.source !== 'words' ? grid : null);
/** The grid status for a tapped or typed-in grid, with an optional note on the analysis. */
const handNotes = {
  ready: {
    manual: 'editor.beat.manual',
    words: 'editor.beat.words',
    tapped: 'editor.beat.tapped',
  },
  analysing: {
    manual: 'editor.beat.manualAnalysing',
    words: 'editor.beat.wordsAnalysing',
    tapped: 'editor.beat.tappedAnalysing',
  },
  found: {
    manual: 'editor.beat.manualFound',
    tapped: 'editor.beat.tappedFound',
  },
  failed: {
    manual: 'editor.beat.manualFailed',
    words: 'editor.beat.wordsFailed',
    tapped: 'editor.beat.tappedFailed',
  },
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
  // Kept as a function so a language switch can say the same thing again.
  state.gridNote = typeof note === 'function' ? note : () => note;
  $('grid-status').textContent = state.gridNote();
  for (const id of ['grid-double', 'grid-half', 'grid-shift']) $(id).hidden = !grid;
  desktopMixHint = grid ? 'editor.mix.insertOnBeat' : 'editor.mix.insertHere';
  syncMixHint();
  $('metronome').disabled = !grid;
  syncMetronomeTitle();
  if (!grid && click.on) { click.enable(false); $('metronome').checked = false; }
  click.reset();
  state.suggestions = null;
  syncSuggestLabel();
  // The analysis can finish while the beat dialog is open.
  if ($('grid-dialog').open) syncGridRestore();
  renderTimeline();
}

/** Manual corrections for the usual estimator slips: double / half tempo, bar line a beat off. */
export function adjustGrid(kind) {
  const grid = state.grid;
  if (!grid) return;
  const beat = kind === 'double' ? grid.beat / 2 : kind === 'half' ? grid.beat * 2 : grid.beat;
  if (60 / beat < S.GRID_BPM.min || 60 / beat > S.GRID_BPM.max) return;
  const anchor = kind === 'shift' ? grid.anchor + grid.beat : grid.anchor;
  const next = S.makeGrid(beat, anchor, grid.source);
  if (handMade(next)) rememberManualGrid(next);
  setGrid(next, () => t('editor.beat.adjusted', { bpm: bpmText(next) }));
  status(statusWord(kind === 'shift' ? 'editor.status.beat.barShifted' : 'editor.status.beat.tempoChanged', { bpm: bpmText(next) }), true, { brief: true });
}

// Tempo and first bar line typed in by hand, for when the analysis and the taps both miss: a
// recording whose first beat is not at 0:00, or a tempo the estimator halves or doubles.

/** Whether the remembered typed grid is for the loaded audio: same file name and length. */
export const typedForThisAudio = () => !!state.manualGrid &&
  (!hasAudio() || state.manualGrid.audioName === state.audioName) && Math.abs(state.manualGrid.duration - duration()) <= 0.5;
const audioKnown = () => duration() > 0;
/** One of the grid's bar lines inside the recording: its own, or else the first after 0:00 (after many "移一拍"). */
export const barLineInside = grid => (grid.anchor >= 0 && grid.anchor <= duration() ? grid.anchor : Math.max(0, S.barLine(grid, 0)));

/** Remembers (or with null forgets) the typed grid for the loaded audio, with the draft. */
function rememberManualGrid(grid) {
  state.manualGrid = grid ? { bpm: grid.bpm, anchor: barLineInside(grid), audioName: state.audioName, duration: duration() } : null;
  saveDraft();
}

function syncGridRestore() {
  $('grid-auto').hidden = !state.autoGrid || state.grid === state.autoGrid;
}

export function openGridDialog() {
  if (!audioKnown()) { status(statusWord('editor.status.beat.needDuration'), true); return; }
  const grid = state.grid;
  $('grid-bpm').value = grid ? String(Math.round(grid.bpm * 100) / 100) : '';
  $('grid-anchor').value = String(Math.round((grid ? barLineInside(grid) : 0) * 1000) / 1000);
  $('grid-anchor').max = String(Math.floor(duration() * 1000) / 1000);
  // What the fields opened with: applying them unchanged leaves the grid (and its source) alone.
  state.gridDialogShown = { grid, bpm: $('grid-bpm').value, anchor: $('grid-anchor').value };
  syncGridRestore();
  $('grid-dialog').returnValue = '';
  $('grid-dialog').showModal();
}

/** The current position for the first bar line; a click while playing lands late, as taps do. */
export function gridAnchorHere() {
  const at = position() - (transport.paused ? 0 : state.ed.compensation);
  $('grid-anchor').value = String(Math.round(Math.max(0, at) * 1000) / 1000);
}

export function applyGridDialog() {
  const shown = state.gridDialogShown;
  if (shown && shown.grid && shown.grid === state.grid && $('grid-bpm').value === shown.bpm && $('grid-anchor').value === shown.anchor) return;
  if (!audioKnown()) return;
  const grid = S.gridFromBPM(Number($('grid-bpm').value), Number($('grid-anchor').value), duration());
  if (!grid) { status(statusWord('editor.status.beat.invalid', { min: S.GRID_BPM.min, max: S.GRID_BPM.max }), true); return; }
  rememberManualGrid(grid);
  setGrid(grid, () => handNote(grid));
  status(statusWord('editor.status.beat.set', { bpm: bpmText(grid), anchor: grid.anchor.toFixed(3) }), true);
}

export function restoreAutoGrid() {
  if (!state.autoGrid) return;
  if (typedForThisAudio()) rememberManualGrid(null);
  setGrid(state.autoGrid, state.autoNote);
  $('grid-dialog').close('cancel');
  status(statusWord('editor.status.beat.restored'), true, { brief: true });
}

// ---------------------------------------------------------------------------------------------
// Tap tempo and reaction calibration.

export function syncTapButton() {
  $('tap-tempo').textContent = state.taps && state.taps.length ? t('editor.beat.tapProgress', { count: state.taps.length }) : t('editor.beat.tapTempo');
}

export function tapTempo() {
  const playing = transport.ready && !transport.paused;
  // With audio the taps go with the music, so they need it playing; only the silent clock counts taps on their own.
  if (!playing && (hasAudio() || transport.kind === 'video')) {
    state.taps = null;
    syncTapButton();
    status(statusWord(root.dataset.phone ? 'editor.status.beat.playAndTapPhone' : 'editor.status.beat.playAndTapDesktop'), true);
    return;
  }
  if (!playing && !(duration() > 0)) { status(statusWord('editor.status.beat.needDurationToTap'), true); return; }
  // Without playback the taps are timed on the wall clock: they give the tempo, not where a bar starts.
  const now = performance.now() / 1000;
  if (state.taps && (state.wallTaps === playing || (!playing && now - state.taps[state.taps.length - 1] > 3))) state.taps = null;
  state.taps = state.taps || [];
  state.wallTaps = !playing;
  // Taps along with playback land late by the listener's reaction time, as the sticks do.
  state.taps.push(playing ? position() - state.ed.compensation : now);
  state.tapsAt = now;
  if (state.taps.length < 8) {
    syncTapButton();
    if (playing) status(statusWord('editor.status.beat.tapProgress', { count: state.taps.length }), true);
    else status(statusWord(root.dataset.phone ? 'editor.status.beat.silentTapsPhone' : 'editor.status.beat.silentTapsDesktop', { count: state.taps.length }), true);
    return;
  }
  const found = S.gridFromTaps(state.taps);
  state.taps = null;
  syncTapButton();
  if (!found) { status(statusWord('editor.status.beat.unsteady'), true); return; }
  if (playing) {
    // The taps replace a grid typed in for this recording.
    rememberManualGrid(found);
    setGrid(found, () => t('editor.beat.tapped', { bpm: Math.round(found.bpm) }));
    status(statusWord('editor.status.beat.tapsAligned', { bpm: Math.round(found.bpm) }), true, { brief: true });
    return;
  }
  const first = lyricLines()[0];
  const grid = S.gridFromBPM(Math.round(found.bpm * 10) / 10, first ? Math.min(first.start, duration()) : 0, duration());
  if (!grid) { status(statusWord('editor.status.beat.unsteady'), true); return; }
  rememberManualGrid(grid);
  setGrid(grid, () => t('editor.beat.tapped', { bpm: bpmText(grid) }));
  status(statusWord(first ? 'editor.status.beat.tappedFirstLine' : 'editor.status.beat.tappedZero', { bpm: bpmText(grid) }), true, { kind: 'done' });
}

export async function calibrate() {
  const Context = window.AudioContext || window.webkitAudioContext;
  const context = new Context();
  const beat = 0.6, count = 8, startAt = context.currentTime + 0.8;
  const pulses = [];
  for (let i = 0; i < count; i++) {
    const at = startAt + i * beat;
    pulses.push(at);
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.frequency.value = i % 4 === 0 ? 1320 : 880;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.4, at + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.08);
    osc.connect(gain).connect(context.destination);
    osc.start(at);
    osc.stop(at + 0.1);
  }
  const taps = [];
  const button = $('calibrate');
  const note = $('calibrate-result');
  state.calibrating = true;
  const label = button.textContent;
  button.textContent = t('editor.calibrate.press');
  note.textContent = t(root.dataset.phone ? 'editor.calibrate.phoneHint' : 'editor.calibrate.desktopHint', { count });
  const onTap = event => { if (event.type === 'keydown' && event.key !== ' ') return; event.preventDefault(); taps.push(context.currentTime); };
  window.addEventListener('keydown', onTap, true);
  button.addEventListener('pointerdown', onTap);
  await new Promise(resolve => setTimeout(resolve, (0.8 + count * beat + 0.6) * 1000));
  window.removeEventListener('keydown', onTap, true);
  button.removeEventListener('pointerdown', onTap);
  context.close();
  state.calibrating = false;
  button.textContent = label;
  const reaction = E.calibrationReaction(taps, pulses);
  if (reaction === null || reaction === undefined) { note.textContent = t('editor.calibrate.retry'); return; }
  setCompensation(reaction);
  note.textContent = t('editor.calibrate.result', { count: Math.round(reaction * 1000) });
}

export function setCompensation(seconds) {
  state.ed.compensation = E.clampedCompensation(seconds);
  $('compensation').value = String(Math.round(state.ed.compensation * 1000) / 1000);
  documentDraft.changeCompensation(state.ed.compensation);
  saveNow();
}
