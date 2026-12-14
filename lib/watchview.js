'use strict'; // Page layout and the watch list without lyrics.
const { watchRow } = require('./editor');
const BENCH_MARGIN = 16; // Require headroom before entering two columns to avoid repeated switching.
/** Whether the bench's columns and rows fit. A page needs the margin before returning to the bench; a bench yields as soon as it stops fitting. */
function fitsBench(width, height, requiredWidth, requiredHeight, previous) {
  const margin = previous === 'page' ? BENCH_MARGIN : 0;
  return width >= requiredWidth + margin && height >= requiredHeight + margin;
}
const STACK_GAIN = 1.5; // Stack only when the player gains enough width to justify a shorter list.
/** Allow room for the list under a 16:9 player, excluding timing controls. Apply the margin only on entry. */
const stacksPlayer = ({ full, beside, room, list, stacked }) =>
  full >= beside * STACK_GAIN && room >= (full * 9) / 16 + list + (stacked ? 0 : BENCH_MARGIN);
/** Keep menus on the trigger's side of the player if possible. Otherwise prefer the taller strip. */
function menuRoom({ anchor, frame, viewport, width, start = false, up = false, needs = 0, gap = 8 }) {
  const left = Math.max(gap, Math.min(viewport.width - width - gap, start ? anchor.left : anchor.right - width));
  let ceiling = gap,
    floor = viewport.height - gap;
  if (frame.width > 0 && left < frame.right && left + width > frame.left) {
    const above = frame.top - gap,
      below = frame.bottom + gap,
      taller = floor - below >= above - ceiling ? 'below' : 'above';
    const side =
      anchor.top >= frame.bottom && floor - below >= needs
        ? 'below'
        : anchor.bottom <= frame.top && above - ceiling >= needs
          ? 'above'
          : taller;
    if (side === 'below') ceiling = Math.max(ceiling, below);
    else floor = Math.min(floor, above);
  }
  const least = Math.min(120, Math.max(0, floor - ceiling)),
    bottom = up ? Math.min(floor, Math.max(ceiling + least, anchor.top - 6)) : undefined;
  const top = up ? undefined : Math.max(ceiling, Math.min(floor - least, anchor.bottom + 6));
  return { left, ceiling, floor, top, bottom, height: Math.max(0, up ? bottom - ceiling : floor - top) };
}
module.exports = { watchRow, fitsBench, stacksPlayer, menuRoom };
