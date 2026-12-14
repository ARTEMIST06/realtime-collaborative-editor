'use strict';

const http = require('http');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const { DocumentStore } = require('./documentStore');

const COLORS = ['#e74c3c', '#2980b9', '#27ae60', '#8e44ad', '#d35400', '#16a085', '#c0392b', '#2c3e50'];

/**
 * Build the app without listening, so tests can bind an ephemeral port.
 * Options: { dataFile } — JSON file for document persistence, or null
 * for pure in-memory (used by tests).
 */
function createServer(options = {}) {
  const app = express();
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.get('/health', (req, res) => res.json({ status: 'ok' }));

  const httpServer = http.createServer(app);
  const io = new Server(httpServer);
  const store = new DocumentStore(
    options.dataFile === undefined
      ? path.join(__dirname, '..', 'data', 'documents.json')
      : options.dataFile
  );

  // roomId -> Map(socketId -> { id, name, color, selection })
  const presence = new Map();
  let colorCounter = 0;

  function usersIn(roomId) {
    return Array.from((presence.get(roomId) || new Map()).values());
  }

  io.on('connection', (socket) => {
    let roomId = null;

    socket.on('join', ({ roomId: requestedRoom, name } = {}, ack) => {
      roomId = String(requestedRoom || 'default').slice(0, 64);
      const user = {
        id: socket.id,
        name: String(name || 'Anonymous').slice(0, 40),
        color: COLORS[colorCounter++ % COLORS.length],
        selection: null,
      };
      socket.join(roomId);
      if (!presence.has(roomId)) presence.set(roomId, new Map());
      presence.get(roomId).set(socket.id, user);

      const snapshot = store.getSnapshot(roomId);
      if (typeof ack === 'function') {
        ack({ ...snapshot, user, users: usersIn(roomId) });
      }
      socket.to(roomId).emit('presence', { users: usersIn(roomId) });
    });

    socket.on('patch', ({ baseVersion, patch } = {}, ack) => {
      if (!roomId) return ack && ack({ error: 'Join a room first' });
      try {
        const result = store.applyPatch(roomId, baseVersion, patch, socket.id);
        // Everyone else applies the (possibly transformed) patch.
        socket.to(roomId).emit('patch', {
          version: result.version,
          patch: result.patch,
          authorId: socket.id,
        });
        if (typeof ack === 'function') {
          ack({ version: result.version, patch: result.patch });
        }
      } catch (err) {
        if (typeof ack === 'function') ack({ error: err.message });
      }
    });

    socket.on('selection', (selection) => {
      if (!roomId || !presence.has(roomId)) return;
      const user = presence.get(roomId).get(socket.id);
      if (!user) return;
      user.selection =
        selection && Number.isInteger(selection.start) && Number.isInteger(selection.end)
          ? { start: selection.start, end: selection.end }
          : null;
      socket.to(roomId).emit('presence', { users: usersIn(roomId) });
    });

    socket.on('disconnect', () => {
      if (roomId && presence.has(roomId)) {
        presence.get(roomId).delete(socket.id);
        socket.to(roomId).emit('presence', { users: usersIn(roomId) });
      }
    });
  });

  return { app, httpServer, io, store };
}

if (require.main === module) {
  const port = process.env.PORT || 3000;
  const { httpServer } = createServer();
  httpServer.listen(port, () => {
    console.log(`Realtime collaborative editor: http://localhost:${port}`);
  });
}

module.exports = { createServer };
