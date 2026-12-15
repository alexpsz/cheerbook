// The editor page's controls: every listener the page attaches once, when start() calls wire().
import {
  t,
  $,
  root,
  audio,
  transport,
  state,
  DISPLAY_KEY,
  CUES_KEY,
  applyCues,
  wireSwitches,
  position,
  chart,
  duration,
  hasAudio,
  invalidate,
  lyricLines,
  firstLine,
  stepLine,
  setLoop,
  toggleLoop,
  seekFill,
  togglePlay,
  seek,
  frame,
  showRate,
  songFields,
  durationText,
  syncSongFields,
  changeFields,
  reorderEvents,
  undo,
  redo,
  layoutTimeline,
  editText,
  E,
  VD,
  cheer,
} from '/editor/app.js';
import lib from '/editor/lib.js';
import { setupSubmission } from '/editor/submission.js';
import { setupEditKey } from '/editor/editkey.js';
import { typingTarget, onUpload, onSubmit, markMoreBelow } from '/editor/dom.js';
import { cover } from '/editor/cover.js';
import { setupBilibiliEgg } from '/editor/bilibili-egg.js';
import { setupCalltableDialog } from '/editor/calltable-dialog.js';
import { setupSubtitleExport } from '/editor/subtitle-export.js';
import { closeMenu } from '/editor/app-motion.js';
import { notify, status } from '/editor/app-status.js';
import {
  click,
  tapTempo,
  adjustGrid,
  openGridDialog,
  gridAnchorHere,
  restoreAutoGrid,
  applyGridDialog,
  setCompensation,
  calibrate,
} from '/editor/app-beat.js';
import { syncModal } from '/editor/app-menus.js';
import { renderSelected, computeSuggestions, showPhoneEmpty } from '/editor/app-timeline.js';
import {
  syncPhone,
  sizeVideo,
  syncTiming,
  syncPhoneMaking,
  wireModeSwitch,
  chosenMode,
  syncPhoneWatchRows,
  phoneLayout,
  wireLayout,
  showSongFields,
} from '/editor/app-phone.js';
import {
  renderBand,
  syncFocus,
  openLyrics,
  importLyricsFile,
  lookupLyrics,
  findLyricsForWatching,
  lyricsDialogClosed,
  lyricsDocument,
  applyLyrics,
  lyricsBox,
  noteManualScroll,
} from '/editor/app-lyrics.js';
import { cancelWordTap, finishWordTap, startWordTap, fitAllMix, wireWordTapNext } from '/editor/app-wordtap.js';
import {
  draftSnapshot,
  resetDraftLink,
  renderShare,
  saveLocal,
  copyShareLink,
  shareLink,
  fileName,
  openDraftInLiveglow,
  loadPasted,
  receivePastedText,
  wireShare,
} from '/editor/app-share.js';
import {
  renderMembers,
  renderSticks,
  addGroup,
  artistEntries,
  wireMemberOrder,
  removeMember,
  openCallNames,
  countCallNames,
  changeCallNameScript,
  applyCallNames,
  renameMember,
} from '/editor/app-members.js';
import {
  loadVideo,
  syncSource,
  manualStart,
  setStart,
  loadAudio,
  dropAudio,
  openVideoDialog,
  startExternal,
  changeBilibiliStart,
  typedVideoLink,
  renderVideoDialog,
  loadFromDialog,
  writeVideo,
  removeFileVideos,
  closeVideo,
  bilibiliLost,
  markStart,
  alignFirstLine,
  nudgeStart,
  fileStartFor,
  startWords,
  previewStart,
  wireStartEdit,
  manualNudge,
  manualReset,
  applyDuration,
  describeStart,
  songStartOf,
} from '/editor/app-video.js';
import { importCheer, wireDrafts, changed, delayedSave, watchComposition } from '/editor/app-drafts.js';
export function wire() {
  $('sticks').addEventListener('contextmenu', event => {
    if (root.dataset.phone && event.target.closest('.stick')) event.preventDefault();
  });
  const shortcut = id => () => $(id).click(),
    pickAudio = shortcut('audio-file'); // Use real controls for focus and disabled behavior.
  const actions = {
    'pick-audio': pickAudio,
    'notice-audio': pickAudio,
    'open-import': shortcut('cheer-file'),
    'phone-share': shortcut('open-share'),
    'phone-suggest': shortcut('suggest'),
    'phone-timing': shortcut('timing-toggle'),
    'ph-fold': shortcut('sticks-toggle'),
    'lyrics-file-button': shortcut('lyrics-file'),
    'karaoke-file-button': shortcut('karaoke-file'),
    play: togglePlay,
    undo,
    redo,
    suggest: computeSuggestions,
    'grid-set': openGridDialog,
    'grid-here': gridAnchorHere,
    'grid-auto': restoreAutoGrid,
    'tap-tempo': tapTempo,
    'save-local': saveLocal,
    'source-silent': () => dropAudio(),
    'grid-open': () => {
      $('more-dialog').close();
      openGridDialog();
    },
    'open-more': () => {
      syncSongFields();
      $('more-dialog').showModal();
    },
    'open-draft': () => {
      resetDraftLink();
      $('draft-dialog').showModal();
    },
    'paste-load': () => loadPasted($('paste-text').value),
    calibrate: () => {
      if (!state.calibrating) calibrate();
    },
    'notice-close': () => {
      state.notice = null;
      syncSource();
      $('more-button').focus();
    },
    'notice-video': openVideoDialog,
    'notice-external': startExternal,
    'open-video': openVideoDialog,
    'video-change': openVideoDialog,
    'video-restart': changeBilibiliStart,
    'video-external': () => {
      $('video-dialog').close('external');
      startExternal();
    },
    'phone-empty-make': () => {
      chosenMode.set('edit');
      showPhoneEmpty(false);
      $('welcome').querySelector('button')?.focus();
    },
    'video-load': loadFromDialog,
    'video-write': writeVideo,
    'video-close': () => closeVideo(),
    'video-unwrite': () => {
      if (state.video?.link) removeFileVideos(entry => VD.sameVideo(entry, state.video.link));
    },
    'video-unsync': () => {
      const video = state.video;
      if (video) bilibiliLost(video, 'editor.status.video.bilibiliManual', 'done');
    },
    'video-to-external': startExternal,
    'video-preview': previewStart,
    'video-mark-start': () => markStart(),
    'video-mark-end': () => {
      if (transport.kind === 'video') applyDuration(cheer.roundSeconds(position()), true);
    },
    'video-retry': () => {
      const failed = state.video;
      if (failed?.link) cover.again(() => loadVideo(failed.link, failed.again || {}));
    },
    'video-mark-here': () => {
      closeMenu($('video-more'));
      markStart();
    },
    'video-zero': () => {
      setStart(0);
      notify.brief('editor.status.video.zeroed');
    },
    'video-align': alignFirstLine,
    'video-align-lyrics': openLyrics,
    'video-mark-earlier': () => nudgeStart(-0.1),
    'video-mark-later': () => nudgeStart(0.1),
    'manual-earlier': () => manualNudge(0.1),
    'manual-later': () => manualNudge(-0.1),
    'manual-reset': manualReset,
    'manual-first-line': () => manualStart(firstLine()),
    'line-prev': () => stepLine(-1),
    'line-next': () => stepLine(1),
    'line-loop': toggleLoop,
    'open-lyrics': openLyrics,
    'lyrics-online': lookupLyrics,
    'watch-lyrics-find': findLyricsForWatching,
    'group-add': addGroup,
    'callnames-open': openCallNames,
    'fit-all-mix': fitAllMix,
    'word-tap': () => (state.wordTap ? finishWordTap() : startWordTap()),
    'member-remove': () => removeMember($('rename-dialog').dataset.member),
    'word-tap-finish': finishWordTap,
    'word-tap-cancel': () => cancelWordTap(),
    'copy-link': copyShareLink,
    'draft-copy': openDraftInLiveglow,
    'sort-events': () => reorderEvents('sortEvents'),
  };
  for (const [id, action] of Object.entries(actions)) $(id).addEventListener('click', action);
  for (const op of ['double', 'half', 'shift']) $('grid-' + op).addEventListener('click', () => adjustGrid(op));
  for (const button of document.querySelectorAll('.quick-actions [data-proxy]'))
    button.addEventListener('click', shortcut(button.dataset.proxy));
  for (const [kind, read] of Object.entries({
    audio: loadAudio,
    cheer: importCheer,
    lyrics: file => importLyricsFile(file, false),
    karaoke: file => importLyricsFile(file, true),
  }))
    $(kind + '-file').addEventListener('change', onUpload(read));
  $('seek').addEventListener('input', e => {
    seek(Number(e.target.value));
    seekFill();
  });
  $('rate-menu').addEventListener('click', event => {
    const choice = event.target.closest('button');
    if (!choice) return;
    showRate(choice.value);
    transport.setRate(Number(choice.value));
    click.reset();
  });
  $('grid-dialog').addEventListener('close', () => {
    if ($('grid-dialog').returnValue === 'apply') applyGridDialog();
  });
  wireModeSwitch();
  $('video-link').addEventListener('input', typedVideoLink);
  $('video-link').addEventListener('change', () => renderVideoDialog());
  $('video-link').addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      loadFromDialog();
    }
  });
  const videoPrompt = $('share-video-prompt');
  for (const choice of ['attach', 'skip'])
    $('share-video-' + choice).addEventListener('click', () => {
      if (choice === 'attach') writeVideo();
      else {
        state.skippedShareVideos.add(videoPrompt.dataset.key);
        videoPrompt.hidden = true;
      }
      $('share-author').focus();
    });
  setupBilibiliEgg($);
  $('video-file-start').addEventListener('click', () => {
    const fileStart = fileStartFor(state.video);
    if (fileStart === null) return;
    setStart(fileStart);
    notify.brief('editor.status.video.fileStartRestored', { start: startWords(fileStart).trim() });
  });
  wireStartEdit();
  $('metronome').addEventListener('change', e => click.enable(e.target.checked));
  const starters = {
    audio: pickAudio,
    video: openVideoDialog,
    lyrics: openLyrics,
    duration: () => showSongFields(true, 'song-duration'),
  };
  for (const node of document.querySelectorAll('[data-start]'))
    node.addEventListener('click', starters[node.dataset.start]);
  $('song-duration').addEventListener('change', e => {
    if (hasAudio()) return;
    const text = e.target.value.trim(),
      shown = durationText();
    if (text !== shown && !applyDuration(E.parseDuration(text))) e.target.value = shown;
  });
  for (const [id, key] of Object.entries(songFields)) {
    editText($(id), text => {
      const value = text.trim() ? text : '';
      if (value !== (chart().song[key] || ''))
        changeFields(draft => draft.song, { [key]: value }, 'song:' + key, { timeline: false });
    }).addEventListener('blur', () => delayedSave()); // Settle a deferred video choice after typing.
  }
  $('member-color').addEventListener('input', event => {
    $('member-hex').value = event.target.value.toUpperCase();
  }); // Sync only valid colour codes.
  $('member-hex').addEventListener('input', event => {
    const color = E.normalizedColor(event.target.value);
    event.target.setAttribute('aria-invalid', event.target.value.trim() && !color ? 'true' : 'false');
    if (color) $('member-color').value = color.toLowerCase();
  });
  onSubmit($('add-member'), () => {
    const name = $('member-name').value.trim();
    if (!name) return;
    const typed = $('member-hex').value.trim(); // A colour code typed in wins over the picker; one that cannot be read stops the add.
    const color = typed ? E.normalizedColor(typed) : $('member-color').value.toUpperCase();
    if (!color) {
      notify.action('editor.status.member.colorFormat');
      $('member-hex').focus();
      return;
    }
    state.ed.addMember(name, color);
    $('member-name').value = '';
    $('member-hex').value = '';
    changed();
  });
  $('lyrics-dialog').addEventListener('close', () => {
    state.lyricsLookup?.abort();
    if (lyricsDocument === state.ed && $('lyrics-dialog').returnValue === 'apply') applyLyrics($('lyrics-text').value);
    lyricsDialogClosed();
    const from = $('video-align-lyrics'); // Synced lyrics hide 载入同步歌词… so move focus to 对齐首句.
    setTimeout(() => {
      const lost = document.activeElement === document.body || document.activeElement === from;
      if (lost && $('video-no-anchor').hidden && !$('video-align').hidden) $('video-align').focus();
    }, 0);
  });
  const watcher = new MutationObserver(syncModal); // Pause and hide YouTube for any dialog, including a dynamic call table.
  for (const dialog of document.querySelectorAll('dialog'))
    watcher.observe(dialog, { attributes: true, attributeFilter: ['open'] });
  const calltable = setupCalltableDialog({
    t,
    lib,
    host: root,
    opener: $('open-calltable'),
    returnFocus: $('more-button'),
    loadLyrics: () => $('open-lyrics').click(),
    context: () => ({
      chart: chart(),
      lyrics: lyricLines().length ? { ...state.lyrics, lines: lyricLines() } : null,
      library: state.library,
      entries: artistEntries(),
      maxEvents: cheer.MAX_EVENTS,
    }),
    onImport: (events, message) => {
      state.ed.appendEvents(events);
      changed();
      status(message, true);
    },
  });
  watcher.observe(calltable.dialog, { attributes: true, attributeFilter: ['open'] });
  for (const scroller of document.querySelectorAll('dialog .dialog-scroll')) markMoreBelow(scroller);
  // Dialogs: the cancel buttons only close, so Enter in a field never submits "取消".
  for (const button of document.querySelectorAll('dialog button[data-close]'))
    button.addEventListener('click', () => button.closest('dialog').close('cancel'));
  for (const dialog of document.querySelectorAll('dialog')) {
    // Require press and release on the backdrop. Ignore drags and keyboard clicks.
    let pressedOutside = false;
    const outside = event => {
      if (event.target !== dialog) return false;
      const box = dialog.getBoundingClientRect();
      return (
        event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom
      );
    };
    dialog.addEventListener('pointerdown', event => {
      pressedOutside = outside(event);
    });
    dialog.addEventListener('click', event => {
      if (pressedOutside && outside(event)) dialog.close('cancel');
      pressedOutside = false;
    });
  }
  $('compensation').addEventListener('change', e => setCompensation(Number(e.target.value)));
  $('offset').addEventListener('change', e =>
    changeFields(draft => draft, { offset: Math.max(-10, Math.min(10, Number(e.target.value) || 0)) }, 'offset')
  );
  wireSwitches('cues', CUES_KEY, 'editor.status.display.cheerRequired', () => {
    applyCues();
    invalidate(renderBand);
    layoutTimeline(syncPhoneRows); // The band's room under the player comes and goes with it.
  });
  wireSwitches('display', DISPLAY_KEY, 'editor.status.display.mixRequired', () => frame(true));
  const box = lyricsBox(); // A manual scroll of the lyric list (wheel, touch, keys, the scroll bar) holds it for a while.
  box.addEventListener('wheel', noteManualScroll, { passive: true });
  const onPrompt = event => event.target.closest?.('#word-tap-prompt'); // Touches and keys on word-tap buttons are not scrolling.
  let touchY = null; // A touch holds the list only once it moves (8 px): a tap on a line is not scrolling.
  const touchAt = event => event.touches?.[0]?.clientY ?? null;
  box.addEventListener(
    'touchstart',
    event => {
      touchY = onPrompt(event) ? null : touchAt(event);
    },
    { passive: true }
  );
  box.addEventListener(
    'touchmove',
    event => {
      const y = touchAt(event);
      if (touchY === null || y === null || Math.abs(y - touchY) <= 8) return;
      touchY = null;
      noteManualScroll();
    },
    { passive: true }
  );
  box.addEventListener('pointerdown', event => {
    if (event.target === box) noteManualScroll();
  });
  box.addEventListener('keydown', event => {
    if (!onPrompt(event) && ['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(event.key))
      noteManualScroll();
  });
  const measureLyrics = () => {
    // Sync CSS space above and below lines with list height on load and resize.
    const height = box.clientHeight + 'px';
    if (box.style.getPropertyValue('--lyrics-h') === height) return;
    box.style.setProperty('--lyrics-h', height);
    if (root.dataset.layout === 'page' && root.dataset.mode === 'watch' && state.ed)
      syncFocus(position(), { force: true });
  };
  measureLyrics();
  new ResizeObserver(measureLyrics).observe(box);
  window.addEventListener('resize', measureLyrics);
  const sizing = new ResizeObserver(() =>
    requestAnimationFrame(() => {
      // Player size affects observed area. Commit next frame.
      sizeVideo();
      if (document.querySelector('.menu:popover-open')) syncModal();
    })
  );
  // In scrolling layout only the editor has a box whose size reflects cards disappearing above the work area.
  for (const node of [
    root,
    $('workarea'),
    $('left-column'),
    $('timing-bar'),
    document.querySelector('.ed-dock'),
    document.querySelector('.ed-toolbar'),
  ])
    sizing.observe(node);
  const timingBar = $('timing-bar'),
    player = $('video-frame'),
    watchBar = root.querySelector('.transport');
  const syncPhoneRows = () => syncPhoneWatchRows(timingBar, player, watchBar),
    watchSizing = new ResizeObserver(syncPhoneRows);
  for (const node of [root, player, watchBar, timingBar]) watchSizing.observe(node, { box: 'border-box' });
  const phoneChanged = () => {
    const wasPhone = !!root.dataset.phone;
    if (!syncPhone()) return;
    syncPhoneMaking({ layoutChanged: true });
    if (!root.dataset.phone) setLoop(null);
    if (wasPhone !== !!root.dataset.phone && state.ed) {
      renderSticks(true);
      renderMembers();
      renderSelected();
    }
    syncTiming();
    syncPhoneRows(); // A hidden bar can stay at zero across the phone breakpoint.
    layoutTimeline();
  };
  window.addEventListener('resize', () => {
    phoneChanged();
    sizeVideo();
  });
  phoneLayout?.addEventListener?.('change', phoneChanged);
  window.screen?.orientation?.addEventListener?.('change', phoneChanged);
  wireLayout();
  wireMemberOrder();
  $('callnames-list').addEventListener('change', countCallNames);
  $('callnames-script').addEventListener('change', changeCallNameScript);
  onSubmit($('callnames-form'), applyCallNames);
  onSubmit($('rename-form'), () => renameMember($('rename-dialog').dataset.member, $('rename-name').value));
  wireWordTapNext();
  wireDrafts();
  setupSubtitleExport({
    $,
    t,
    lib,
    chart,
    shareLink,
    describeStart,
    returnFocus: $('more-button'),
    songStart: () => (state.video ? songStartOf(state.video) : null),
    fileName: extension => fileName(chart().song).replace(/\.cheer\.json$/, extension),
  });
  $('draft-dialog').addEventListener('close', resetDraftLink);
  $('paste-text').addEventListener('paste', event => {
    // Also accept cheer files outside text fields elsewhere on the page.
    const text = event.clipboardData ? event.clipboardData.getData('text/plain') : '';
    if (!text) return;
    event.preventDefault();
    $('paste-text').value = text;
    loadPasted(text);
  });
  document.addEventListener('paste', async event => {
    if (!state.ed || typingTarget(event.target) || document.querySelector('dialog[open]') || !event.clipboardData)
      return;
    const text = event.clipboardData.getData('text/plain');
    if (text.length > cheer.MAX_BYTES || !/^\s*\{/.test(text)) return; // Leave ordinary paste alone unless the object has cheer format.
    let format;
    try {
      format = JSON.parse(text).format;
    } catch {
      return;
    }
    if (format !== cheer.FORMAT) return;
    event.preventDefault();
    const message = await receivePastedText(text);
    if (message) status(message, true);
  });
  $('draft-launch').addEventListener('click', event => {
    if (!draftSnapshot || draftSnapshot !== chart()) {
      event.preventDefault();
      resetDraftLink();
    }
  });
  const editKey = setupEditKey($('submission-panel'), t),
    submission = setupSubmission(
      $,
      target => {
        const { prepared, mode, outcome, editing } = renderShare();
        if (mode !== 'file') throw new Error(t('editor.share.checkRequired'));
        if (editing && !target?.sha256) throw new Error(t('editor.share.missingRevision'));
        return {
          chart: outcome.kind === 'unchecked' ? E.serialize(prepared) : outcome.text,
          ...(target ? { target } : {}),
          ...editKey.fields(!!target),
        };
      },
      result => editKey.report(result),
      () => editKey.pageOnly()
    );
  wireShare(editKey, submission);
  watchComposition();
}
