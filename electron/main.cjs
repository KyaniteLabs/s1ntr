'use strict';

const { app, BrowserWindow, shell, session } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { stopChild } = require('./stopChild.cjs');

const DEFAULT_GUI_PORT = 5173;
const DEFAULT_API_PORT = 5174;
const STARTUP_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 250;

let studioProcess = null;
let studioExitInfo = null;
let mainWindow = null;
let currentStudioOrigin = null;

function brandEnv(suffix) {
  return process.env[`SINTER_${suffix}`] ?? process.env[`LIMINAL_${suffix}`];
}

function parsePort(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : fallback;
}

function repoRoot() {
  const candidates = [
    brandEnv('REPO_ROOT'),
    path.resolve(__dirname, '..'),
    process.resourcesPath ? path.join(process.resourcesPath, 'app') : undefined,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'package.json'))) {
      return candidate;
    }
  }

  return path.resolve(__dirname, '..');
}

function request(url, timeoutMs = 2_000) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve({ ok: Boolean(res.statusCode && res.statusCode >= 200 && res.statusCode < 400), statusCode: res.statusCode || 0 });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, statusCode: 0 });
    });
    req.on('error', () => resolve({ ok: false, statusCode: 0 }));
  });
}

async function waitFor(url, { timeoutMs = STARTUP_TIMEOUT_MS, abortOnStudioExit = false } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (abortOnStudioExit && studioExitInfo) {
      throw new Error(`Studio process exited early (code=${studioExitInfo.code}, signal=${studioExitInfo.signal}) before ${url} became ready`);
    }
    const response = await request(url);
    if (response.ok) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function studioMode(root) {
  const forceDev = process.argv.includes('--dev') || brandEnv('DESKTOP_DEV') === '1';
  const staticIndex = path.join(root, 'gui', 'dist', 'index.html');
  if (!forceDev && fs.existsSync(staticIndex)) {
    return 'static';
  }
  return 'dev';
}

function createStudioLaunch(root) {
  const guiPort = parsePort(brandEnv('STUDIO_GUI_PORT'), DEFAULT_GUI_PORT);
  const apiPort = parsePort(brandEnv('STUDIO_API_PORT') || process.env.PORT, DEFAULT_API_PORT);
  const mode = studioMode(root);
  const guiToken = brandEnv('GUI_TOKEN') || '';
  const staticDir = path.join(root, 'gui', 'dist');

  if (mode === 'static') {
    const baseUrl = `http://localhost:${apiPort}`;
    return {
      mode,
      script: path.join(root, 'gui', 'start.js'),
      url: baseUrl,
      loadUrl: guiToken ? `${baseUrl}/?token=${encodeURIComponent(guiToken)}` : baseUrl,
      healthUrl: `${baseUrl}/api/health`,
      env: {
        PORT: String(apiPort),
        SINTER_STUDIO_API_PORT: String(apiPort),
        LIMINAL_STUDIO_API_PORT: String(apiPort),
        SINTER_STUDIO_STATIC_DIR: staticDir,
        LIMINAL_STUDIO_STATIC_DIR: staticDir,
      },
    };
  }

  const baseUrl = `http://localhost:${guiPort}`;
  return {
    mode,
    script: path.join(root, 'scripts', 'utils', 'start-studio.js'),
    url: baseUrl,
    loadUrl: guiToken ? `${baseUrl}/?token=${encodeURIComponent(guiToken)}` : baseUrl,
    healthUrl: `http://localhost:${apiPort}/api/health`,
    env: {
      PORT: String(apiPort),
      SINTER_STUDIO_API_PORT: String(apiPort),
      LIMINAL_STUDIO_API_PORT: String(apiPort),
      SINTER_STUDIO_GUI_PORT: String(guiPort),
      LIMINAL_STUDIO_GUI_PORT: String(guiPort),
    },
  };
}

function startStudio(root, launch) {
  if (studioProcess) return;
  studioExitInfo = null;

  // Electron ships Node. ELECTRON_RUN_AS_NODE lets the child execute the
  // existing Studio scripts without requiring a separate system Node install.
  studioProcess = spawn(process.execPath, [launch.script], {
    cwd: root,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...launch.env,
      ELECTRON_RUN_AS_NODE: '1',
    },
  });

  studioProcess.stdout?.on('data', (data) => process.stdout.write(`[studio] ${data}`));
  studioProcess.stderr?.on('data', (data) => process.stderr.write(`[studio] ${data}`));
  studioProcess.on('error', (err) => {
    studioExitInfo = { code: -1, signal: null, error: String(err?.message || err) };
    console.error('Sinter Studio failed to start:', err);
  });
  studioProcess.on('exit', (code, signal) => {
    studioProcess = null;
    studioExitInfo = { code, signal };
    if (mainWindow && !mainWindow.isDestroyed() && code !== 0 && code !== null) {
      mainWindow.webContents.send('sinter-desktop:studio-exit', { code, signal });
    }
  });
}

