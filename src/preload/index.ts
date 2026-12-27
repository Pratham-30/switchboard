import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { SwitchboardApi } from './api';

const loaded = new Promise<void>((resolve) => window.addEventListener('DOMContentLoaded', () => resolve(), { once: true }));

// MessagePorts can't cross contextBridge; window.postMessage is Electron's documented route to the main world.
ipcRenderer.on('sb:port', (event) => {
  void loaded.then(() => window.postMessage('sb:port', '*', event.ports));
});

function subscribe<T>(channel: string, cb: (value: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, value: T) => cb(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: SwitchboardApi = {
  platform: process.platform,
  reconnect: () => ipcRenderer.invoke('sb:reconnect'),
  openExternal: (url) => ipcRenderer.invoke('sb:open-external', url),
  onCommand: (cb) => subscribe('sb:command', cb),
  onDaemonError: (cb) => subscribe('sb:daemon-error', cb),
  notify: (n) => ipcRenderer.invoke('sb:notify', n),
  onReveal: (cb) => subscribe('sb:reveal', cb),
  setBadge: (count) => ipcRenderer.invoke('sb:badge', count),
  claudeStatus: () => ipcRenderer.invoke('sb:claude-status'),
  claudeConnect: (on) => ipcRenderer.invoke('sb:claude-connect', on),
  claudeHistory: (roots) => ipcRenderer.invoke('sb:claude-history', roots),
  appVersion: String(ipcRenderer.sendSync('sb:app-version')),
  loadState: () => ipcRenderer.sendSync('sb:state-load') as string | null,
  saveState: (json) => ipcRenderer.send('sb:state-save', json),
  restartHost: () => ipcRenderer.invoke('sb:restart-host'),
  changes: (cwd, mode) => ipcRenderer.invoke('sb:changes', cwd, mode),
  changesDiff: (cwd, mode, file) => ipcRenderer.invoke('sb:changes-diff', cwd, mode, file),
  browserConfig: (config) => ipcRenderer.invoke('sb:browser-config', config),
  browserApps: () => ipcRenderer.invoke('sb:browser-apps'),
  browserClear: (profileId, scope) => ipcRenderer.invoke('sb:browser-clear', profileId, scope),
  onBrowserOpen: (cb) => subscribe('sb:browser-open', cb),
  notes: () => ipcRenderer.invoke('sb:notes'),
  noteSet: (id, text) => ipcRenderer.invoke('sb:note-set', id, text),
  noteRemove: (id) => ipcRenderer.invoke('sb:note-remove', id),
  notesPrune: (liveIds) => ipcRenderer.invoke('sb:notes-prune', liveIds),
  onNoteChanged: (cb) => subscribe('sb:note-changed', cb),
};

contextBridge.exposeInMainWorld('switchboard', api);
