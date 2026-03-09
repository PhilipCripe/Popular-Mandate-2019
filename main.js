'use strict';

const { app, BrowserWindow, ipcMain, shell } = require('electron');

const path = require('path');
const fs   = require('fs');

// ── GameChanger Entitlements ───────────────────────────────────────────────────

// GameChanger Cloudflare Pages deployment.
// Set GC_ORIGIN in your environment to override (e.g. for a custom domain).
const GC_ORIGIN       = process.env.GC_ORIGIN || 'https://gamechanger-e1j.pages.dev';
const GC_API          = `${GC_ORIGIN}/api/v1`;
const tokenPath       = () => path.join(app.getPath('userData'), 'gc_auth.json');
const entitlePath     = () => path.join(app.getPath('userData'), 'gc_entitlements.json');
const CACHE_TTL_MS    = 7 * 24 * 60 * 60 * 1000; // 7 days offline grace

function getStoredToken() {
  try { return JSON.parse(fs.readFileSync(tokenPath(), 'utf8')).token || null; }
  catch { return null; }
}

function storeToken(token) {
  fs.writeFileSync(tokenPath(), JSON.stringify({ token, storedAt: Date.now() }, null, 2));
}

function clearToken() {
  try { fs.unlinkSync(tokenPath()); } catch {}
  try { fs.unlinkSync(entitlePath()); } catch {}
}

function getCachedEntitlements() {
  try {
    const d = JSON.parse(fs.readFileSync(entitlePath(), 'utf8'));
    if (Date.now() - d.cachedAt < CACHE_TTL_MS) return d.items || [];
  } catch {}
  return [];
}

async function refreshEntitlements(token) {
  try {
    const res = await fetch(`${GC_API}/entitlements`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const items = data.items || [];
    fs.writeFileSync(entitlePath(), JSON.stringify({ items, cachedAt: Date.now() }, null, 2));
    return items;
  } catch (err) {
    console.warn('Entitlements refresh failed:', err.message);
    return getCachedEntitlements();
  }
}

async function handleDeepLink(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'auth') return;
    const token = parsed.searchParams.get('token');
    if (!token) return;
    storeToken(token);
    const items = await refreshEntitlements(token);
    mainWindow?.webContents.send('entitlements-updated', items);
    mainWindow?.focus();
  } catch (err) {
    console.error('Deep link error:', err);
  }
}

// Register popularmandate:// protocol (takes effect after first install/run as admin)
app.setAsDefaultProtocolClient('popularmandate');

// Windows: second instance carries the deep-link URL in argv
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const url = argv.find(a => a.startsWith('popularmandate://'));
    if (url) handleDeepLink(url);
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
}

// ── Window ────────────────────────────────────────────────────────────────────

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width:  1600,
    height: 900,
    minWidth:  1280,
    minHeight: 720,
    backgroundColor: '#0a0a14',
    frame: false,
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration:  false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));
  mainWindow.setMenu(null);
}

