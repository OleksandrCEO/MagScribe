/**
 * The renderer of the command line's hidden window (`index.html#cli`, see cli.ts and main.ts).
 *
 * It does what the window does on a click, minus the questions: the same transcription engine the person chose
 * — an API, or the local model — the same pieces, the same summary engine and prompts, the same translation
 * languages. Its localStorage starts empty and is filled from the window's settings first (see storage.ts). What
 * the window would ask about — a model that is not downloaded — fails here instead: the command line downloads
 * nothing. Main writes the files; this hands it the results.
 */
import { connectionLabel } from '@/api';
import { nameOf, type CliJob, type CliResult } from '@/cli';
import { kindOf } from '@/formats';
import { languageName, STRINGS, UI_LANGS, type Strings } from '@/i18n';
import { MODEL_IDS, MODELS, recommendedModel } from '@/models';
import { errorText, inPool, percentLines } from '@/lib/utils';
import {
  LANG_KEY,
  MODEL_KEY,
  readPrompts,
  readSetting,
  readTranslateLangs,
  readTranslateMode,
  SPEAKERS_KEY,
  translateTargets,
} from '@/storage';
import {
  assembleRun,
  documentRun,
  hasParts,
  srtParts,
  toTimedText,
  TRANSLATE_AT_ONCE,
  translateInto,
  withSpeakers,
  type Part,
  type Run,
} from '@/subtitles';
import { pieceEngine, transcribeInPieces } from '@/transcribe';

const percentLog = (line: (percent: number) => string): ((percent: number) => void) =>
  percentLines(line, window.api.cliLog);

/** The media files one after another through the engine the settings chose, into one run. */
const transcribe = async (job: CliJob, s: Strings): Promise<Run> => {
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
  const speakers = readSetting(SPEAKERS_KEY, ['on', 'off'], 'off') === 'on';
  const parts: Part[] = [];
  for (const [index, file] of job.files.entries()) {
    if (job.files.length > 1) window.api.cliLog(s.cli.file(index + 1, job.files.length, file));
    const { samples, duration } = await window.api.extractAudio(file);
    const result = await transcribeInPieces(pieceEngine(window.api, local), samples, job.language, {
      onProgress: percentLog(s.cli.transcribing),
      onPartial: () => undefined,
    });
    if (!result) throw new Error('stopped'); // nothing here stops a run; the engine went away
    if (speakers) window.api.cliLog(s.job.speakers);
    // Unlike the window, a failure here fails the run: a script asked for speakers and gets them or an error.
    const named = speakers ? withSpeakers(result, await window.api.diarize(samples, false), s.speakers.name) : result;
    const name = job.files.length > 1 ? nameOf(file) : undefined;
    parts.push({ name, text: named.text, segments: named.segments, duration });
  }
  return assembleRun(parts, job.merge && parts.length > 1);
};

/** A subtitles or text file as it is, with the window's own checks. */
const open = async (file: string, kind: 'subtitles' | 'text', s: Strings): Promise<Run> => {
  const run = documentRun(await window.api.readBytes(file), kind);
  if (run === null) throw new Error(s.error.notUtf8);
  if (run.text === '') throw new Error(kind === 'subtitles' ? s.error.noCues : s.error.emptyText);
  return run;
};

/** The subtitles in every language the settings ask for, a few at a time; a failed one is reported, not fatal. */
const translate = async (srt: string, original: string | null, prompt: string, s: Strings) => {
  const codes = translateTargets(readTranslateMode(), readTranslateLangs(), original);
  if (codes.length === 0) throw new Error(s.cli.translateOff);
  window.api.cliLog(s.cli.translating(codes.length));
  const parts = srtParts(srt);
  const translations: Record<string, string> = {};
  const failed: Record<string, string> = {};
  await inPool(codes, TRANSLATE_AT_ONCE, async (code) => {
    const name = languageName(code, 'en');
    try {
      const done = await translateInto(parts, code, (input) => window.api.runAi('translate', input, prompt));
      if (done === null) throw new Error(s.error.translationBroken);
      translations[code] = done;
      window.api.cliLog(s.cli.translated(name));
    } catch (error) {
      failed[code] = errorText(error);
      window.api.cliLog(s.cli.translateFailed(name, failed[code]));
    }
  });
  return { translations, failed };
};

const run = async (): Promise<void> => {
  const { settings, ...job } = await window.api.cliJob();
  for (const [key, value] of Object.entries(settings)) localStorage.setItem(key, value);
  const lang = readSetting(LANG_KEY, UI_LANGS, window.api.systemLang);
  const s = STRINGS[lang];
  window.api.setLang(lang); // main's own lines (ffmpeg, memory) in the same language as ours

  const kind = kindOf(job.files[0]);
  const result: CliResult = kind === 'media' ? await transcribe(job, s) : await open(job.files[0], kind ?? 'text', s);
  const prompts = readPrompts();
  if (job.summary) {
    window.api.cliLog(s.cli.summary);
    result.summary = await window.api.runAi('summary', result.text, prompts.summary);
  }
  if (job.chapters) {
    if (hasParts(result.srt)) throw new Error(s.cli.chaptersApart);
    window.api.cliLog(s.cli.chapters);
    result.chapters = await window.api.runAi('chapters', toTimedText(result.segments), prompts.chapters);
  }
  if (job.translate) {
    // Opened subtitles are in a language nobody named, so none is skipped; a recording's is the one it was told.
    Object.assign(result, await translate(result.srt, kind === 'media' ? job.language : null, prompts.translate, s));
  }
  window.api.cliDone(result);
};

run().catch((error: unknown) => window.api.cliFail(errorText(error)));
