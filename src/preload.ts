import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { Saved } from './archive';
import type { AiSettings, AiSettingsUpdate, ApiRole } from './api';
import type { CliJob, CliResult } from './cli';
import { UI_LANGS, type UiLang } from './i18n';
import { SYSTEM_LANG_ARG } from './ipc';
import type { Decoded, ExportedAudio, LocalInfo, SelectedFile, SettingsAnswer, Theme, Transcription } from './ipc';
import type { LinkId } from './links';
import type { ModelId } from './models';
import type { AiTask } from './prompts';
import type { Turn } from './subtitles';

// Every `on*` below hands back its own remover: production mounts once, but HMR in dev would otherwise
// stack a second listener on every reload and the window would process each message twice.
const subscribe = (channel: string, relay: (event: IpcRendererEvent, ...args: unknown[]) => void): (() => void) => {
  ipcRenderer.on(channel, relay);
  return () => {
    ipcRenderer.off(channel, relay);
  };
};

// The only bridge between the renderer and the system. Keep it to what the UI actually needs.
const api = {
  // What a first run opens in, before a language is chosen; main reads it off the system (`openBundle`).
  systemLang: UI_LANGS.find((lang) => process.argv.includes(`${SYSTEM_LANG_ARG}${lang}`)) ?? 'en',
  selectFiles: (): Promise<SelectedFile[]> => ipcRenderer.invoke('file:select'),
  // Modern Electron strips File.path; this is the only way to learn where a dropped file lives.
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  // Media into samples for either engine. `from` lets a stopped run resume: ffmpeg seeks there and decodes only
  // what is left.
  extractAudio: (filePath: string, from?: number): Promise<Decoded> =>
    ipcRenderer.invoke('audio:extract', filePath, from),
  exportAudio: (filePath: string): Promise<ExportedAudio> => ipcRenderer.invoke('audio:export', filePath),
  // Kills the ffmpeg behind the current extract or export; safe to call when there is none.
  cancelAudio: (): void => ipcRenderer.send('audio:cancel'),
  // Stops every run on the engines in main — a summary, a translation, a piece on the transcription API — whichever
  // engine it is on; safe to call when there is none.
  cancelEngines: (): void => ipcRenderer.send('engines:cancel'),
  // Asked once on startup: without a system ffmpeg neither conversion can run, and the window says so instead
  // of failing on the first click. The app ships no binary of its own — see audio.ts for why.
  hasFfmpeg: (): Promise<boolean> => ipcRenderer.invoke('ffmpeg:present'),
  // Opens one of the pages in links.ts in the browser, by its key; the address itself lives in main.
  openLink: (id: LinkId): void => ipcRenderer.send('link:open', id),
  // The raw file, for the browser decoder that stands in for a missing ffmpeg. Rejects on a file too big to
  // hold in memory, which is what that decoder would do with it.
  readBytes: (filePath: string): Promise<Uint8Array> => ipcRenderer.invoke('file:bytes', filePath),
  // Percentage of the extract/export ffmpeg is currently running.
  onAudioProgress: (listener: (percent: number) => void): (() => void) =>
    subscribe('audio:progress', (_event, percent: unknown) => listener(Number(percent))),
  // One task in main on the engine the settings chose: a summary of the plain transcript, chapters of the timed one,
  // or a translation of `N. text` lines (several at once, cancelEngines stops all). `prompt` is whatever the
  // settings window holds; main falls back to the built-in instruction without one.
  runAi: (task: AiTask, input: string, prompt: string): Promise<string> =>
    ipcRenderer.invoke('ai:run', task, input, prompt),
  // One piece of at most API_CHUNK_S seconds to the transcription API; stopped by cancelEngines.
  transcribeChunk: (samples: Float32Array, language: string | null): Promise<Transcription> =>
    ipcRenderer.invoke('speech:run', samples, language),
  // The local engine (local.ts): what is on disk and the graphics card, if any; the model downloaded when it is
  // not on disk and loaded, resolving with what it runs on; a stop for that, an unload, a delete; its download
  // percentage; one piece through it, and a stop for that piece.
  localInfo: (): Promise<LocalInfo> => ipcRenderer.invoke('local:info'),
  prepareLocal: (id: ModelId): Promise<string> => ipcRenderer.invoke('local:prepare', id),
  unloadLocal: (): void => ipcRenderer.send('local:unload'),
  deleteLocal: (id: ModelId): Promise<void> => ipcRenderer.invoke('local:delete', id),
  onLocalProgress: (listener: (percent: number) => void): (() => void) =>
    subscribe('local:progress', (_event, percent: unknown) => listener(Number(percent))),
  transcribeLocal: (samples: Float32Array, language: string | null): Promise<Transcription> =>
    ipcRenderer.invoke('local:run', samples, language),
  stopLocal: (): void => ipcRenderer.send('local:stop'),
  // Who speaks when, over a whole file; `download` lets the speaker model come down first. Stopped by stopLocal.
  diarize: (samples: Float32Array, download: boolean): Promise<Turn[]> =>
    ipcRenderer.invoke('local:diarize', samples, download),
  onSpeakersProgress: (listener: (percent: number) => void): (() => void) =>
    subscribe('speakers:progress', (_event, percent: unknown) => listener(Number(percent))),
  // The engine settings without the key; the key goes one way only, inside an update.
  getAiSettings: (): Promise<AiSettings> => ipcRenderer.invoke('ai:settings'),
  setAiSettings: (update: AiSettingsUpdate): Promise<SettingsAnswer> => ipcRenderer.invoke('ai:settings:set', update),
  // One short request to that API as saved: the failure in words, or null when it answered.
  checkApi: (role: ApiRole): Promise<string | null> => ipcRenderer.invoke('ai:check', role),
  // Both return false when the user cancels the save dialog.
  saveText: (text: string, suggestedName: string): Promise<boolean> =>
    ipcRenderer.invoke('file:save', text, suggestedName),
  // Many files into one folder the user picks: how many were written, or null when the dialog was cancelled.
  saveFiles: (files: { name: string; text: string }[]): Promise<number | null> =>
    ipcRenderer.invoke('files:save', files),
  saveAudio: (fromPath: string, suggestedName: string): Promise<boolean> =>
    ipcRenderer.invoke('audio:save', fromPath, suggestedName),
  // The runs kept on disk (archive.ts), each under its history entry's key: written over, read back (null when there
  // is none, or its file is damaged), which of the entries have one, and removed for good.
  saveTranscript: (key: string, run: Saved): Promise<void> => ipcRenderer.invoke('transcripts:save', key, run),
  readTranscript: (key: string): Promise<Saved | null> => ipcRenderer.invoke('transcripts:read', key),
  savedTranscripts: (keys: string[]): Promise<string[]> => ipcRenderer.invoke('transcripts:list', keys),
  deleteTranscripts: (keys: string[]): Promise<void> => ipcRenderer.invoke('transcripts:delete', keys),
  // Resolves false when the clipboard refused the text; the window says so instead of a false «Скопійовано».
  copyText: (text: string): Promise<boolean> => ipcRenderer.invoke('clipboard:write', text),
  // Lets main keep the machine awake and ask before the window closes mid-run.
  setWorking: (working: boolean): void => ipcRenderer.send('work:working', working),
  // Main flips nativeTheme, so prefers-color-scheme (and with it the whole CSS theme) follows the choice.
  setTheme: (theme: Theme): void => ipcRenderer.send('theme:set', theme),
  // The window owns the interface language; main needs it for the open dialog and for its own error messages.
  setLang: (lang: UiLang): void => ipcRenderer.send('lang:set', lang),
  notify: (title: string, body: string): void => ipcRenderer.send('notify', title, body),
  // Every setting the window holds, after each change: main keeps them for the command line (see storage.ts).
  mirrorSettings: (settings: Record<string, string>): void => ipcRenderer.send('settings:mirror', settings),
  // Main asks before closing a window that is still working; the window answers with its own dialog.
  onCloseAsk: (listener: () => void): (() => void) => subscribe('close:ask', () => listener()),
  answerClose: (quit: boolean): void => ipcRenderer.send('close:answer', quit),
  // The command line's hidden window (see headless.ts): the job with the window's settings, the lines for stderr,
  // the answer. Main registers these only in CLI mode, so the ordinary window gets nothing out of calling them.
  cliJob: (): Promise<CliJob & { settings: Record<string, string> }> => ipcRenderer.invoke('cli:job'),
  cliLog: (line: string): void => ipcRenderer.send('cli:log', line),
  cliDone: (result: CliResult): void => ipcRenderer.send('cli:done', result),
  cliFail: (message: string): void => ipcRenderer.send('cli:fail', message),
};

contextBridge.exposeInMainWorld('api', api);

declare global {
  interface Window {
    api: typeof api;
  }
}
