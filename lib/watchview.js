'use strict';
// Rules of the web editor's watching mode that are the page's own (the lyric list itself follows
// Liveglow, lib/lyricsview.js). Pure: no DOM.
const { eventName, eventTitle, watchCues } = require('./editor');

/**
 * What the watching list calls a cheer when the cheers are the whole list (no lyrics): the name it
 * really has, else all its words with the members' names filled in. The shortened title ("提示：" and
 * eight characters, a MIX's first two words) is for places with no room, never for this list.
 */
function watchTitle(event, chart, library) {
  return eventName(event, library) || watchCues([{ event }], chart, { library })[0]?.text || eventTitle(event, chart, library);
}

module.exports = { watchTitle };
