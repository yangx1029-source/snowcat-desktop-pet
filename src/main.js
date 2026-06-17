const path = require("node:path");
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, Menu, Tray, ipcMain, screen, nativeImage, shell, powerMonitor } = require("electron");

const DEFAULT_WIDTH = 260;
const DEFAULT_HEIGHT = 280;
const MIN_WIDTH = 140;
const MAX_WIDTH = 520;
const POINTER_INTERVAL_MS = 50;
const FULLSCREEN_CHECK_INTERVAL_MS = 5000;
const ASPECT_RATIO = DEFAULT_HEIGHT / DEFAULT_WIDTH;
const MENU_WIDTH = 386;
const MENU_PREFERRED_HEIGHT = 568;
const MENU_SAFE_MARGIN = 18;
const MENU_CHROME_HEIGHT = 236;
const MENU_CLOSE_DELAY_MS = 150;
const EDGE_SNAP_PX = 18;

let mainWindow;
let menuWindow;
let tray;
let dragState = null;
let resizeState = null;
let pointerTimer = null;
let saveTimer = null;
let settings = null;
let runtimeState = "idle";
let fullScreenCheckInFlight = false;
let lastFullScreenCheckAt = 0;
let systemStatus = {
  idleSeconds: 0,
  fullScreenActive: false
};

const FULLSCREEN_SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class NativeSnowcat {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
}
"@
$hwnd = [NativeSnowcat]::GetForegroundWindow()
if ($hwnd -eq [IntPtr]::Zero) { "false"; exit }
$rect = New-Object NativeSnowcat+RECT
[void][NativeSnowcat]::GetWindowRect($hwnd, [ref]$rect)
$bounds = [System.Windows.Forms.Screen]::FromHandle($hwnd).Bounds
$width = $rect.Right - $rect.Left
$height = $rect.Bottom - $rect.Top
$full = [Math]::Abs($rect.Left - $bounds.Left) -le 2 -and
  [Math]::Abs($rect.Top - $bounds.Top) -le 2 -and
  [Math]::Abs($width - $bounds.Width) -le 4 -and
  [Math]::Abs($height - $bounds.Height) -le 4
