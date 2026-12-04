'use strict';
// Rules of the web editor's layout and watching mode that are the page's own (the lyric list itself
// follows Liveglow, lib/lyricsview.js). Pure: no DOM.
const { eventName, eventTitle, watchCues } = require('./editor');

/**
 * What the watching list calls a cheer when the cheers are the whole list (no lyrics): the name it
 * really has, else all its words with the members' names filled in. The shortened title ("提示：" and
 * eight characters, a MIX's first two words) is for places with no room, never for this list.
 */
function watchTitle(event, chart, library) {
  return eventName(event, library) || watchCues([{ event }], chart, { library })[0]?.text || eventTitle(event, chart, library);
}

// The bench is the two-column arrangement, the page the stacked one. Changing from one to the other
// needs this much to spare, so a browser toolbar sliding in and out does not flip the arrangement.
const BENCH_MARGIN = 16;

/** Whether the bench's columns and rows fit. A page needs the margin before returning to the bench; a bench yields as soon as it stops fitting. */
function fitsBench(width, height, requiredWidth, requiredHeight, previous) {
  const margin = previous === 'page' ? BENCH_MARGIN : 0;
  return width >= requiredWidth + margin && height >= requiredHeight + margin;
}

/**
 * Watching with a player in a window where the bench fits: whether the player goes over the list
 * instead. Beside the list it gets the width the list leaves (`beside`); over it, the whole width
 * (`full`). It goes over when that is wider and the list below still keeps `list` of the `room`
 * (heights in px): a tablet held upright, a tall narrow window. Sideways the height runs out first.
 */
function stacksPlayer({ full, beside, room, list, previous }) {
  return full > beside && room >= full * 9 / 16 + list + (previous === 'bench' ? BENCH_MARGIN : 0);
}

module.exports = { watchTitle, fitsBench, stacksPlayer };
