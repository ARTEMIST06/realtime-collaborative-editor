'use strict';

const fs = require('fs');
const path = require('path');
const { transformPatch, applyPatchToText } = require('./transform');

/**
 * Server-authoritative document store.
 *
 * Each room owns one document: { text, version, history[] }.
 * `version` increments by 1 for every accepted patch and `history[i]`
 * is the patch that produced version i+1. That history is what lets the
 * server transform a stale client's patch (baseVersion < version)
 * against every patch it missed.
 *
 * Persistence: if `filePath` is given, documents are loaded from it on
 * construction and written back (JSON) after each accepted patch.
 * Presence is NOT persisted — it is ephemeral by nature.
 */
class DocumentStore {
  constructor(filePath = null) {
    this.filePath = filePath;
    this.documents = new Map(); // roomId -> { text, version, history }
    if (filePath) this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const data = JSON.parse(raw);
      for (const [roomId, doc] of Object.entries(data)) {
        this.documents.set(roomId, {
          text: String(doc.text || ''),
          version: Number(doc.version || 0),
          history: Array.isArray(doc.history) ? doc.history : [],
        });
      }
    } catch (err) {
      if (err.code !== 'ENOENT') throw err; // first run: no file yet
    }
  }

  save() {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const data = Object.fromEntries(this.documents);
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2));
  }

  getOrCreate(roomId) {
    if (!this.documents.has(roomId)) {
      this.documents.set(roomId, { text: '', version: 0, history: [] });
    }
    return this.documents.get(roomId);
  }

  getSnapshot(roomId) {
    const doc = this.getOrCreate(roomId);
    return { text: doc.text, version: doc.version };
  }

  /**
   * Accept a patch created against `baseVersion`.
   * Transforms it against all intervening patches, applies it, bumps
   * the version, records history, persists, and returns the result.
   */
  applyPatch(roomId, baseVersion, patch, authorId) {
    const doc = this.getOrCreate(roomId);
    if (!Number.isInteger(baseVersion) || baseVersion < 0 || baseVersion > doc.version) {
      throw new Error(`Invalid baseVersion ${baseVersion} (current version ${doc.version})`);
    }
    if (!patch || !Number.isInteger(patch.start) || !Number.isInteger(patch.deleteCount)) {
      throw new Error('Patch must have integer start and deleteCount');
    }

    let transformed = {
      start: patch.start,
      deleteCount: patch.deleteCount,
      insertText: String(patch.insertText || ''),
    };
    // history[baseVersion] is the first patch the client had not seen.
    for (let v = baseVersion; v < doc.version; v += 1) {
      transformed = transformPatch(transformed, doc.history[v].patch);
    }

    doc.text = applyPatchToText(doc.text, transformed);
    doc.version += 1;
    doc.history.push({ version: doc.version, patch: transformed, authorId });
    this.save();
    return { version: doc.version, patch: transformed, text: doc.text };
  }
}

module.exports = { DocumentStore };