$full.ToString().ToLowerInvariant()
`;

function defaultSettings() {
  return {
    x: null,
    y: null,
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
    alwaysOnTop: true,
    followStrength: "standard",
    autoLaunch: app.isPackaged,
    autoLaunchUserSet: false,
    lastState: "idle",
    randomEnabled: true,
    followEnabled: true,
    screenAwareEnabled: false,
    quietMode: false,
    opacity: 1,
    petName: "SnowCat",
    doubleClickHide: true,
    edgeSnap: true,
    roamEnabled: true,
    speechEnabled: true,
    feedCountToday: 0,
    lastFeedDate: "",
    lastFedAt: 0,
    feedCooldownMs: 7000,
    roamIntervalRange: [12000, 35000],
    speechCooldownMs: 60000
  };
}

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

function sanitizeSettings(value) {
  const clean = { ...defaultSettings(), ...(value && typeof value === "object" ? value : {}) };
  const today = new Date().toISOString().slice(0, 10);
  delete clean.clickThrough;
  if (app.isPackaged && !clean.autoLaunchUserSet) clean.autoLaunch = true;
  clean.width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Number(clean.width) || DEFAULT_WIDTH));
  clean.height = Math.round(clean.width * ASPECT_RATIO);
  clean.alwaysOnTop = Boolean(clean.alwaysOnTop);
  clean.autoLaunch = Boolean(clean.autoLaunch);
  clean.autoLaunchUserSet = Boolean(clean.autoLaunchUserSet);
  clean.randomEnabled = clean.randomEnabled !== false;
  clean.followEnabled = clean.followEnabled !== false;
  clean.screenAwareEnabled = clean.screenAwareEnabled === true;
  clean.quietMode = Boolean(clean.quietMode);
  clean.doubleClickHide = clean.doubleClickHide !== false;
  clean.edgeSnap = clean.edgeSnap !== false;
  clean.roamEnabled = clean.roamEnabled !== false;
  clean.speechEnabled = clean.speechEnabled !== false;
  clean.feedCooldownMs = Math.max(5000, Math.min(10000, Number(clean.feedCooldownMs) || 7000));
  clean.speechCooldownMs = Math.max(30000, Math.min(90000, Number(clean.speechCooldownMs) || 60000));
  clean.roamIntervalRange = Array.isArray(clean.roamIntervalRange) && clean.roamIntervalRange.length === 2
    ? [
        Math.max(12000, Math.min(35000, Number(clean.roamIntervalRange[0]) || 12000)),
        Math.max(12000, Math.min(35000, Number(clean.roamIntervalRange[1]) || 35000))
      ]
    : [12000, 35000];
  if (clean.roamIntervalRange[0] > clean.roamIntervalRange[1]) clean.roamIntervalRange = [12000, 35000];
  clean.lastFeedDate = typeof clean.lastFeedDate === "string" ? clean.lastFeedDate : "";
  clean.feedCountToday = clean.lastFeedDate === today ? Math.max(0, Math.floor(Number(clean.feedCountToday) || 0)) : 0;
  clean.lastFeedDate = clean.lastFeedDate === today ? clean.lastFeedDate : today;
  clean.lastFedAt = Math.max(0, Number(clean.lastFedAt) || 0);
  clean.opacity = Math.max(0.6, Math.min(1, Number(clean.opacity) || 1));
  clean.petName = String(clean.petName || "SnowCat").trim().slice(0, 24) || "SnowCat";
  if (!["off", "light", "standard", "active"].includes(clean.followStrength)) clean.followStrength = "standard";
  if (typeof clean.lastState !== "string" || clean.lastState.startsWith("ai_")) clean.lastState = "idle";
  return clean;
}

function loadSettings() {
  try {
    if (!fs.existsSync(settingsPath())) return sanitizeSettings({});
    return sanitizeSettings(JSON.parse(fs.readFileSync(settingsPath(), "utf8")));
  } catch {
    return sanitizeSettings({});
  }
}

function saveSettingsNow() {
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(settingsPath(), `${JSON.stringify(sanitizeSettings(settings), null, 2)}\n`, "utf8");
}

function scheduleSaveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveSettingsNow, 500);
}

function applyAutoLaunch() {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({
    openAtLogin: Boolean(settings.autoLaunch),
    path: process.execPath
  });
}

function applyWindowSettings() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setAlwaysOnTop(settings.alwaysOnTop, "floating");
  if (typeof mainWindow.setOpacity === "function") mainWindow.setOpacity(settings.opacity);
}

function appIconPath() {
  return path.join(app.getAppPath(), "build", "icon.ico");
}

function createTrayImage() {
  if (fs.existsSync(appIconPath())) return nativeImage.createFromPath(appIconPath()).resize({ width: 32, height: 32 });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
    <rect width="64" height="64" rx="16" fill="#fff7ee"/>
    <path d="M17 24 23 12l8 9 9-9 7 12c7 5 9 18 1 26-7 8-24 8-31 0-8-8-6-21 0-26Z" fill="#fff" stroke="#684331" stroke-width="4" stroke-linejoin="round"/>
    <path d="M18 25c8-7 21-7 29 0" fill="none" stroke="#b69b7d" stroke-width="9" stroke-linecap="round"/>
    <path d="M25 34v7M39 34v7" stroke="#2c74b8" stroke-width="4" stroke-linecap="round"/>
  </svg>`;
  return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
}

function clampWindowBounds(bounds) {
  const width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(bounds.width || settings.width)));
  const height = Math.round(width * ASPECT_RATIO);
  const point = { x: Math.round(bounds.x || 0), y: Math.round(bounds.y || 0) };
  const display = screen.getDisplayNearestPoint(point);
  const area = display.workArea;
  return {
    width,
    height,
    x: Math.max(area.x, Math.min(area.x + area.width - width, point.x)),
    y: Math.max(area.y, Math.min(area.y + area.height - height, point.y))
  };
}

