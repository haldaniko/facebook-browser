const { app, BrowserWindow, WebContentsView, ipcMain, session, dialog } = require('electron');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const APP_NAME = "DenisProTarget's Browser";
// Keep existing profiles in their original data directory after renaming.
const userData = app.commandLine.getSwitchValue('user-data-dir') || path.join(app.getPath('appData'), 'facebook-browser');
fs.mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);
app.setName(APP_NAME);

const FACEBOOK = 'https://www.facebook.com/';
const TOOLBAR_HEIGHT = 112;
const colors = ['#3567e9', '#8b5cf6', '#0d9488', '#e87929', '#db4f86', '#4083ad'];
const views = new Map();
let window;
let state;
let stateFile;

function loadState() {
  stateFile = path.join(app.getPath('userData'), 'accounts.json');
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (Array.isArray(saved.accounts)) return saved;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { accounts: [], open: [], active: null };
}

function saveState() {
  const temp = stateFile + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(temp, stateFile);
}

function partition(id) {
  return 'persist:facebook-' + id;
}

function accountById(id) {
  const account = state.accounts.find(item => item.id === id);
  if (!account) throw new Error('Аккаунт не найден');
  return account;
}

function snapshot() {
  const contents = views.get(state.active)?.webContents;
  return {
    ...state,
    browser: contents && !contents.isDestroyed() ? {
      url: contents.getURL() || FACEBOOK,
      loading: contents.isLoading(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward()
    } : null
  };
}

function notify() {
  if (window && !window.isDestroyed()) window.webContents.send('state:update', snapshot());
}

function layout() {
  if (!window || window.isDestroyed()) return;
  const [width, height] = window.getContentSize();
  for (const [id, view] of views) {
    view.setVisible(id === state.active);
    if (id === state.active) {
      view.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width, height: Math.max(0, height - TOOLBAR_HEIGHT) });
    }
  }
}

function isWebUrl(value) {
  try { return ['http:', 'https:'].includes(new URL(value).protocol); }
  catch { return false; }
}

function makeView(id) {
  if (views.has(id)) return views.get(id);
  const profileSession = session.fromPartition(partition(id));
  const view = new WebContentsView({
    webPreferences: {
      session: profileSession,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  const contents = view.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url) || url === 'about:blank') {
      return { action: 'allow', overrideBrowserWindowOptions: {
        webPreferences: { session: profileSession, nodeIntegration: false, contextIsolation: true, sandbox: true }
      }};
    }
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (!isWebUrl(url) && url !== 'about:blank') event.preventDefault();
  });
  contents.on('will-redirect', (event, url) => {
    if (!isWebUrl(url)) event.preventDefault();
  });
  for (const event of ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading', 'did-fail-load']) {
    contents.on(event, notify);
  }
  views.set(id, view);
  view.setVisible(false);
  window.contentView.addChildView(view);
  contents.loadURL(FACEBOOK).catch(() => notify());
  return view;
}

function select(id) {
  if (id) {
    accountById(id);
    makeView(id);
    if (!state.open.includes(id)) state.open.push(id);
    const account = accountById(id);
    account.lastOpened = Date.now();
  }
  state.active = id;
  saveState();
  layout();
  notify();
  if (id) views.get(id).webContents.focus();
  else window.webContents.focus();
}

function closeTab(id) {
  const index = state.open.indexOf(id);
  if (index === -1) return;
  state.open.splice(index, 1);
  const view = views.get(id);
  if (view) {
    views.delete(id);
    window.contentView.removeChildView(view);
    view.webContents.close();
  }
  if (state.active === id) select(state.open[Math.min(index, state.open.length - 1)] || null);
  else { saveState(); notify(); }
}

function cleanName(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Введите название аккаунта');
  return value.trim().slice(0, 80);
}

function handle(channel, action) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('Access denied');
    }
    return action(...args);
  });
}

function registerHandlers() {
  handle('state:get', snapshot);
  handle('account:add', (name) => {
    const account = { id: randomUUID(), name: cleanName(name), color: colors[state.accounts.length % colors.length], createdAt: Date.now() };
    state.accounts.push(account);
    select(account.id);
    return account.id;
  });
  handle('account:rename', (id, name) => {
    accountById(id).name = cleanName(name);
    saveState();
    notify();
  });
  handle('account:delete', async id => {
    const account = accountById(id);
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning', title: 'Удалить аккаунт?',
      message: 'Удалить «' + account.name + '»?',
      detail: 'Локальная сессия и данные входа этого аккаунта будут очищены.',
      buttons: ['Отмена', 'Удалить'], defaultId: 0, cancelId: 0
    });
    if (response !== 1) return;
    closeTab(id);
    const profileSession = session.fromPartition(partition(id));
    await profileSession.clearStorageData();
    await profileSession.clearCache();
    state.accounts = state.accounts.filter(item => item.id !== id);
    saveState();
    notify();
  });
  handle('tab:select', select);
  handle('tab:close', closeTab);
  handle('browser:action', (action, url) => {
    const contents = views.get(state.active)?.webContents;
    if (!contents) return;
    if (action === 'back' && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
    if (action === 'forward' && contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
    if (action === 'reload') contents.reload();
    if (action === 'stop') contents.stop();
    if (action === 'facebook') contents.loadURL(FACEBOOK).catch(notify);
    if (action === 'navigate' && typeof url === 'string') {
      const target = /^[a-z][a-z\d+.-]*:/i.test(url) ? url : 'https://' + url;
      if (isWebUrl(target)) contents.loadURL(target).catch(notify);
      else throw new Error('Введите корректный HTTP(S) адрес');
    }
  });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1280, height: 820, minWidth: 760, minHeight: 520,
    title: APP_NAME, backgroundColor: '#f5f7fb',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  window.setMenuBarVisibility(false);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.loadFile(path.join(__dirname, 'index.html'));
  window.on('resize', layout);
  window.on('closed', () => {
    for (const view of views.values()) if (!view.webContents.isDestroyed()) view.webContents.close();
    views.clear();
    window = null;
  });
  state.open = Array.isArray(state.open) ? state.open.filter(id => state.accounts.some(account => account.id === id)) : [];
  if (!state.open.includes(state.active)) state.active = null;
  for (const id of state.open) makeView(id);
  layout();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (window) { if (window.isMinimized()) window.restore(); window.focus(); }
  });
  app.whenReady().then(() => {
    state = loadState();
    registerHandlers();
    createWindow();
    app.on('activate', () => { if (!window) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
