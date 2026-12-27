import type { BrowserProfile, ExternalBrowser, InstalledBrowser } from '../shared/browser';
import type { ChangedFile, ChangesMode, ChangesResult, DiffResult } from '../shared/diff';

export interface ClaudeStatus {
  connected: boolean;
  path: string;
  error: string | null;
}

export interface ClaudeSessionSummary {
  id: string;
  title: string;
  cwd: string;
  branch: string | null;
  updatedAt: number;
}

export interface SwitchboardApi {
  platform: string;
  reconnect(): Promise<void>;
  openExternal(url: string): Promise<void>;
  onCommand(cb: (command: string) => void): () => void;
  onDaemonError(cb: (message: string) => void): () => void;
  notify(n: { title: string; body: string; sessionId: string }): Promise<void>;
  onReveal(cb: (sessionId: string) => void): () => void;
  setBadge(count: number): Promise<void>;
  claudeStatus(): Promise<ClaudeStatus>;
  claudeConnect(on: boolean): Promise<ClaudeStatus>;
  claudeHistory(roots: string[]): Promise<ClaudeSessionSummary[]>;
  appVersion: string;
  /** The saved UI state (synchronous, read once at startup). */
  loadState(): string | null;
  saveState(json: string): void;
  restartHost(): Promise<void>;
  /** Changed files in the git repository holding a folder. */
  changes(cwd: string, mode: ChangesMode): Promise<ChangesResult>;
  changesDiff(cwd: string, mode: ChangesMode, file: Pick<ChangedFile, 'path' | 'oldPath' | 'kind'>): Promise<DiffResult>;
  /** The built-in browser's profiles and the outside browser; the main process enforces them. */
  browserConfig(config: { profiles: BrowserProfile[]; external: ExternalBrowser }): Promise<void>;
  browserApps(): Promise<InstalledBrowser[]>;
  /** Forgets a profile's cookies, storage and cache: what it keeps on disk and what it holds this run ('all'), or only the latter. */
  browserClear(profileId: string, scope: 'all' | 'memory'): Promise<void>;
  /** A page in the built-in browser asked for a new window. */
  onBrowserOpen(cb: (req: { url: string; profileId: string | null }) => void): () => void;
  /** Every terminal's notes, by terminal id. */
  notes(): Promise<Record<string, string>>;
  /** Saves a terminal's notes; empty text removes them. */
  noteSet(id: string, text: string): Promise<void>;
  noteRemove(id: string): Promise<void>;
  /** Drops the notes of terminals that no longer exist. */
  notesPrune(liveIds: string[]): Promise<void>;
  /** Another window changed a terminal's notes (empty text: they were removed). */
  onNoteChanged(cb: (change: { id: string; text: string }) => void): () => void;
}

declare global {
  interface Window {
    switchboard: SwitchboardApi;
  }
}
