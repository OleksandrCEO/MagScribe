/**
 * What a run leaves on disk: its results as the window holds them, one JSON per history entry in `transcripts` of the
 * app's data folder. Main writes and reads the files, the window decides when (useArchive.ts). No node, React or
 * electron imports: both sides read this; `archive.test.ts`.
 */
import { isSegment, type Segment } from './subtitles.ts';
import { SPEECH_LANGS, type Language } from './transcribe.ts';
import type { Translation, Translations } from './useTranslations';

/** One text with everything made out of it: a file of its own, or a whole run of several in one. */
export type Result = {
  name: string; // what it is called on screen and saved as, no two alike in one run
  ready: boolean; // its file has been transcribed to the end
  text: string;
  segments: Segment[]; // timestamped speech, behind the subtitles and chapters
  subtitles: string; // the .srt itself, so it can be fixed up before saving
  summary: string;
  chapters: string;
  translations: Translations;
};

/** A run as it is kept; `language` is the recording's, null when the model found it by itself. */
export type Saved = { language: Language; results: Result[] };

const TEXTS = ['name', 'text', 'subtitles', 'summary', 'chapters'] as const;

const isTranslation = (value: unknown): value is Translation => {
  if (typeof value !== 'object' || value === null) return false;
  const { state, srt, error } = value as Record<string, unknown>;
  return (state === 'done' && typeof srt === 'string') || (state === 'failed' && typeof error === 'string');
};

const isResult = (value: unknown): value is Result => {
  if (typeof value !== 'object' || value === null) return false;
  const result = value as Record<string, unknown>;
  const { ready, segments, translations } = result;
  return (
    TEXTS.every((key) => typeof result[key] === 'string') &&
    typeof ready === 'boolean' &&
    Array.isArray(segments) &&
    segments.every(isSegment) &&
    typeof translations === 'object' &&
    translations !== null &&
    Object.values(translations).every(isTranslation)
  );
};

/** A kept run that crossed a boundary — the bridge, or its file on disk; null when it is not one. */
export const parseSaved = (raw: unknown): Saved | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const { language, results } = raw as Record<string, unknown>;
  if (language !== null && !SPEECH_LANGS.some((code) => code === language)) return null;
  if (!Array.isArray(results) || results.length === 0 || !results.every(isResult)) return null;
  return { language: language as Language, results };
};
