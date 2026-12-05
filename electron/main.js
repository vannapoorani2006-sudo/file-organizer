const {
  app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu, Tray, nativeImage,
} = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const {
  createOrganizer, classify, matchNameRule, cleanRules, DEFAULT_RULES,
} = require("./organizer");

const isDev = process.argv.includes("--dev");
const startHidden = process.argv.includes("--hidden"); // set when Windows launches us at login
const DEFAULT_FOLDER = path.join(os.homedir(), "Downloads");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let win = null;
let tray = null;
let organizer = null;
let watcher = null;
let busy = false;
let quitting = false;
let trayHintShown = false;
let settings = { folder: DEFAULT_FOLDER, ai: true, keyEnc: "", autoWatch: false, rules: null };

// ---------- settings (saved in AppData) ----------
const settingsPath = () => path.join(app.getPath("userData"), "settings.json");

function loadSettings() {
  try {
    settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsPath(), "utf-8")) };
  } catch {
    /* first run - use defaults */
  }
}

function saveSettings() {
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2));
}

/** API key is stored encrypted with Windows DPAPI (safeStorage). Env var works as fallback. */
function getApiKey() {
  if (settings.keyEnc && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(settings.keyEnc, "base64"));
    } catch {
      /* ignore and fall back */
    }
  }
  return process.env.GROQ_API_KEY || "";
}

/** Name rules: user's own list if they edited it, otherwise the built-in defaults */
function getRules() {
  if (Array.isArray(settings.rules)) return settings.rules;
  return DEFAULT_RULES.map((r) => ({ folder: r.folder, keywords: [...r.keywords] }));
}

// ---------- launch with Windows ----------
// Unpackaged app (npm start): Windows must run  electron.exe <app folder> --hidden
// Packaged app (.exe installer): just  app.exe --hidden
const loginArgs = () => (app.isPackaged ? ["--hidden"] : [app.getAppPath(), "--hidden"]);

function startupEnabled() {
  try {
    return app.getLoginItemSettings({ path: process.execPath, args: loginArgs() }).openAtLogin;
  } catch {
    return false;
  }
}

function applyStartup(enabled) {
  if (isDev) return; // dev mode has no built files to launch
  app.setLoginItemSettings({ openAtLogin: !!enabled, path: process.execPath, args: loginArgs() });
}

// ---------- helpers ----------
function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function log(text) {
  send("log", { time: new Date().toLocaleTimeString(), text });
}

function publicState() {
  return {
    folder: settings.folder,
    ai: settings.ai,
    hasKey: !!getApiKey(),
    aiActive: organizer ? organizer.aiEnabled : false,
    watching: !!watcher,
    busy,
    autoWatch: !!settings.autoWatch,
    startup: startupEnabled(),
    canStartup: !isDev,
  };
}

function pushState() {
  send("state", publicState());
  updateTray();
}

function buildOrganizer() {
  organizer = createOrganizer(settings.folder, {
    onLog: log,
    ai: settings.ai,
    apiKey: getApiKey(),
    rules: getRules(),
  });
}

async function startWatch() {
  if (busy || watcher) return;
  busy = true;
  pushState();
  try {
    watcher = await organizer.watch();
  } catch (err) {
    log(`Error: ${err.message}`);
  } finally {
    busy = false;
    pushState();
  }
}

async function stopWatch() {
  if (watcher) {
    await watcher.close();
    watcher = null;
    log("Stopped watching.");
  }
}

/** Change AI / key settings; if we were watching, keep watching with the new settings */
async function reconfigure(change) {
  const wasWatching = !!watcher;
  await stopWatch();
  change();
  saveSettings();
  buildOrganizer();
  pushState();
  if (wasWatching) await startWatch();
}

/** Never allow organizing a drive root, the whole home folder, or Windows itself */
function isUnsafeFolder(p) {
  const resolved = path.resolve(p);
  const winDir = (process.env.WINDIR || "").toLowerCase();
  return (
    path.parse(resolved).root === resolved ||
    resolved === os.homedir() ||
    (winDir && resolved.toLowerCase().startsWith(winDir))
  );
}

// ---------- window + tray ----------
function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

async function quitApp() {
  quitting = true;
  await stopWatch();
  app.quit();
}