function stopStudio() {
  stopChild(studioProcess);
}

function installPermissionPolicy(allowedOrigin) {
  const originOf = (requestingUrl) => {
    try {
      return requestingUrl ? new URL(requestingUrl).origin : '';
    } catch {
      return '';
    }
  };
  const isAllowedMedia = (requestingUrl, permission, details) => {
    const localStudio = originOf(requestingUrl) === allowedOrigin;
    const microphoneOnly = permission === 'media'
      && Array.isArray(details.mediaTypes)
      && details.mediaTypes.includes('audio')
      && !details.mediaTypes.includes('video');
    return Boolean(localStudio && microphoneOnly);
  };
  const isAllowedStudioPermission = (requestingUrl, permission, details) => {
    if (originOf(requestingUrl) !== allowedOrigin) return false;
    if (permission === 'clipboard-sanitized-write' || permission === 'fullscreen') return true;
    return isAllowedMedia(requestingUrl, permission, details);
  };

  session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
    const normalizedDetails = { mediaTypes: details?.mediaType ? [details.mediaType] : details?.mediaTypes };
    return isAllowedStudioPermission(requestingOrigin, permission, normalizedDetails);
  });

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    callback(isAllowedStudioPermission(details?.requestingUrl || '', permission, details || {}));
  });
}

function openExternalSafely(url) {
  try {
    const target = new URL(url);
    if (['http:', 'https:', 'mailto:'].includes(target.protocol)) {
      void shell.openExternal(url);
    }
  } catch {
    // Ignore malformed external navigation attempts from the renderer.
  }
}

function constrainNavigation(win, allowedOrigin) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    let targetOrigin = '';
    try {
      targetOrigin = new URL(url).origin;
    } catch {
      event.preventDefault();
      return;
    }
    if (targetOrigin !== allowedOrigin) {
      event.preventDefault();
      openExternalSafely(url);
    }
  });
}

const HAUTE_ATELIER_BACKGROUNDS = {
  'dichroic-veil': { light: '#dce5e4', dark: '#12111a', defaultPolarity: 'light' },
  'oribe-cascade': { light: '#d2e6dc', dark: '#0a2019', defaultPolarity: 'light' },
  'garnet-nocturne': { light: '#ede4e5', dark: '#110d10', defaultPolarity: 'dark' },
};

function normalizeDesktopTheme(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  if (key === '01' || key === '1' || key === 'veil' || key === 'dichroic-veil') return 'dichroic-veil';
  if (key === '02' || key === '2' || key === 'oribe' || key === 'oribe-cascade') return 'oribe-cascade';
  if (key === '03' || key === '3' || key === 'garnet' || key === 'garnet-nocturne') return 'garnet-nocturne';
  return null;
}

function resolveDesktopBackgroundColor() {
  let persisted = null;
  try {
    const cfgPath = process.env.SINTER_CONFIG_PATH
      || process.env.LIMINAL_CONFIG_PATH
      || path.join(os.homedir(), '.sinter', 'config.json');
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.theme && typeof parsed.theme === 'object') {
      persisted = parsed.theme;
    }
  } catch {
    // Missing or unreadable config falls back to Haute Atelier authored default.
  }
  const sys = normalizeDesktopTheme(process.env.SINTER_THEME)
    || normalizeDesktopTheme(persisted && persisted.system)
    || 'dichroic-veil';
  const rawMode = (process.env.SINTER_THEME_MODE || (persisted && persisted.polarity) || '').toString().trim().toLowerCase();
  const palette = HAUTE_ATELIER_BACKGROUNDS[sys];
  const mode = (rawMode === 'light' || rawMode === 'dark') ? rawMode : palette.defaultPolarity;
  return palette[mode];
}

async function createWindow() {
  const root = repoRoot();
  const launch = createStudioLaunch(root);
  currentStudioOrigin = new URL(launch.url).origin;
  installPermissionPolicy(currentStudioOrigin);

  mainWindow = new BrowserWindow({
    title: 'Sinter Studio',
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 700,
    backgroundColor: resolveDesktopBackgroundColor(),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  constrainNavigation(mainWindow, currentStudioOrigin);
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });

  const existingHealth = await request(launch.healthUrl);
  const existingStudio = await request(launch.url);
  let startedHere = false;
  if (!existingHealth.ok || !existingStudio.ok) {
    startStudio(root, launch);
    startedHere = true;
  }

  await waitFor(launch.healthUrl, { abortOnStudioExit: startedHere });
  await waitFor(launch.url, { abortOnStudioExit: startedHere });
  if (mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.loadURL(launch.loadUrl);
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => createWindow()).catch((err) => {
    console.error(err);
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });

  app.on('before-quit', stopStudio);
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