function snapWindowBounds(bounds) {
  if (!settings.edgeSnap) return clampWindowBounds(bounds);
  const next = clampWindowBounds(bounds);
  const area = screen.getDisplayNearestPoint({ x: next.x, y: next.y }).workArea;
  if (Math.abs(next.x - area.x) <= EDGE_SNAP_PX) next.x = area.x;
  if (Math.abs(next.y - area.y) <= EDGE_SNAP_PX) next.y = area.y;
  if (Math.abs(next.x + next.width - (area.x + area.width)) <= EDGE_SNAP_PX) next.x = area.x + area.width - next.width;
  if (Math.abs(next.y + next.height - (area.y + area.height)) <= EDGE_SNAP_PX) next.y = area.y + area.height - next.height;
  return next;
}

function defaultWindowBounds() {
  const area = screen.getPrimaryDisplay().workArea;
  return {
    width: settings.width,
    height: settings.height,
    x: area.x + area.width - settings.width - 64,
    y: area.y + area.height - settings.height - 64
  };
}

function updateStoredBounds(bounds = mainWindow?.getBounds()) {
  if (!bounds) return;
  settings.x = bounds.x;
  settings.y = bounds.y;
  settings.width = bounds.width;
  settings.height = bounds.height;
  scheduleSaveSettings();
}

function showExistingWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.show();
  mainWindow.focus();
  mainWindow.moveTop();
  rebuildTrayMenu();
}

function sendStateCommand(command) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("pet:state-command", command);
}

function readJsonAsset(fileName, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(app.getAppPath(), "assets", fileName), "utf8"));
  } catch {
    return fallback;
  }
}

function loadCatalogForRenderer() {
  const appRoot = app.getAppPath();
  const catalog = readJsonAsset("catalog.json", { assets: [], states: {}, featured: {}, totalGifs: 0 });
  const animations = readJsonAsset("animations.json", { states: [] });
  return {
    catalog: {
      ...catalog,
      assets: (catalog.assets || []).map((asset) => ({
        ...asset,
        url: pathToFileURL(path.join(appRoot, asset.path)).toString()
      }))
    },
    animations
  };
}

function idsForMainPool(catalog) {
  return (catalog.assets || []).map((asset) => asset.id);
}

function runtimeStatusLabel() {
  if (settings.quietMode || systemStatus.fullScreenActive) return "\u5b89\u9759\u4e2d";
  if (runtimeState === "sleep" || Number(systemStatus.idleSeconds) >= 600) return "\u4f11\u606f\u4e2d";
  if (runtimeState === "walk" || runtimeState === "relax") return "\u6563\u6b65\u4e2d";
  if (runtimeState === "work" || runtimeState === "review") return "\u5de5\u4f5c\u4e2d";
  return "\u966a\u4f34\u4e2d";
}

function resetPosition() {
  if (!mainWindow) return;
  const next = clampWindowBounds(defaultWindowBounds());
  mainWindow.setBounds(next, false);
  updateStoredBounds(next);
}

