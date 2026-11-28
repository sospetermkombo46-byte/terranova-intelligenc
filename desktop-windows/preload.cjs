/**
 * TerraNova Intelligence™ — Preload Bridge (Context-Isolated)
 * Safely exposes local Windows Desktop GIS actions to the React workstation
 * without exposing raw Node.js APIs to web content.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('terranovaDesktop', {
  isDesktop: true,
  platform: process.platform,
  getDesktopInfo: () => ipcRenderer.invoke('terranova:get-desktop-info'),
  openDataFolder: () => ipcRenderer.invoke('terranova:open-data-folder'),
  openProjectsFolder: () => ipcRenderer.invoke('terranova:open-projects-folder'),
  onMenuAction: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('terranova:menu-action', handler);
    return () => ipcRenderer.removeListener('terranova:menu-action', handler);
  },
  onOpenSpatialFile: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, fileInfo) => callback(fileInfo);
    ipcRenderer.on('terranova:open-spatial-file', handler);
    return () => ipcRenderer.removeListener('terranova:open-spatial-file', handler);
  },
});
