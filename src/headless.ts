/**
 * The renderer of the command line's hidden window (`index.html#cli`, see cli.ts and main.ts).
 *
 * It does what the window does on a click, minus the questions: the same transcription engine the person chose
 * — an API, or the local model — and the same pieces. What the window would ask about — a model that is not
 * downloaded — fails here instead: the command line downloads nothing.
 */
import { connectionLabel } from '@/api';
import { pickUiLang, STRINGS, UI_LANGS } from '@/i18n';
import { MODEL_IDS, MODELS, recommendedModel } from '@/models';
import { errorText } from '@/lib/utils';
import { LANG_KEY, MODEL_KEY, readSetting } from '@/storage';
import { pieceEngine, transcribeInPieces } from '@/transcribe';

const lang = readSetting(LANG_KEY, UI_LANGS, pickUiLang(navigator.language));
const s = STRINGS[lang];
window.api.setLang(lang); // main's own lines (ffmpeg, memory) in the same language as ours

/** Logs a percentage only when the whole number changes; a line per update would flood stderr. */
const percentLog = (line: (percent: number) => string): ((percent: number) => void) => {
  let last = -1;
  return (percent) => {
    const whole = Math.floor(percent);
    if (whole === last) return;
    last = whole;
    window.api.cliLog(line(whole));
  };
};

const run = async (): Promise<void> => {
  const { file, language } = await window.api.cliJob();
  const { speech, apis } = await window.api.getAiSettings();
  const local = speech === 'whisper';

  if (local) {
    const { states, gpu } = await window.api.localInfo();
    const id = readSetting(MODEL_KEY, MODEL_IDS, recommendedModel(gpu));
    if (states[id] !== 'ready') throw new Error(s.cli.noModel(MODELS[id].name));
    window.api.cliLog(s.cli.engine(`${MODELS[id].name} · ${await window.api.prepareLocal(id)}`));
  } else {
    window.api.cliLog(s.cli.engine(connectionLabel(apis.speech)));
  }

  window.api.onAudioProgress(percentLog(s.cli.reading));
  const { samples } = await window.api.extractAudio(file);
  const result = await transcribeInPieces(pieceEngine(window.api, local), samples, language, {
    onProgress: percentLog(s.cli.transcribing),
    onPartial: () => undefined,
  });
  if (result) window.api.cliDone(result.text, result.segments);
};

run().catch((error: unknown) => window.api.cliFail(errorText(error)));
