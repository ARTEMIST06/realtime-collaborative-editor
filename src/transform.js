'use strict';

/**
 * Operational-transform-lite for a single-range text patch.
 *
 * A patch is: { start, deleteCount, insertText }
 * meaning "at offset `start`, remove `deleteCount` characters and insert
 * `insertText`". A client creates a patch against the document version it
 * last saw (`baseVersion`). If other patches landed in the meantime, the
 * server transforms the incoming patch against each of those intervening
 * patches (in version order) so its offsets refer to the current text.
 *
 * This is deliberately NOT a full OT implementation (no per-character
 * operation splitting, no intention preservation for overlapping edits).
 * It handles the common, explainable cases correctly:
 *   1. Intervening edit entirely before this patch  -> shift offset.
 *   2. Intervening edit entirely after this patch   -> no change.
 *   3. Overlapping edits                            -> clamp/move the
 *      patch start past the intervening insertion and shrink its delete
 *      range so it does not delete text it never saw. The result is
 *      deterministic because the server applies patches in one order,
 *      so every client converges on the server's text.
 */
function transformPatch(patch, against) {
  let { start, deleteCount } = patch;
  const insertText = patch.insertText || '';
  const aStart = against.start;
  const aEnd = against.start + against.deleteCount;
  const aInsertLen = (against.insertText || '').length;

  if (aEnd <= start) {
    // Case 1: intervening edit is entirely before us.
    start += aInsertLen - against.deleteCount;
  } else if (aStart >= start + deleteCount) {
    // Case 2: intervening edit is entirely after us.
    // Nothing to adjust.
  } else {
    // Case 3: overlap. If our start fell inside the region the other
    // edit deleted, move it to just after their inserted text.
    if (start > aStart) {
      const overlapBefore = Math.min(start, aEnd) - aStart;
      deleteCount = Math.max(0, deleteCount - overlapBefore);
      start = aStart + aInsertLen;
    } else {
      // Our range starts before theirs: do not delete their new text.
      const overlap = Math.min(start + deleteCount, aEnd) - aStart;
      if (overlap > 0) deleteCount = Math.max(0, deleteCount - overlap);
    }
  }
  return { start: Math.max(0, start), deleteCount: Math.max(0, deleteCount), insertText };
}

/** Apply a patch to a string, clamping offsets to the document bounds. */
function applyPatchToText(text, patch) {
  const start = Math.min(Math.max(0, patch.start), text.length);
  const deleteCount = Math.min(Math.max(0, patch.deleteCount), text.length - start);
  return text.slice(0, start) + (patch.insertText || '') + text.slice(start + deleteCount);
}

module.exports = { transformPatch, applyPatchToText };