function updateTray() {
  if (!tray) return;
  tray.setToolTip(`File Organizer - ${watcher ? "Watching" : "Idle"}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open File Organizer", click: showWindow },
      { type: "separator" },
      { label: watcher ? `Watching ${settings.folder}` : "Not watching", enabled: false },
      watcher
        ? { label: "Stop auto-watch", enabled: !busy, click: async () => { await stopWatch(); pushState(); } }
        : { label: "Start auto-watch", enabled: !busy, click: () => startWatch() },
      { type: "separator" },
      {
        label: "Start with Windows",
        type: "checkbox",
        checked: startupEnabled(),
        enabled: !isDev,
        click: (item) => {
          applyStartup(item.checked);
          pushState();
        },
      },
      { type: "separator" },
      { label: "Quit", click: quitApp },
    ])
  );
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "..", "assets", "tray.png"));
  if (icon.isEmpty()) return; // no icon found - app still works without a tray
  tray = new Tray(icon);
  tray.on("click", showWindow);
  updateTray();
}

function createWindow() {
  win = new BrowserWindow({
    width: 980,
    height: 780,
    minWidth: 760,
    minHeight: 600,
    show: !startHidden,
    backgroundColor: "#0f1115",
    title: "File Organizer",
    icon: path.join(__dirname, "..", "assets", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (isDev) win.loadURL("http://127.0.0.1:5173");
  else win.loadFile(path.join(__dirname, "..", "dist", "index.html"));

  // Closing the window hides it to the tray; "Quit" in the tray really exits
  win.on("close", (event) => {
    if (quitting || !tray) return;
    event.preventDefault();
    win.hide();
    if (!trayHintShown && process.platform === "win32") {
      trayHintShown = true;
      tray.displayBalloon({
        title: "File Organizer is still running",
        content: "It keeps working from the system tray. Right-click the icon to quit.",
      });
    }
  });
  win.on("closed", () => {
    win = null;
  });
}

// ---------- IPC ----------
function registerIpc() {
  ipcMain.handle("state:get", () => publicState());

  ipcMain.handle("folder:choose", async () => {
    const result = await dialog.showOpenDialog(win, {
      title: "Choose a folder to organize",
      defaultPath: settings.folder,
      properties: ["openDirectory"],
    });
    if (result.canceled || !result.filePaths[0]) return;
    const chosen = result.filePaths[0];
    if (isUnsafeFolder(chosen)) {
      dialog.showErrorBox(
        "Folder not allowed",
        "For safety, you can't organize a drive root, your whole user folder or Windows folder.\nChoose a folder like Downloads or Desktop."
      );
      return;
    }
    // New folder: stop watching on purpose, so nothing moves in a folder you haven't previewed
    await stopWatch();
    settings.folder = chosen;
    saveSettings();
    buildOrganizer();
    log(`Folder set to ${chosen}. Auto-watch is off - preview first, then start it again.`);
    pushState();
  });

  ipcMain.handle("folder:open", () => shell.openPath(settings.folder));

  ipcMain.handle("ai:set", (_e, value) => reconfigure(() => { settings.ai = !!value; }));

  ipcMain.handle("key:save", async (_e, key) => {
    const clean = String(key || "").trim();
    if (!clean) return { error: "Key is empty" };
    if (!safeStorage.isEncryptionAvailable()) {
      return { error: "Secure storage is not available. Use the GROQ_API_KEY environment variable instead." };
    }
    await reconfigure(() => { settings.keyEnc = safeStorage.encryptString(clean).toString("base64"); });
    log("API key saved (encrypted).");
    return { ok: true };
  });

  ipcMain.handle("key:clear", async () => {
    await reconfigure(() => { settings.keyEnc = ""; });
    log("Saved API key removed.");
  });

  ipcMain.handle("bg:set", (_e, opts = {}) => {
    if (typeof opts.autoWatch === "boolean") {
      settings.autoWatch = opts.autoWatch;
      saveSettings();
    }
    if (typeof opts.startup === "boolean") applyStartup(opts.startup);
    pushState();
  });

  ipcMain.handle("run", async (_e, mode, dry) => {
    if (busy) return { error: "Another task is running" };
    busy = true;
    pushState();
    try {
      if (mode === "once") await organizer.organizeOnce(!!dry);
      else if (mode === "reorganize") await organizer.reorganize(!!dry);
      else if (mode === "undo") await organizer.undo();
      return { ok: true };
    } catch (err) {
      log(`Error: ${err.message}`);
      return { error: err.message };
    } finally {
      busy = false;
      pushState();
    }
  });

  // ----- name rules editor -----
  ipcMain.handle("rules:get", () => getRules());

  ipcMain.handle("rules:set", (_e, input) => {
    const cleaned = cleanRules(input);
    settings.rules = cleaned;
    saveSettings();
    organizer.setRules(cleaned); // applies immediately, no restart needed
    return { rules: cleaned };
  });

  ipcMain.handle("rules:reset", () => {
    settings.rules = null;
    saveSettings();
    const rules = getRules();
    organizer.setRules(rules);
    return { rules };
  });

  // "Where would this file go?" - used by the test box in the editor
  ipcMain.handle("rules:test", (_e, name) => {
    const fileName = String(name || "").trim();
    if (!fileName) return null;
    const rules = getRules();
    const { folder, needsAI } = classify(fileName, path.extname(fileName).toLowerCase(), rules);
    return { folder, needsAI, byRule: !!matchNameRule(fileName, rules) };
  });

  ipcMain.handle("watch:start", () => startWatch());

  ipcMain.handle("watch:stop", async () => {
    await stopWatch();
    pushState();
  });
}

// ---------- app lifecycle ----------
// Only one copy may run - two watchers would fight over the same files
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  app.on("before-quit", () => { quitting = true; });

  app.whenReady().then(async () => {
    if (process.platform === "win32") app.setAppUserModelId("com.annapoorani.fileorganizer");
    loadSettings();
    buildOrganizer();
    registerIpc();
    if (!isDev) Menu.setApplicationMenu(null);
    createWindow();
    createTray();

    if (settings.autoWatch) {
      // At Windows login the network may not be ready yet - give it a moment so AI calls work
      if (startHidden) await sleep(20000);
      await startWatch();
    }
  });

  // With a tray the app keeps running when all windows are hidden/closed
  app.on("window-all-closed", () => {
    if (!tray) quitApp();
  });
}
