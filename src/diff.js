'use strict';

/**
 * Compute a single-range patch turning `oldText` into `newText` by
 * trimming the common prefix and common suffix. This is O(n) and good
 * enough for typing/pasting in a textarea; a multi-site edit (e.g.
 * find-replace-all) collapses into one larger patch, which is correct
 * but less granular than a character-level diff.
 * Returns null when the texts are identical.
 */
function computePatch(oldText, newText) {
  if (oldText === newText) return null;
  let prefix = 0;
  const maxPrefix = Math.min(oldText.length, newText.length);
  while (prefix < maxPrefix && oldText[prefix] === newText[prefix]) prefix += 1;

  let suffix = 0;
  const maxSuffix = Math.min(oldText.length - prefix, newText.length - prefix);
  while (
    suffix < maxSuffix &&
    oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  return {
    start: prefix,
    deleteCount: oldText.length - prefix - suffix,
    insertText: newText.slice(prefix, newText.length - suffix),
  };
}

module.exports = { computePatch };
