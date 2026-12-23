/**
 * The local transcription engine, in main: transcribe.cpp (ggml — Vulkan, Metal, or the processor) through its
 * Node binding, and the model files it runs, one GGUF each in `userData/models`. The window cuts the recording
 * into pieces and sends them here one at a time, the way it does for an API (see transcribe.ts).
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
import type { DiarizeSession, Session, TranscribeModel } from 'transcribe-cpp';
import { t } from './i18n';
import type { Transcription } from './ipc';
import { deviceLabel, MODEL_IDS, MODELS, modelUrl, SPEAKER_MODEL, type Model, type ModelId, type ModelState } from './models';
import { wordsToLines, type Turn } from './subtitles';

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
const modelPath = ({ file }: Model): string => path.join(folder(), file);
const partPath = (model: Model): string => `${modelPath(model)}.part`;
const onDisk = async (model: Model): Promise<boolean> => (await sizeOf(modelPath(model))) === model.bytes;

/** The file's size, or null when there is none. */
const sizeOf = (file: string): Promise<number | null> =>
  fs.promises.stat(file).then(
    ({ size }) => size,
    () => null,
  );

/** What is on disk for each model. A finished file only appears after its hash matched, see `downloadModel`. */
export const localStates = async (): Promise<Record<ModelId, ModelState>> => {
  const state = async (id: ModelId): Promise<ModelState> => {
    if (await onDisk(MODELS[id])) return 'ready';
    return (await sizeOf(partPath(MODELS[id]))) !== null ? 'stale' : 'none';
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
const downloadModel = async (model: Model, onProgress: (percent: number) => void, signal: AbortSignal): Promise<void> => {
  const { bytes } = model;
  const part = partPath(model);
  await fs.promises.mkdir(folder(), { recursive: true });

  let have = (await sizeOf(part)) ?? 0;
  if (have > bytes) have = 0; // not a part of this file
  if (have < bytes) {
    const response = await net.fetch(modelUrl(model), {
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

  if ((await sha256(part)) !== model.sha256) {
    await fs.promises.rm(part, { force: true });
    throw new Error(t().error.modelCorrupt);
  }
  await fs.promises.rename(part, modelPath(model));
};

type Loaded = { id: ModelId; model: TranscribeModel; session: Session; label: string };

let loaded: Loaded | null = null;
let preparing: AbortController | null = null; // the download or load in flight
let running: AbortController | null = null; // the piece in flight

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
    if (!(await onDisk(MODELS[id]))) await downloadModel(MODELS[id], onProgress, controller.signal);

    const { TranscribeModel } = await transcribeCpp();
    unloadLocal();
    const model = await TranscribeModel.load(modelPath(MODELS[id]));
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
  await fs.promises.rm(modelPath(MODELS[id]), { force: true });
  await fs.promises.rm(partPath(MODELS[id]), { force: true });
};

/**
 * One piece through the loaded model, in the language when it is set. Whisper's segments are subtitle lines
 * already; Parakeet's run to twenty seconds and more, so its lines are built from its word timings instead. A
 * run Whisper had to cut short — it started repeating itself, or ran out of room — keeps
 * what it had before that, the repeats dropped; a stopped one rejects, and the window drops it.
 */
export const runLocal = async (samples: Float32Array, language: string | null): Promise<Transcription> => {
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

let diarizer: { model: TranscribeModel; session: DiarizeSession } | null = null;

/**
 * Who speaks when, over the whole recording: one pass, so a voice keeps its number from start to end. The model
 * comes down the first time, when `download` allows it (the command line downloads nothing), and stays loaded. A
 * stop goes through `stopLocal`, like a piece's.
 */
export const diarizeLocal = async (
  samples: Float32Array,
  download: boolean,
  onProgress: (percent: number) => void,
): Promise<Turn[]> => {
  const controller = new AbortController();
  running = controller;
  try {
    if (!diarizer) {
      if (!(await onDisk(SPEAKER_MODEL))) {
        if (!download) throw new Error(t().cli.noModel(SPEAKER_MODEL.name));
        await downloadModel(SPEAKER_MODEL, onProgress, controller.signal);
      }
      const model = await (await transcribeCpp()).TranscribeModel.load(modelPath(SPEAKER_MODEL));
      diarizer = { model, session: model.createDiarizeSession() };
    }
    const turns = await diarizer.session.run(samples, {
      signal: controller.signal,
      family: { kind: 'sortformer_diarize', preset: 'very_high_latency' }, // the offline point: ~30 s lookahead
    });
    return turns.map(({ t0Ms, t1Ms, speakerId }) => ({ start: t0Ms / 1000, end: t1Ms / 1000, speaker: speakerId }));
  } finally {
    if (running === controller) running = null;
  }
};

export const stopLocal = (): void => running?.abort();
