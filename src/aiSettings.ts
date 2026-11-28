/**
 * Which engines transcribe and write the summary and the chapters, and where their APIs live. Kept by main in
 * userData rather than in the renderer's localStorage, because the keys are in here: encrypted with safeStorage
 * and never sent back to the window, which only learns whether there is one.
 */
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  AI_ENGINES,
  API_ROLES,
  keyFor,
  SPEECH_ENGINES,
  storedApis,
  updateKeys,
  type AiSettings,
  type AiSettingsUpdate,
  type ApiRole,
  type StoredApis,
} from './api';
import { t } from './i18n';

type Stored = Pick<AiSettings, 'engine' | 'speech'> & StoredApis;

const settingsFile = (): string => path.join(app.getPath('userData'), 'engines.json');

/** What is on disk, shape-checked; anything odd falls back to the default engines with nothing configured. */
const readStored = (): Stored => {
  let saved: Record<string, unknown> = {};
  try {
    saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf-8')) as Record<string, unknown>;
  } catch {
    // no file yet, or not JSON: the defaults below
  }
  return {
    engine: AI_ENGINES.find((value) => value === saved?.engine) ?? 'claude',
    speech: SPEECH_ENGINES.find((value) => value === saved?.speech) ?? 'whisper',
    ...storedApis(typeof saved === 'object' && saved !== null ? saved : {}),
  };
};

/** The settings as the window may see them. */
export const aiSettings = (): AiSettings => {
  const stored = readStored();
  const { engine, speech } = stored;
  const visible = (role: ApiRole) => ({ ...stored.apis[role], hasKey: keyFor(stored, role) !== null });
  return { engine, speech, apis: { speech: visible('speech'), summary: visible('summary') } };
};

/**
 * One API's key in clear, for the request header and nothing else. Null when none is stored. The asynchronous
 * safeStorage opens what the synchronous one (Electron 44 and before) locked, so older files keep working.
 */
export const aiKey = async (role: ApiRole): Promise<string | null> => {
  const key = keyFor(readStored(), role);
  if (key === null) return null;
  try {
    return (await safeStorage.decryptStringAsync(Buffer.from(key, 'base64'))).result;
  } catch {
    // A keyring that was reset or swapped cannot open what the old one locked.
    throw new Error(t().error.keyUnreadable);
  }
};

// On Linux, with no keyring to ask, Chromium encrypts with a password hardcoded in its source — the key would be
// as good as plain text on disk. Refusing is better than pretending.
const keyringReady = async (): Promise<boolean> =>
  (await safeStorage.isAsyncEncryptionAvailable()) &&
  (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text');

/** Stores an update that `parseUpdate` already checked, and answers with what the window may now see. */
export const saveAiSettings = async (update: AiSettingsUpdate): Promise<AiSettings> => {
  // The keys typed in this update, encrypted up front: `updateKeys` is a pure function and takes them ready.
  const encrypted = new Map<string, string>();
  for (const role of API_ROLES) {
    const { key } = update.apis[role];
    if (!key || encrypted.has(key)) continue;
    if (!(await keyringReady())) throw new Error(t().error.noKeyring);
    encrypted.set(key, (await safeStorage.encryptStringAsync(key)).toString('base64'));
  }
  const apis = Object.fromEntries(
    API_ROLES.map((role) => [role, { baseUrl: update.apis[role].baseUrl, model: update.apis[role].model }]),
  ) as StoredApis['apis'];
  const keys = updateKeys(readStored().keys, update.apis, (key) => encrypted.get(key) as string);

  const next: Stored = { engine: update.engine, speech: update.speech, apis, keys };
  fs.writeFileSync(settingsFile(), JSON.stringify(next), { mode: 0o600 });
  return aiSettings();
};
