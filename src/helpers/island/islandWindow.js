const path = require("path");
const { BrowserWindow, ipcMain, screen } = require("electron");

const ISLAND_WIDTH = 240;
const STRIP_HEIGHT = 26; // waveform area below the notch
const FLAT_HEIGHT = 30;
let ISLAND_HEIGHT = 40;
const HIDE_DELAY_MS = 340; // lets the blur-out animation finish
const VALID_STATES = new Set(["idle", "recording", "processing"]);

// A notch-style "dynamic island" shown at the top-centre of the screen that has
// the cursor while dictating. macOS only; other platforms keep the bottom pill.
class IslandWindow {
  constructor() {
    this.win = null;
    this.state = "idle";
    this.hideTimer = null;
    this.ready = false;
    this.enabled = true;
    this._onUpdate = this._onUpdate.bind(this);
  }

  // The notch island is one of two indicator styles ("notch" or bottom "bar").
  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled && this.state !== "idle") this._setState("idle");
  }

  install() {
    if (process.platform !== "darwin") return;
    ipcMain.on("island-update", this._onUpdate);
  }

  dispose() {
    ipcMain.removeListener("island-update", this._onUpdate);
    clearTimeout(this.hideTimer);
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }

  _onUpdate(event, payload) {
    // Untrusted renderer input: accept only a known state and a finite level.
    if (!payload || typeof payload !== "object") return;
    const { state, level } = payload;
    if (!this.enabled) return;
    if (typeof state === "string" && VALID_STATES.has(state) && state !== this.state) {
      this._setState(state);
    }
    if (typeof level === "number" && Number.isFinite(level) && this.win && this.ready) {
      if (!this.win.isDestroyed()) this.win.webContents.send("island-level", level);
    }
  }

  _ensureWindow() {
    if (this.win && !this.win.isDestroyed()) return this.win;
    this.ready = false;
    this.win = new BrowserWindow({
      width: ISLAND_WIDTH,
      height: ISLAND_HEIGHT,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      show: false,
      type: "panel",
      // Lets the window sit over the menu bar / notch instead of below it.
      enableLargerThanScreen: true,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: path.join(__dirname, "islandPreload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    this.win.setIgnoreMouseEvents(true);
    this.win.setAlwaysOnTop(true, "screen-saver", 1);
    this.win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    this.win.webContents.on("will-navigate", (e) => e.preventDefault());
    this.win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    this.win.webContents.once("did-finish-load", () => {
      this.ready = true;
      if (this.layout) this.win?.webContents.send("island-layout", this.layout);
      if (this.state !== "idle") this.win?.webContents.send("island-state", this.state);
    });
    this.win.loadFile(path.join(__dirname, "island.html"));
    this.win.on("closed", () => {
      this.win = null;
      this.ready = false;
    });
    return this.win;
  }

  _place() {
    const point = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(point);
    const { x, y, width } = display.bounds;
    // The menu bar is as tall as the notch on notched Macs (about 32-38 pt).
    const topInset = Math.max(0, (display.workArea?.y ?? y) - y);
    const notch = topInset >= 30;
    ISLAND_HEIGHT = notch ? topInset + STRIP_HEIGHT : FLAT_HEIGHT;
    this.win.setBounds({
      x: Math.round(x + (width - ISLAND_WIDTH) / 2),
      y: notch ? y : (display.workArea?.y ?? y) + 6,
      width: ISLAND_WIDTH,
      height: ISLAND_HEIGHT,
    });
    if (this.ready) this.win.webContents.send("island-layout", { notch });
    this.layout = { notch };
  }

  _setState(state) {
    this.state = state;
    clearTimeout(this.hideTimer);
    if (state === "idle") {
      if (this.win && !this.win.isDestroyed() && this.ready) {
        this.win.webContents.send("island-state", "idle");
        this.hideTimer = setTimeout(() => {
          if (this.win && !this.win.isDestroyed()) this.win.hide();
        }, HIDE_DELAY_MS);
      }
      return;
    }
    const win = this._ensureWindow();
    this._place();
    win.setAlwaysOnTop(true, "screen-saver", 1);
    if (!win.isVisible()) win.showInactive();
    if (this.ready) win.webContents.send("island-state", state);
  }
}

module.exports = IslandWindow;
