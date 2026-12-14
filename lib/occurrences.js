'use strict';
const { memo } = require('./cheer');
function bucket(groups, key) {
  if (!groups.has(key)) groups.set(key, []);
  return groups.get(key);
}
/** Read only up to the next match, even on the first lookup of a key. */ function takeIndex(
  items,
  keyOf = item => item
) {
  const group = memo(() => ({ indices: [], head: 0 }));
  let next = 0;
  return key => {
    const hits = group(key);
    while (hits.head === hits.indices.length && next < items.length) {
      const i = next++;
      group(keyOf(items[i], i)).indices.push(i);
    }
    if (hits.head < hits.indices.length) return hits.indices[hits.head++];
  };
}
module.exports = { bucket, takeIndex };
