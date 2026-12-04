// When the video this browser remembers for a song may be written (cheerbook.editor.videos.v1). It is kept under
// the song's artist and title, so a name that is still being typed must not be written: a pause in the middle of
// a word would put this video under whatever the name reads just then, over another song's, and push the oldest
// one out. app.js marks a write as due (`hold`) and asks for it (`settle`) on each save.
export function setupVideoMemory({ fields, write }) {
  let held = false;
  // The caret is in the title or the artist; a window that merely lost focus still counts.
  const naming = () => fields().includes(document.activeElement);
  /** Writes what is due, unless the name is still being given; then it stays due until a later call. */
  function settle() {
    if (!held || naming()) return;
    held = false;
    try { write(); } catch { /* video preference is optional */ }
  }
  return { hold() { held = true; }, held: () => held, settle };
}
