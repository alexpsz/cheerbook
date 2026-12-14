export function setupVideoMemory({ fields, write }) {
  // Wait for a stable song name. Partial edits can overwrite another video's history.
  let held = false;
  const naming = () => fields().includes(document.activeElement); // Title and artist stay active when only the window loses focus.
  /** Writes what is due, unless the name is still being given; then it stays due until a later call. */ function settle() {
    if (!held || naming()) return;
    held = false;
    try {
      write();
    } catch {
      /* video preference is optional */
    }
  }
  return {
    hold() {
      held = true;
    },
    held: () => held,
    settle,
  };
}
