import { useEffect, useRef, useState } from 'react';
import { errorText } from '@/lib/utils';
import { MODEL_IDS, recommendedModel, type ModelId, type ModelState } from '@/models';
import { MODEL_KEY, readSetting, writeSetting } from '@/settings';

// Downloading is only part of the wait: the file is checked against its hash and loaded onto the device after.
// `checking` lasts a few milliseconds, until main says what is on disk and whether there is a graphics card.
export type ModelStage = 'checking' | 'absent' | 'failed' | 'ready' | 'preparing' | 'downloading';

/**
 * The local model as the window sees it: which one, which are on disk, the download consent, and whether it is
 * loaded. The files, the download and the model itself live in main (local.ts); this keeps the choice, which is
 * remembered in localStorage. Nothing is loaded or asked while an API transcribes (`active` is false), and once
 * a model is loaded it stays, whichever engine is chosen later.
 */
export function useLocalModel(active: boolean) {
  const [download, setDownload] = useState(0);
  // Which model this window works with, which ones are on disk, and the card that decides the recommendation.
  // `modelId` is null only until main has answered, before anything decides anything.
  const [modelId, setModelId] = useState<ModelId | null>(null);
  const [models, setModels] = useState<Record<ModelId, ModelState>>({ parakeet: 'none', turbo: 'none', large: 'none' });
  const [gpu, setGpu] = useState(false); // a discrete graphics card
  const [started, setStarted] = useState(false); // the model was asked for: on disk, or the download agreed to
  const [askModel, setAskModel] = useState<ModelId | null>(null); // the «download the model?» window, and for which
  const [device, setDevice] = useState<string | null>(null); // what the loaded model runs on; null until it is loaded
  const [modelError, setModelError] = useState<string | null>(null);

  const previous = useRef<ModelId | null>(null); // the model switched away from: where a cancel or a delete goes back
  const attempt = useRef(0); // the latest prepare; an older one that answers late is not the window's news

  const recommended = recommendedModel(gpu);

  /** Reads again what is on disk: a download cut short leaves its part behind. */
  const refreshModels = (): void => void window.api.localInfo().then(({ states }) => setModels(states));

  /** Downloads the model if it is not on disk, and loads it. */
  const prepare = (id: ModelId): void => {
    const mine = ++attempt.current;
    setDevice(null);
    setModelError(null);
    setDownload(0);
    setStarted(true);
    window.api.prepareLocal(id).then(
      (label) => {
        if (mine !== attempt.current) return;
        setDevice(label);
        setDownload(100);
        setModels((current) => ({ ...current, [id]: 'ready' })); // the settings stop offering to download it
      },
      // A cancel rejects too, but by then a newer prepare or an unload has moved `attempt` on.
      (error: unknown) => mine === attempt.current && setModelError(errorText(error)),
    );
  };

  // Mount only: what main has on disk and whether there is a card, then the model to work with.
  useEffect(() => {
    const unsubscribe = window.api.onLocalProgress(setDownload);
    void window.api.localInfo().then(({ states, gpu: card }) => {
      const onDisk = MODEL_IDS.filter((id) => states[id] === 'ready');
      const fits = recommendedModel(card);
      // With nothing chosen yet: what this machine should run, unless it is not here and another one is —
      // downloading a second model while the first sits on disk helps nobody.
      const first = onDisk.length === 0 || onDisk.includes(fits) ? fits : onDisk[0];
      setGpu(card);
      setModels(states);
      setModelId(readSetting(MODEL_KEY, MODEL_IDS, first)); // the effect below loads it or asks about it
    });
    return unsubscribe;
  }, []);

  // The model loads, or the download is asked about, only when the local engine is the one: on startup, or when
  // the settings switch to it.
  useEffect(() => {
    if (!active || modelId === null || started) return;
    // Starting the load, or asking first, is what this effect is for — not state derived from other state.
    /* eslint-disable react-hooks/set-state-in-effect */
    if (models[modelId] === 'ready') prepare(modelId);
    else setAskModel(modelId);
    /* eslint-enable react-hooks/set-state-in-effect */
    // The engine and main's answer decide it; prepare is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, modelId]);

  /** Leaves the window with no model: a download in flight stops (its part stays), a loaded model goes. */
  const unload = (): void => {
    attempt.current += 1;
    window.api.unloadLocal();
    setStarted(false);
    setDevice(null);
    setDownload(0);
    refreshModels();
  };

  /**
   * Makes `id` the model of this window and starts it: loaded from disk, or downloaded first — picking a model
   * that is not on disk is the agreement to download it, in the settings list and in the question alike. The
   * model it replaces stays on disk and is remembered, so a cancel or a delete can go back to it.
   */
  const switchModel = (id: ModelId): void => {
    if (id === modelId && started && !modelError) return; // already the one running, or coming in
    if (id !== modelId) previous.current = modelId;
    setAskModel(null);
    setModelId(id);
    writeSetting(MODEL_KEY, id);
    prepare(id);
    refreshModels(); // the model switched away from may have been half downloaded
  };

  /** Yes to the download — of whichever model the question ended up offering, which is also the one kept. */
  const allowModel = (): void => {
    if (askModel !== null) switchModel(askModel);
  };

  /** The status line's «retry» after a failed download or load. */
  const retry = (): void => {
    if (modelId) prepare(modelId);
  };

  /**
   * The model in use goes away — its download cancelled, or its file deleted. The window goes back to the model
   * it was on before, or else to any other on disk; with none left it keeps the choice and has no model.
   */
  const leave = (gone: ModelId): void => {
    const back = [previous.current, ...MODEL_IDS].find((id) => id !== null && id !== gone && models[id] === 'ready');
    if (back) switchModel(back);
    else unload();
  };

  /** Abandons the download in flight and goes back to where the window was. */
  const cancelDownload = (): void => {
    if (modelId) leave(modelId);
  };

  /** Removes one model's file, and the model itself if it is the one in use. Rejects when the disk refused. */
  const forgetModel = async (id: ModelId): Promise<void> => {
    await window.api.deleteLocal(id);
    setModels((current) => ({ ...current, [id]: 'none' }));
    if (id === modelId) leave(id);
  };

  const modelStage: ModelStage = modelId === null
    ? 'checking'
    : !started
      ? 'absent'
      : modelError
        ? 'failed'
        : device
          ? 'ready'
          // A file already on disk only has to be loaded; a finished download is still being checked and loaded.
          : download >= 100 || models[modelId] === 'ready'
            ? 'preparing'
            : 'downloading';

  return {
    modelId,
    models,
    gpu,
    recommended,
    started,
    download,
    device,
    modelError,
    modelStage,
    askModel,
    setAskModel,
    retry,
    cancelDownload,
    switchModel,
    allowModel,
    forgetModel,
  };
}