function resetSize() {
  if (!mainWindow) return;
  const current = mainWindow.getBounds();
  const next = clampWindowBounds({ x: current.x, y: current.y, width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
  mainWindow.setBounds(next, false);
  updateStoredBounds(next);
}

function setSettingsPatch(patch) {
  settings = sanitizeSettings({ ...settings, ...patch });
  if ("autoLaunch" in patch) applyAutoLaunch();
  applyWindowSettings();
  scheduleSaveSettings();
  rebuildTrayMenu();
  sendMenuData();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("settings:changed", settings);
}

function buildMenuPayload() {
  const { catalog } = loadCatalogForRenderer();
  const bounds = menuWindow && !menuWindow.isDestroyed() ? menuWindow.getBounds() : { height: MENU_PREFERRED_HEIGHT };
  return {
    settings,
    statusLabel: runtimeStatusLabel(),
    mainPoolCount: idsForMainPool(catalog).length,
    companionMinutes: Math.max(0, Math.floor(process.uptime() / 60)),
    windowSizePercent: Math.round((settings.width / DEFAULT_WIDTH) * 100),
    maxBodyHeight: Math.max(224, bounds.height - MENU_CHROME_HEIGHT),
    followOptions: [
      { label: "\u5173\u95ed", value: "off" },
      { label: "\u8f7b\u5fae", value: "light" },
      { label: "\u6807\u51c6", value: "standard" },
      { label: "\u6d3b\u8dc3", value: "active" }
    ]
  };
}

function sendMenuData() {
  if (!menuWindow || menuWindow.isDestroyed()) return;
  menuWindow.webContents.send("menu:data", buildMenuPayload());
}

function menuBoundsForCursor(cursor) {
  const display = screen.getDisplayNearestPoint(cursor);
  const area = display.workArea;
  const height = Math.min(MENU_PREFERRED_HEIGHT, Math.floor(area.height * 0.7));
  const inset = MENU_SAFE_MARGIN / 2;
  return {
    width: MENU_WIDTH,
    height,
    x: Math.max(area.x + inset, Math.min(area.x + area.width - MENU_WIDTH - inset, cursor.x + 12)),
    y: Math.max(area.y + inset, Math.min(area.y + area.height - height - inset, cursor.y + 12))
  };
}

function closeLiquidMenu() {
  if (!menuWindow || menuWindow.isDestroyed()) return;
  menuWindow.webContents.send("menu:closing");
  setTimeout(() => {
    if (menuWindow && !menuWindow.isDestroyed()) menuWindow.close();
  }, MENU_CLOSE_DELAY_MS);
}

function showLiquidMenu() {
  const bounds = menuBoundsForCursor(screen.getCursorScreenPoint());
  if (menuWindow && !menuWindow.isDestroyed()) {
    menuWindow.setBounds(bounds, false);
    menuWindow.show();
    menuWindow.focus();
    sendMenuData();
    return;
  }

  menuWindow = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: "#00000000",
    icon: appIconPath(),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  menuWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  menuWindow.setAlwaysOnTop(true, "pop-up-menu");
  menuWindow.loadFile(path.join(__dirname, "menu", "index.html"));
  menuWindow.once("ready-to-show", () => {
    if (!menuWindow || menuWindow.isDestroyed()) return;
    menuWindow.show();
    menuWindow.focus();
    sendMenuData();
  });
  menuWindow.on("blur", closeLiquidMenu);
  menuWindow.on("closed", () => {
    menuWindow = null;
  });
}

function rebuildTrayMenu() {
  if (!tray) return;
  const followItems = [
    ["\u5173\u95ed", "off"],
    ["\u8f7b\u5fae", "light"],
    ["\u6807\u51c6", "standard"],
    ["\u6d3b\u8dc3", "active"]
  ].map(([label, value]) => ({
    label,
    type: "radio",
    checked: value === "off" ? !settings.followEnabled : settings.followEnabled && settings.followStrength === value,
    click: () => setSettingsPatch({ followEnabled: value !== "off", followStrength: value })
  }));

  const menu = Menu.buildFromTemplate([
    {
      label: mainWindow?.isVisible() ? "\u9690\u85cf\u5ba0\u7269" : "\u663e\u793a\u5ba0\u7269",
      click: () => {
        if (!mainWindow) return;
        if (mainWindow.isVisible()) mainWindow.hide();
        else showExistingWindow();
        rebuildTrayMenu();
      }
    },
    { type: "separator" },
    { label: "\u5582\u732b\u6761", click: () => sendStateCommand({ type: "feed" }) },
    {
      label: settings.roamEnabled ? "\u81ea\u7531\u6f2b\u6e38\uff1a\u5df2\u5f00\u542f" : "\u81ea\u7531\u6f2b\u6e38\uff1a\u5df2\u5173\u95ed",
      type: "checkbox",
      checked: settings.roamEnabled,
      click: () => setSettingsPatch({ roamEnabled: !settings.roamEnabled })
    },
    {
      label: settings.speechEnabled ? "\u6587\u5b57\u6c14\u6ce1\uff1a\u5df2\u5f00\u542f" : "\u6587\u5b57\u6c14\u6ce1\uff1a\u5df2\u5173\u95ed",
      type: "checkbox",
      checked: settings.speechEnabled,
      click: () => setSettingsPatch({ speechEnabled: !settings.speechEnabled })
    },
    { label: `\u4eca\u65e5\u732b\u6761\uff1a${settings.feedCountToday} \u6b21`, enabled: false },
    { type: "separator" },
    {
      label: settings.quietMode ? "\u5b89\u9759\u6a21\u5f0f\uff1a\u5df2\u5f00\u542f" : "\u5b89\u9759\u6a21\u5f0f\uff1a\u5df2\u5173\u95ed",
      type: "checkbox",
      checked: settings.quietMode,
      click: () => setSettingsPatch({ quietMode: !settings.quietMode })
    },
    {
      label: settings.randomEnabled ? "\u81ea\u52a8\u968f\u673a\u52a8\u753b\uff1a\u5df2\u5f00\u542f" : "\u81ea\u52a8\u968f\u673a\u52a8\u753b\uff1a\u5df2\u5173\u95ed",
      type: "checkbox",
      checked: settings.randomEnabled,
      click: () => setSettingsPatch({ randomEnabled: !settings.randomEnabled })
    },
    {
      label: settings.screenAwareEnabled ? "\u5c4f\u5e55\u72b6\u6001\u611f\u77e5\uff1a\u5df2\u5f00\u542f" : "\u5c4f\u5e55\u72b6\u6001\u611f\u77e5\uff1a\u5df2\u5173\u95ed",
      type: "checkbox",
      checked: settings.screenAwareEnabled,
      click: () => setSettingsPatch({ screenAwareEnabled: !settings.screenAwareEnabled })
    },
    { label: "\u9f20\u6807\u8ddf\u968f", submenu: followItems },
    {
      label: settings.alwaysOnTop ? "\u7f6e\u9876\uff1a\u5df2\u5f00\u542f" : "\u7f6e\u9876\uff1a\u5df2\u5173\u95ed",
      type: "checkbox",
      checked: settings.alwaysOnTop,
      click: () => setSettingsPatch({ alwaysOnTop: !settings.alwaysOnTop })
    },
    {
      label: settings.autoLaunch ? "\u5f00\u673a\u81ea\u542f\uff1a\u5df2\u5f00\u542f" : "\u5f00\u673a\u81ea\u542f\uff1a\u5df2\u5173\u95ed",
      type: "checkbox",
      checked: settings.autoLaunch,
      click: () => setSettingsPatch({ autoLaunch: !settings.autoLaunch, autoLaunchUserSet: true })
    },
    { type: "separator" },
    { label: "\u91cd\u7f6e\u5927\u5c0f", click: resetSize },
    { label: "\u91cd\u7f6e\u4f4d\u7f6e", click: resetPosition },
    { label: "\u6253\u5f00\u8bbe\u7f6e\u6587\u4ef6\u5939", click: () => shell.openPath(app.getPath("userData")) },
    { type: "separator" },
    { label: "\u9000\u51fa", click: () => app.quit() }
  ]);
  tray.setContextMenu(menu);
}

function createWindow() {
  const initial = clampWindowBounds(
    settings.x === null || settings.y === null ? defaultWindowBounds() : { x: settings.x, y: settings.y, width: settings.width, height: settings.height }
  );
  mainWindow = new BrowserWindow({
    ...initial,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: settings.alwaysOnTop,
    backgroundColor: "#00000000",
    icon: appIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  applyWindowSettings();
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  mainWindow.on("show", rebuildTrayMenu);
  mainWindow.on("hide", rebuildTrayMenu);
  updateStoredBounds(initial);
}

function refreshFullScreenStatus() {
  if (!settings.screenAwareEnabled || process.platform !== "win32") return;
  const now = Date.now();
  if (fullScreenCheckInFlight || now - lastFullScreenCheckAt < FULLSCREEN_CHECK_INTERVAL_MS) return;
  fullScreenCheckInFlight = true;
  lastFullScreenCheckAt = now;
  execFile(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", FULLSCREEN_SCRIPT],
    { windowsHide: true, timeout: 2200 },
    (error, stdout) => {
      fullScreenCheckInFlight = false;
      if (error) return;
      systemStatus.fullScreenActive = String(stdout).trim().toLowerCase() === "true";
    }
  );
}

function refreshSystemStatus() {
  if (!settings.screenAwareEnabled) {
    systemStatus.idleSeconds = 0;
    systemStatus.fullScreenActive = false;
    return;
  }
  try {
    systemStatus.idleSeconds = powerMonitor.getSystemIdleTime();
  } catch {
    systemStatus.idleSeconds = 0;
  }
  refreshFullScreenStatus();
}

function startPointerLoop() {
  clearInterval(pointerTimer);
  pointerTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
    const cursor = screen.getCursorScreenPoint();
    refreshSystemStatus();

    if (dragState) {
      const next = clampWindowBounds({
        x: cursor.x - dragState.offsetX,
        y: cursor.y - dragState.offsetY,
        width: settings.width,
        height: settings.height
      });
      mainWindow.setBounds(next, false);
    }

    if (resizeState) {
      const deltaX = cursor.x - resizeState.startCursor.x;
      const deltaYAsWidth = (cursor.y - resizeState.startCursor.y) / ASPECT_RATIO;
      const delta = Math.abs(deltaYAsWidth) > Math.abs(deltaX) ? deltaYAsWidth : deltaX;
      const nextWidth = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, resizeState.startBounds.width + delta));
      const next = clampWindowBounds({
        x: resizeState.startBounds.x,
        y: resizeState.startBounds.y,
        width: nextWidth,
        height: Math.round(nextWidth * ASPECT_RATIO)
      });
      mainWindow.setBounds(next, false);
    }

    const bounds = mainWindow.getBounds();
    const display = screen.getDisplayNearestPoint(cursor);
    mainWindow.webContents.send("system:pointer", {
      cursor,
      bounds,
      workArea: display.workArea,
      settings,
      system: systemStatus,
      menuOpen: Boolean(menuWindow && !menuWindow.isDestroyed() && menuWindow.isVisible()),
      resizing: Boolean(resizeState),
      dragging: Boolean(dragState)
    });
  }, POINTER_INTERVAL_MS);
}

