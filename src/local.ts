/**
 * The local transcription engine, in main: transcribe.cpp (ggml — Vulkan, Metal, or the processor) through its
 * Node binding, and the model files it runs, one GGUF each in `userData/models`. The window cuts the recording
 * into pieces and sends them here one at a time, the way it does for an API (see useTranscribe.ts).
 *
 * The binding is ESM-only and finds its native library next to itself, so it is not bundled: it is imported at
 * runtime and shipped in the package's node_modules, its native files unpacked from the asar (forge.config.ts).
 */
import { app, net } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { BackendInfo, Session, TranscribeModel } from 'transcribe-cpp';
import { t } from './i18n';
import { MODEL_IDS, MODELS, modelUrl, type ModelId, type ModelState } from './models';
import { wordsToLines, type Segment } from './subtitles';

type Binding = typeof import('transcribe-cpp');

let binding: Promise<Binding> | null = null;

/**
 * The binding, loaded once. dlopen cannot read inside an asar, so a packaged app names the unpacked copy of the
 * library itself; `artifactDir()` finds the platform package without loading it.
 */
const transcribeCpp = (): Promise<Binding> =>
  (binding ??= import('transcribe-cpp').then((module) => {
    if (app.isPackaged) {
      const library = { win32: 'transcribe.dll', darwin: 'libtranscribe.dylib' }[process.platform as string];
      const asar = `${path.sep}app.asar${path.sep}`;
      const dir = module.artifactDir().replace(asar, `${path.sep}app.asar.unpacked${path.sep}`);
      process.env.TRANSCRIBE_LIBRARY = path.join(dir, library ?? 'libtranscribe.so');
    }
    return module;
  }));

const folder = (): string => path.join(app.getPath('userData'), 'models');
const modelPath = (id: ModelId): string => path.join(folder(), MODELS[id].file);
const partPath = (id: ModelId): string => `${modelPath(id)}.part`;

/** The file's size, or null when there is none. */
const sizeOf = (file: string): Promise<number | null> =>
  fs.promises.stat(file).then(
    ({ size }) => size,
    () => null,
  );

/** What is on disk for each model. A finished file only appears after its hash matched, see `download`. */
export const localStates = async (): Promise<Record<ModelId, ModelState>> => {
  const state = async (id: ModelId): Promise<ModelState> => {
    if ((await sizeOf(modelPath(id))) === MODELS[id].bytes) return 'ready';
    return (await sizeOf(partPath(id))) !== null ? 'stale' : 'none';
  };
  const states = await Promise.all(MODEL_IDS.map(state));
  return Object.fromEntries(MODEL_IDS.map((id, index) => [id, states[index]])) as Record<ModelId, ModelState>;
};

/** Whether this machine has a discrete graphics card: what decides the recommended model. */
export const localGpu = async (): Promise<boolean> => {
  const { getAvailableBackendsAsync } = await transcribeCpp();
  return (await getAvailableBackendsAsync()).some(({ deviceType }) => deviceType === 'gpu');
};

const sha256 = async (file: string): Promise<string> => {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
};

/**
 * Fetches the model into `<file>.part`, continuing a part that is already there, and renames it into place once
 * the hash is the one pinned in models.ts. A part that turns out wrong is deleted, so the next try starts clean.
 * `onProgress` hears whole percentages only: the body arrives in many small chunks a second.
 */
const download = async (id: ModelId, onProgress: (percent: number) => void, signal: AbortSignal): Promise<void> => {
  const { bytes } = MODELS[id];
  const part = partPath(id);
  await fs.promises.mkdir(folder(), { recursive: true });

  let have = (await sizeOf(part)) ?? 0;
  if (have > bytes) have = 0; // not a part of this file
  if (have < bytes) {
    const response = await net.fetch(modelUrl(id), {
      headers: have > 0 ? { Range: `bytes=${have}-` } : {},
      cache: 'no-store', // a gigabyte in Chromium's HTTP cache would only be a second copy
      signal,
    });
    if (!response.ok || response.body === null) throw new Error(t().error.modelDownload(response.status));
    if (response.status !== 206) have = 0; // the server sent the whole file after all

    let received = have;
    let shown = -1;
    let overrun = false; // more than the file holds: cut off here, and the hash check below deletes the part
    const body = Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>);
    body.on('data', (chunk: Uint8Array) => {
      received += chunk.length;
      if (received > bytes) {
        overrun = true;
        body.destroy();
        return;
      }
      const percent = Math.floor((received / bytes) * 100);
      if (percent !== shown) onProgress((shown = percent));
    });
    try {
      await pipeline(body, fs.createWriteStream(part, { flags: have > 0 ? 'a' : 'w' }), { signal });
    } catch (error) {
      if (!overrun) throw error;
    }
  }

  if ((await sha256(part)) !== MODELS[id].sha256) {
    await fs.promises.rm(part, { force: true });
    throw new Error(t().error.modelCorrupt);
  }
  await fs.promises.rename(part, modelPath(id));
};

