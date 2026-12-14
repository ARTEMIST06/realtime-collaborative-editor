# Realtime Collaborative Editor

Multiple people edit the same document at the same time, in separate
rooms, with live presence — built with Node.js, Express and Socket.IO.
Synchronisation uses **server-authoritative versioned patches** with a
small operational-transform-style adjustment for stale clients
("OT-lite", explained honestly below).

## Features

- **Rooms** — each room is an independent document; edits never leak
  between rooms (verified by test).
- **Realtime sync** — typing in one client appears in every other
  client in the room over WebSockets (Socket.IO).
- **Versioned patches** — clients send small diffs
  (`{start, deleteCount, insertText}`) tagged with the document version
  they were based on, not the whole document.
- **Stale-client transform** — if a patch was created against an older
  version, the server shifts/clamps its offsets against every patch it
  missed before applying it.
- **Presence** — live list of who is in the room, each with an assigned
  colour.
- **Cursor-lite** — each user's current selection (character offsets)
  is broadcast and shown next to their name.
- **Persistence** — documents are saved to `data/documents.json` after
  every accepted patch and reloaded on restart. Presence is ephemeral
  and intentionally not persisted.
- **Late joiners** receive the current document snapshot + version.

## Quick start

```bash
npm install
npm start          # http://localhost:3000
```

Open the page in two browser windows/tabs, join the same room with
different names, and type in either one. Join a different room name to
get a separate document. Set `PORT` to change the port.

## Run the tests

```bash
npm test
```

The integration test starts the real server on an ephemeral port and
connects real `socket.io-client` instances. It verifies:

1. Diff/transform unit behaviour.
2. Two clients in one room sync an edit, see each other in presence,
   and a late joiner receives the current snapshot.
3. A stale patch (created against an old version) is transformed:
   document `hello`, one client prepends `>> `, the other appends `!`
   against the old version — final text is `>> hello!`, not `>> he!llo`.
4. Room isolation: a client in another room receives nothing.

## Architecture

```
Browser (public/app.js)
  textarea ──diff──▶ patch {baseVersion, start, deleteCount, insertText}
        ▲                         │  Socket.IO
        │ remote patch            ▼
Server (src/server.js) ──▶ DocumentStore (src/documentStore.js)
  rooms, presence,           per-room { text, version, history[] }
  selection broadcast        transform vs. history, apply, persist
```

| File | Responsibility |
|---|---|
| `src/server.js` | Express static hosting + Socket.IO events (`join`, `patch`, `selection`, `disconnect`), presence map, colour assignment. `createServer()` is exported without listening so tests can bind port 0. |
| `src/documentStore.js` | Server-authoritative documents: version counter, patch history, JSON file persistence. |
| `src/transform.js` | `transformPatch()` (OT-lite offset adjustment) and `applyPatchToText()` with bounds clamping. |
| `src/diff.js` | `computePatch()` — common prefix/suffix diff producing one patch. |
| `public/` | Plain HTML/CSS/JS client (no build step). Tracks `knownText`/`knownVersion`, diffs local typing, applies remote patches while nudging the cursor. |
| `test/integration.test.js` | Node's built-in test runner + real socket clients. |

## How the sync works (explain-it-in-viva version)

1. The server is the **single source of truth**. Each room's document
   has a `version` that increments by 1 per accepted patch, and a
   `history` array where `history[i]` is the patch that created
   version `i + 1`.
2. A client remembers the last version it agreed with the server
   (`knownVersion`) and the corresponding text (`knownText`). When the
   user types, it diffs the textarea against `knownText` (common
   prefix/suffix) and sends one patch with `baseVersion = knownVersion`.
3. If `baseVersion` equals the server version, the patch applies
   directly. If it is older, the client missed some patches, so the
   server **transforms** the incoming patch against each missed patch
   in order: an intervening edit entirely before it shifts its offset;
   entirely after it changes nothing; an overlapping edit clamps the
   patch so it never deletes text it never saw.
4. The server applies the transformed patch, bumps the version,
   appends to history, persists to disk, acknowledges the sender with
   the final patch + version, and broadcasts the patch to everyone else
   in the room. Because the server applies patches in exactly one
   order, **all clients converge on identical text**.
5. Presence and selections are separate lightweight events; they never
   touch the document or its version.

**Why not full Operational Transformation or a CRDT?** Full OT (as in
Google Docs) splits operations per character and proves intention
preservation for every interleaving; CRDTs (e.g. Yjs) make every
character carry a unique ID so replicas merge without a central
server. This project deliberately implements the simpler
server-authoritative core of the idea — versioned patches + offset
transform — which is correct for non-overlapping concurrent edits and
deterministic (convergent) for overlapping ones, at the cost of the
overlapping-edit semantics described under Limitations.

## Limitations (honest)

- **OT-lite, not full OT:** simultaneous edits to the *same* characters
  are resolved by server order with clamping; the result is consistent
  for everyone but may not preserve both users' exact intentions the
  way Google Docs would.
- **Single-range patches:** one diff = one contiguous range. A
  multi-site change (find-replace-all) becomes one large patch.
- **No offline editing / reconnect merge:** a disconnected client
  rejoins and takes the server snapshot; unsent local typing is lost.
- **No authentication or permissions:** anyone who knows a room name
  can join and edit. Room names are not a security boundary.
- **History grows forever** in memory and in the JSON file (needed for
  transforming stale patches); a production version would snapshot and
  prune, and use a real database.
- **Single server process:** rooms/presence live in one Node process;
  horizontal scaling would need a Socket.IO adapter (e.g. Redis) and
  shared document storage.
- Plain text only — no rich text, comments, or undo history UI.

## Possible extensions

- Swap the patch layer for Yjs/CRDT for offline support.
- Add auth + per-room permissions, document list UI, and named
  documents instead of room-name-as-document.
- Snapshot + history pruning, PostgreSQL persistence.
- Rich-text editor (e.g. CodeMirror/ProseMirror) on the same protocol.
