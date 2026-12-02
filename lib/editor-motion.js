'use strict';

// Resolve a corner against the final, unscaled menu. Clamping to the viewport can
// put the trigger nearer the opposite edge from its usual right-aligned position.
function menuOrigin(anchor, left, width, verticalEdge) {
  const center = (anchor.left + anchor.right) / 2;
  return (center < left + width / 2 ? 'left ' : 'right ') + verticalEdge;
}

function motionMilliseconds(token) {
  const match = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(token.trim());
  return match ? Number(match[1]) * (match[2] === 's' ? 1000 : 1) : 0;
}

// Invert the final tab box onto the slider's currently painted rectangle.
function tabTransform(from, to) {
  if (!from?.width || !from.height || !to?.width || !to.height) return null;
  return { x: from.left - to.left, y: from.top - to.top,
    scaleX: from.width / to.width, scaleY: from.height / to.height };
}

module.exports = { menuOrigin, motionMilliseconds, tabTransform };
