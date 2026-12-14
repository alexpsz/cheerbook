'use strict';
// Resolve the corner against the final unscaled menu because viewport clamping can move the trigger.
const menuOrigin = (anchor, left, width, verticalEdge) =>
  ((anchor.left + anchor.right) / 2 < left + width / 2 ? 'left ' : 'right ') + verticalEdge;
function motionMilliseconds(token) {
  const match = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(token.trim());
  return match ? Number(match[1]) * (match[2] === 's' ? 1000 : 1) : 0;
}
/** Invert the final tab box onto the slider's currently painted rectangle. */ function tabTransform(from, to) {
  if (!from?.width || !from.height || !to?.width || !to.height) return null;
  return {
    x: from.left - to.left,
    y: from.top - to.top,
    scaleX: from.width / to.width,
    scaleY: from.height / to.height,
  };
}
module.exports = { menuOrigin, motionMilliseconds, tabTransform };