function createTray() {
  tray = new Tray(createTrayImage());
  tray.setToolTip("Snowcat \u684c\u9762\u5ba0\u7269");
  tray.on("click", () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) mainWindow.hide();
    else showExistingWindow();
    rebuildTrayMenu();
  });
  rebuildTrayMenu();
}

function handleMenuAction(action) {
  if (!action || typeof action !== "object") return;
  if (action.type === "random-expression") {
    sendStateCommand({ type: "pool", groupId: "random", categories: [] });
    closeLiquidMenu();
    return;
  }
  if (action.type === "toggle") {
    if (action.key === "quietMode") setSettingsPatch({ quietMode: !settings.quietMode });
    if (action.key === "randomEnabled") setSettingsPatch({ randomEnabled: !settings.randomEnabled });
    if (action.key === "screenAwareEnabled") setSettingsPatch({ screenAwareEnabled: !settings.screenAwareEnabled });
    if (action.key === "alwaysOnTop") setSettingsPatch({ alwaysOnTop: !settings.alwaysOnTop });
    if (action.key === "autoLaunch") setSettingsPatch({ autoLaunch: !settings.autoLaunch, autoLaunchUserSet: true });
    if (action.key === "doubleClickHide") setSettingsPatch({ doubleClickHide: !settings.doubleClickHide });
    if (action.key === "edgeSnap") setSettingsPatch({ edgeSnap: !settings.edgeSnap });
    if (action.key === "roamEnabled") setSettingsPatch({ roamEnabled: !settings.roamEnabled });
    if (action.key === "speechEnabled") setSettingsPatch({ speechEnabled: !settings.speechEnabled });
    return;
  }
  if (action.type === "feed-cat") {
    sendStateCommand({ type: "feed" });
    closeLiquidMenu();
    return;
  }
  if (action.type === "follow") setSettingsPatch({ followEnabled: action.value !== "off", followStrength: action.value });
  if (action.type === "opacity") setSettingsPatch({ opacity: action.value });
  if (action.type === "pet-name") setSettingsPatch({ petName: action.value });
  if (action.type === "reset-size") resetSize();
  if (action.type === "reset-position") resetPosition();
  if (action.type === "settings") shell.openPath(app.getPath("userData"));
  if (action.type === "quit") app.quit();
  if (["reset-size", "reset-position", "settings", "quit"].includes(action.type)) closeLiquidMenu();
}

