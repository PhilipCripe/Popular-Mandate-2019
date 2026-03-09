'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // File I/O
  readJson:    (relPath) => ipcRenderer.invoke('read-json', relPath),
  saveGame:    (data)    => ipcRenderer.invoke('save-game', data),
  loadGame:    ()        => ipcRenderer.invoke('load-game'),
  hasSave:     ()        => ipcRenderer.invoke('has-save'),

  // AI lifecycle
  initAI:      ()        => ipcRenderer.send('init-ai'),
  onAiStatus:  (cb)      => ipcRenderer.on('ai-status', (_e, d) => cb(d)),

  // Chat — streaming
  chat:        (sessionKey, systemPrompt, message) =>
    ipcRenderer.send('chat', { sessionKey, systemPrompt, message }),
  onChunk:     (cb)      => ipcRenderer.on('chat-chunk', (_e, d) => cb(d)),
  clearSession:(key)     => ipcRenderer.send('clear-session', { sessionKey: key }),

  // Audio
  listAudio:   ()        => ipcRenderer.invoke('list-audio'),

  // Window controls
  minimize:    ()        => ipcRenderer.send('window-minimize'),
  maximize:    ()        => ipcRenderer.send('window-maximize'),
  close:       ()        => ipcRenderer.send('window-close'),

  // Open URL in system browser
  openExternal: (url)   => ipcRenderer.send('open-external', url),

  // GameChanger entitlements
  getEntitlements:      ()              => ipcRenderer.invoke('get-entitlements'),
  getAuthStatus:        ()              => ipcRenderer.invoke('get-auth-status'),
  signOut:              ()              => ipcRenderer.invoke('sign-out'),
  gcLogin:              (email, pass)   => ipcRenderer.invoke('gc-login', { email, password: pass }),
  onEntitlementsUpdated:(cb)            => ipcRenderer.on('entitlements-updated', (_e, d) => cb(d)),
});
