import { app, BrowserWindow, dialog } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../src/server.js';
import * as rewind from '../src/engine.js';

app.setName('rewind');

// Safe Linux / Wayland / Hyprland compatibility flags
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-dev-shm-usage');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let server;
let mainWindow;

function pickSafeDefaultProject() {
  // Never scan the entire $HOME directory — use a dedicated welcome project folder instead!
  const candidate = process.argv.slice(1).find(
    (arg) =>
      arg &&
      !arg.startsWith('-') &&
      !arg.endsWith('main.js') &&
      fs.existsSync(arg) &&
      fs.statSync(arg).isDirectory()
  );

  const home = path.resolve(os.homedir());
  if (candidate && path.resolve(candidate) !== home) {
    return path.resolve(candidate);
  }

  const cwd = path.resolve(process.cwd());
  if (cwd !== home && cwd !== '/') {
    return cwd;
  }

  // Create a tiny friendly starter workspace so first launch is instant (<10ms)
  const starter = path.join(home, '.rewind-app', 'welcome-project');
  if (!fs.existsSync(starter)) {
    fs.mkdirSync(starter, { recursive: true });
    fs.writeFileSync(
      path.join(starter, 'README.md'),
      '# Welcome to rewind!\n\nClick "+ Add Project" in the top bar to connect any of your coding projects.\n',
      'utf8'
    );
    rewind.init(starter);
    rewind.save(starter, 'Welcome snapshot', { agent: 'claude-code' });
  }
  return starter;
}

function createWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 920,
    minHeight: 620,
    backgroundColor: '#141413',
    title: 'rewind',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  mainWindow.removeMenu();
  mainWindow.loadURL(url);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.webContents.on('did-fail-load', (_e, code, desc) => {
    console.error(`[rewind] Failed to load UI (${code}): ${desc}`);
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function start() {
  try {
    const defaultProject = pickSafeDefaultProject();
    console.log(`[rewind] Starting local engine with project: ${defaultProject}`);
    server = createAppServer({ defaultProject });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const url = `http://127.0.0.1:${addr.port}`;
      console.log(`[rewind] UI ready at ${url}`);
      createWindow(url);
    });
  } catch (err) {
    console.error('[rewind] Startup error:', err);
    dialog.showErrorBox('rewind startup error', String(err?.message || err));
    app.quit();
  }
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(start);

app.on('window-all-closed', () => {
  if (server) server.close();
  app.quit();
});