app.whenReady().then(async () => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  // macOS: deep link arrives via open-url event
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleDeepLink(url);
  });

  // Refresh entitlements in background on launch if token exists
  const token = getStoredToken();
  if (token) refreshEntitlements(token).then(items => {
    mainWindow?.webContents.send('entitlements-updated', items);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ── File I/O ──────────────────────────────────────────────────────────────────

// Read a JSON file relative to the project root
ipcMain.handle('read-json', async (event, relPath) => {
  const fullPath = path.join(__dirname, relPath);
  try {
    return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  } catch (err) {
    console.error('read-json error:', relPath, err.message);
    return null;
  }
});

// Save / Load game state
const savePath = path.join(app.getPath('userData'), 'save.json');

ipcMain.handle('save-game', async (event, data) => {
  try {
    fs.writeFileSync(savePath, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch { return false; }
});

ipcMain.handle('load-game', async () => {
  try {
    if (!fs.existsSync(savePath)) return null;
    return JSON.parse(fs.readFileSync(savePath, 'utf8'));
  } catch { return null; }
});

ipcMain.handle('has-save', async () => fs.existsSync(savePath));

// ── AI ────────────────────────────────────────────────────────────────────────

let llamaModule  = null;
let llamaModel   = null;
// sessions: { sessionKey: { session, context } }
const sessions   = {};

function findModelPath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'model', 'model.gguf'),
    path.join(app.getAppPath(), 'model', 'model.gguf'),
    'C:\\Users\\cripe\\AppData\\Local\\llama.cpp\\Llama-3.2-3B-Instruct-Q4_K_M.gguf',
    'C:\\Users\\cripe\\AppData\\Local\\llama.cpp\\unsloth_Qwen3.5-4B-GGUF_Qwen3.5-4B-Q4_K_M.gguf',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function initAI(event) {
  try {
    event.sender.send('ai-status', { status: 'loading', message: 'Loading AI model...' });

    const { getLlama, LlamaChatSession } = await import('node-llama-cpp');

    const modelPath = findModelPath();
    if (!modelPath) {
      event.sender.send('ai-status', { status: 'error', message: 'Model file not found.' });
      return;
    }

    // Try GPU first (much faster); fall back to CPU if VRAM/driver unavailable
    let llama;
    try {
      event.sender.send('ai-status', { status: 'loading', message: 'Loading AI model (trying GPU)...' });
      llama = await getLlama();
    } catch {
      event.sender.send('ai-status', { status: 'loading', message: 'GPU unavailable, loading on CPU...' });
      llama = await getLlama({ gpu: false });
    }

    // gpuLayers:'auto' fills GPU VRAM with as many layers as fit; remainder on CPU
    llamaModel  = await llama.loadModel({ modelPath, gpuLayers: 'auto' });
    llamaModule = { LlamaChatSession };
    event.sender.send('ai-status', { status: 'ready', message: 'AI ready (GPU+CPU).' });
  } catch (err) {
    // If GPU load failed, retry fully on CPU
    try {
      event.sender.send('ai-status', { status: 'loading', message: 'Retrying on CPU...' });
      const { getLlama, LlamaChatSession } = await import('node-llama-cpp');
      const llama = await getLlama({ gpu: false });
      llamaModel  = await llama.loadModel({ modelPath: findModelPath() });
      llamaModule = { LlamaChatSession };
      event.sender.send('ai-status', { status: 'ready', message: 'AI ready (CPU).' });
    } catch (err2) {
      console.error('AI init error:', err2);
      event.sender.send('ai-status', { status: 'error', message: String(err2) });
    }
  }
}

// Each session gets its own context so sequences never collide.
// Model weights are shared (loaded once); only the small KV cache is per-session.
async function getOrCreateSession(sessionKey, systemPrompt) {
  if (sessions[sessionKey]) {
    sessions[sessionKey].lastUsed = Date.now();
    return sessions[sessionKey].session;
  }
  if (!llamaModel || !llamaModule) return null;

  // Try progressively smaller context sizes, evicting old sessions if needed
  const sizes = [512, 256, 128];
  for (const contextSize of sizes) {
    for (let evict = 0; evict <= Math.max(Object.keys(sessions).length, 1); evict++) {
      try {
        const context = await llamaModel.createContext({ contextSize });
        const session = new llamaModule.LlamaChatSession({
          contextSequence: await context.getSequence(),
          systemPrompt,
        });
        sessions[sessionKey] = { session, context, lastUsed: Date.now() };
        console.log(`Session created with contextSize=${contextSize}`);
        return session;
      } catch (err) {
        const keys = Object.keys(sessions);
        if (keys.length === 0) break; // nothing to evict, try smaller size
        const oldest = keys.sort((a, b) => sessions[a].lastUsed - sessions[b].lastUsed)[0];
        console.warn(`Evicting session ${oldest} (contextSize=${contextSize} failed: ${err.message})`);
        sessions[oldest]?.context?.dispose?.();
        delete sessions[oldest];
      }
    }
  }
  return null;
}

// ── IPC handlers ──────────────────────────────────────────────────────────────

ipcMain.handle('get-entitlements', async () => {
  const token = getStoredToken();
  if (token) return await refreshEntitlements(token);
  return getCachedEntitlements();
});

ipcMain.handle('get-auth-status', async () => {
  const token = getStoredToken();
  if (!token) return { connected: false };
  // Return stored email too so the UI can display "Connected as …"
  try {
    const raw = JSON.parse(fs.readFileSync(tokenPath(), 'utf8'));
    return { connected: true, email: raw.email || null };
  } catch { return { connected: true, email: null }; }
});

ipcMain.handle('sign-out', async () => { clearToken(); return true; });

// In-game login — POST credentials to GameChanger, store token on success
ipcMain.handle('gc-login', async (_event, { email, password }) => {
  try {
    const res = await fetch(`${GC_ORIGIN}/api/auth/login`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error || 'Login failed' };
    // Store token + email so get-auth-status can return the email
    fs.writeFileSync(tokenPath(), JSON.stringify({ token: data.token, email, storedAt: Date.now() }, null, 2));
    const items = await refreshEntitlements(data.token);
    return { ok: true, email, items };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.on('init-ai', (event) => { initAI(event); });

ipcMain.on('chat', async (event, { sessionKey, systemPrompt, message }) => {
  if (!llamaModule) {
    event.sender.send('chat-chunk', { sessionKey, chunk: '[AI not ready — check status bar]', done: true });
    return;
  }

  // Helper: attempt one prompt, returns true on success
  async function tryPrompt(sess) {
    await sess.prompt(message, {
      maxTokens: 220,
      onTextChunk(chunk) {
        event.sender.send('chat-chunk', { sessionKey, chunk, done: false });
      },
    });
  }

  // Up to 2 attempts: first with existing/new session, second with a fresh one
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const session = await getOrCreateSession(sessionKey, systemPrompt);
      if (!session) {
        // Model loaded but can't allocate context — try smaller size on second attempt
        if (attempt === 0) {
          sessions[sessionKey]?.context?.dispose?.();
          delete sessions[sessionKey];
          continue;
        }
        event.sender.send('chat-chunk', { sessionKey, chunk: 'AI context unavailable — try restarting the game.', done: true });
        return;
      }
      await tryPrompt(session);
      event.sender.send('chat-chunk', { sessionKey, chunk: '', done: true });
      return;
    } catch (err) {
      console.warn(`Chat attempt ${attempt + 1} failed:`, err.message);
      // Silently reset session and retry
      sessions[sessionKey]?.context?.dispose?.();
      delete sessions[sessionKey];
    }
  }

  // Both attempts failed — respond gracefully without showing a technical error
  event.sender.send('chat-chunk', {
    sessionKey,
    chunk: 'I need a moment to collect my thoughts. Please try again.',
    done: true,
  });
});

ipcMain.on('clear-session', (event, { sessionKey }) => {
  sessions[sessionKey]?.context?.dispose?.();
  delete sessions[sessionKey];
});

ipcMain.handle('list-audio', async () => {
  const audioDir = path.join(__dirname, 'assets', 'audio');
  try {
    return fs.readdirSync(audioDir)
      .filter(f => /\.(mp3|wav|ogg)$/i.test(f))
      .map(f => 'file:///' + path.join(audioDir, f).replace(/\\/g, '/'));
  } catch { return []; }
});

ipcMain.on('open-external', (_event, url) => shell.openExternal(url));

ipcMain.on('window-minimize', () => mainWindow?.minimize());
ipcMain.on('window-maximize', () => {
  if (mainWindow?.isMaximized()) mainWindow.unmaximize();
  else mainWindow?.maximize();
});
ipcMain.on('window-close', () => mainWindow?.close());
