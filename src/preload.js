const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("snowcat", {
  onPointer(callback) {
    ipcRenderer.on("system:pointer", (_event, payload) => callback(payload));
  },
  onStateCommand(callback) {
    ipcRenderer.on("pet:state-command", (_event, command) => callback(command));
  },
  onSettingsChanged(callback) {
    ipcRenderer.on("settings:changed", (_event, settings) => callback(settings));
  },
  onMenuData(callback) {
    ipcRenderer.on("menu:data", (_event, payload) => callback(payload));
  },
  onMenuClosing(callback) {
    ipcRenderer.on("menu:closing", () => callback());
  },
  menuAction(action) {
    ipcRenderer.send("menu:action", action);
  },
  closeMenu() {
    ipcRenderer.send("menu:close");
  },
  updateRuntimeState(state) {
    ipcRenderer.send("pet:runtime-state", state);
  },
  hideWindow() {
    ipcRenderer.send("pet:hide-window");
  },
  setWindowPosition(position) {
    ipcRenderer.send("pet:set-window-position", position);
  },
  startDrag(offset) {
    ipcRenderer.send("pet:start-drag", offset);
  },
  stopDrag() {
    ipcRenderer.send("pet:stop-drag");
  },
  startResize() {
    ipcRenderer.send("pet:start-resize");
  },
  stopResize() {
    ipcRenderer.send("pet:stop-resize");
  },
  showMenu() {
    ipcRenderer.send("pet:show-menu");
  },
  updateSettings(patch) {
    ipcRenderer.send("settings:update", patch);
  },
  getSettings() {
    return ipcRenderer.invoke("settings:get");
  },
  getCatalog() {
    return ipcRenderer.invoke("pet:get-catalog");
  }
});
