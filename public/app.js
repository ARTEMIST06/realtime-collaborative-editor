'use strict';

/* Browser client. Keeps `knownText`/`knownVersion` = last state agreed
 * with the server. Local typing is diffed against knownText and sent as
 * one patch; remote patches are applied to both knownText and the
 * textarea, nudging the local cursor if the edit was before it. */

const editor = document.getElementById('editor');
const statusEl = document.getElementById('status');
const versionEl = document.getElementById('version');
const usersEl = document.getElementById('users');

let socket = null;
let knownText = '';
let knownVersion = 0;
let sending = false;

function computePatch(oldText, newText) {
  if (oldText === newText) return null;
  let prefix = 0;
  const maxPrefix = Math.min(oldText.length, newText.length);
  while (prefix < maxPrefix && oldText[prefix] === newText[prefix]) prefix += 1;
  let suffix = 0;
  const maxSuffix = Math.min(oldText.length - prefix, newText.length - prefix);
  while (suffix < maxSuffix && oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]) suffix += 1;
  return {
    start: prefix,
    deleteCount: oldText.length - prefix - suffix,
    insertText: newText.slice(prefix, newText.length - suffix),
  };
}

function applyPatch(text, patch) {
  const start = Math.min(Math.max(0, patch.start), text.length);
  const del = Math.min(Math.max(0, patch.deleteCount), text.length - start);
  return text.slice(0, start) + patch.insertText + text.slice(start + del);
}

function renderUsers(users) {
  usersEl.innerHTML = '';
  for (const u of users) {
    const li = document.createElement('li');
    const sel = u.selection ? ` — chars ${u.selection.start}–${u.selection.end}` : '';
    li.innerHTML = `<span class="dot" style="background:${u.color}"></span>`;
    li.appendChild(document.createTextNode(`${u.name}${sel}`));
    usersEl.appendChild(li);
  }
}

function sendLocalPatch() {
  if (!socket || sending) return;
  const patch = computePatch(knownText, editor.value);
  if (!patch) return;
  sending = true;
  socket.emit('patch', { baseVersion: knownVersion, patch }, (res) => {
    sending = false;
    if (res && !res.error) {
      knownText = applyPatch(knownText, res.patch);
      knownVersion = res.version;
      versionEl.textContent = String(knownVersion);
      // The server may have transformed our patch; if the textarea no
      // longer matches knownText and user is not mid-keystroke beyond
      // it, queue another diff pass.
      sendLocalPatch();
    } else {
      statusEl.textContent = `patch rejected: ${res && res.error}`;
    }
  });
}

document.getElementById('joinBtn').addEventListener('click', () => {
  if (socket) socket.disconnect();
  socket = io();
  const name = document.getElementById('name').value || 'Anonymous';
  const roomId = document.getElementById('room').value || 'default';

  socket.on('connect', () => {
    socket.emit('join', { roomId, name }, (res) => {
      knownText = res.text;
      knownVersion = res.version;
      editor.value = res.text;
      editor.disabled = false;
      versionEl.textContent = String(knownVersion);
      statusEl.textContent = `connected to room "${roomId}" as ${res.user.name}`;
      renderUsers(res.users);
    });
  });

  socket.on('patch', ({ version, patch }) => {
    const cursor = editor.selectionStart;
    knownText = applyPatch(knownText, patch);
    knownVersion = version;
    versionEl.textContent = String(version);
    // Apply to the visible textarea too (it may hold unsent typing;
    // the next diff pass reconciles anything left over).
    editor.value = applyPatch(editor.value, patch);
    const shift = patch.start < cursor ? patch.insertText.length - patch.deleteCount : 0;
    editor.setSelectionRange(cursor + shift, cursor + shift);
  });

  socket.on('presence', ({ users }) => renderUsers(users));
  socket.on('disconnect', () => { statusEl.textContent = 'disconnected'; });
});

editor.addEventListener('input', sendLocalPatch);
for (const evt of ['select', 'keyup', 'click']) {
  editor.addEventListener(evt, () => {
    if (socket) socket.emit('selection', { start: editor.selectionStart, end: editor.selectionEnd });
  });
}