type Loaded = { id: ModelId; model: TranscribeModel; session: Session; label: string };

let loaded: Loaded | null = null;
let preparing: AbortController | null = null; // the download or load in flight
let running: AbortController | null = null; // the piece in flight

const BACKENDS: Record<string, string> = { vulkan: 'Vulkan', metal: 'Metal', cuda: 'CUDA', rocm: 'ROCm' };
const VENDORS: [RegExp, string][] = [
  [/nvidia/i, 'NVIDIA'],
  [/amd|radeon/i, 'AMD'],
  [/intel/i, 'Intel'],
  [/apple/i, 'Apple'],
];

/**
 * What the status line says the model runs on: `Vulkan · NVIDIA GPU`, or `CPU`. Processor or card is all it is
 * for, and the window ends up in screen recordings: the exact model of the hardware stays out of it.
 */
const deviceLabel = ({ deviceType, kind, description }: BackendInfo): string => {
  if (deviceType === 'cpu') return 'CPU';
  const vendor = VENDORS.find(([pattern]) => pattern.test(description))?.[1];
  return `${BACKENDS[kind] ?? kind} · ${vendor ? `${vendor} ` : ''}GPU`;
};

/** Drops the loaded model. Only between runs: the window does not swap or delete a model while one goes on. */
export const unloadLocal = (): void => {
  loaded?.session.dispose();
  loaded?.model.dispose();
  loaded = null;
};

/**
 * Makes `id` the loaded model, downloading it first when it is not on disk, and says what it runs on. A newer
 * call, or `cancelPrepare`, abandons this one; what it already downloaded stays as the part file.
 */
export const prepareLocal = async (id: ModelId, onProgress: (percent: number) => void): Promise<string> => {
  preparing?.abort();
  const controller = new AbortController();
  preparing = controller;
  try {
    if (loaded?.id === id) return loaded.label;
    if ((await sizeOf(modelPath(id))) !== MODELS[id].bytes) await download(id, onProgress, controller.signal);

    const { TranscribeModel } = await transcribeCpp();
    unloadLocal();
    const model = await TranscribeModel.load(modelPath(id));
    if (controller.signal.aborted) {
      model.dispose();
      throw new Error(t().error.modelCancelled);
    }
    loaded = { id, model, session: model.createSession(), label: deviceLabel(model.device) };
    return loaded.label;
  } finally {
    if (preparing === controller) preparing = null;
  }
};

export const cancelPrepare = (): void => preparing?.abort();

/** Deletes a model's file and any part of it, unloading it first if it is the one in use. */
export const deleteLocal = async (id: ModelId): Promise<void> => {
  if (loaded?.id === id) unloadLocal();
  await fs.promises.rm(modelPath(id), { force: true });
  await fs.promises.rm(partPath(id), { force: true });
};

/**
 * One piece through the loaded model, in the language when it is set. Whisper's segments are subtitle lines
 * already; Parakeet's run to twenty seconds and more, so its lines are built from its word timings instead. A
 * run Whisper had to cut short — it started repeating itself, or ran out of room — keeps
 * what it had before that, the repeats dropped; a stopped one rejects, and the window drops it.
 */
export const runLocal = async (
  samples: Float32Array,
  language: string | null,
): Promise<{ text: string; segments: Segment[] }> => {
  if (!loaded) throw new Error(t().error.modelNotLoaded);
  const { model, session } = loaded;
  const { OutputTruncated } = await transcribeCpp();
  const controller = new AbortController();
  running = controller;
  try {
    const { languages, maxTimestampKind } = model.capabilities;
    const byWord = maxTimestampKind === 'word' || maxTimestampKind === 'token';
    const options = {
      language: language !== null && languages.includes(language) ? language : undefined,
      timestamps: byWord ? ('word' as const) : ('segment' as const),
      signal: controller.signal,
    };
    const result = await session.run(samples, options).catch((error: unknown) => {
      if (error instanceof OutputTruncated && error.partialResult) return error.partialResult;
      throw error;
    });
    const timed = (byWord ? result.words : result.segments)
      .map(({ t0Ms, t1Ms, text }) => ({ start: t0Ms / 1000, end: t1Ms / 1000, text: text.trim() }))
      .filter(({ text }) => text !== '');
    const segments = byWord ? wordsToLines(timed) : timed;
    return { text: result.text.trim(), segments };
  } finally {
    if (running === controller) running = null;
  }
};

export const stopLocal = (): void => running?.abort();