function registerIpcHandlers() {
  ipcMain.handle("pet:get-catalog", () => loadCatalogForRenderer());
  ipcMain.handle("settings:get", () => settings);

  ipcMain.on("settings:update", (_event, patch) => setSettingsPatch(patch || {}));
  ipcMain.on("menu:action", (_event, action) => handleMenuAction(action));
  ipcMain.on("menu:close", closeLiquidMenu);
  ipcMain.on("pet:runtime-state", (_event, state) => {
    if (typeof state === "string") runtimeState = state;
    sendMenuData();
  });

  ipcMain.on("pet:set-window-position", (_event, position) => {
    if (!mainWindow || mainWindow.isDestroyed() || dragState || resizeState) return;
    const next = clampWindowBounds({ x: position.x, y: position.y, width: settings.width, height: settings.height });
    mainWindow.setBounds(next, false);
  });

  ipcMain.on("pet:start-drag", (_event, offset) => {
    if (resizeState) return;
    dragState = { offsetX: Number(offset.offsetX) || settings.width / 2, offsetY: Number(offset.offsetY) || settings.height / 2 };
    sendStateCommand("drag");
  });

  ipcMain.on("pet:stop-drag", () => {
    if (!dragState || !mainWindow) return;
    dragState = null;
    const next = snapWindowBounds(mainWindow.getBounds());
    mainWindow.setBounds(next, false);
    updateStoredBounds(next);
  });

  ipcMain.on("pet:start-resize", () => {
    if (!mainWindow || dragState) return;
    resizeState = { startCursor: screen.getCursorScreenPoint(), startBounds: mainWindow.getBounds() };
  });

  ipcMain.on("pet:stop-resize", () => {
    if (!resizeState) return;
    resizeState = null;
    updateStoredBounds();
  });

  ipcMain.on("pet:show-menu", showLiquidMenu);
  ipcMain.on("pet:hide-window", () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", showExistingWindow);

  app.whenReady().then(() => {
    settings = loadSettings();
    runtimeState = settings.lastState || "idle";
    saveSettingsNow();
    applyAutoLaunch();
    registerIpcHandlers();
    createWindow();
    createTray();
    startPointerLoop();
  });

  app.on("window-all-closed", () => {
    // Desktop pet stays resident in the tray.
  });

  app.on("before-quit", () => {
    clearInterval(pointerTimer);
    clearTimeout(saveTimer);
    if (menuWindow && !menuWindow.isDestroyed()) menuWindow.destroy();
    saveSettingsNow();
  });
}
