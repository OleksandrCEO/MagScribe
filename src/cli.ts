/**
 * The command line: `magscribe <file>... [options]`, see USAGE.
 *
 * Only the parsing, the checks that need no disk, the output and its file names live here; main runs the job in a
 * hidden window, which holds the settings and runs what a click runs. No electron imports: `npm test` reads this file.
 */
import { parseArgs } from 'node:util';
import { kindOf } from './formats.ts';
import { TRANSLATE_LANGS } from './storage.ts';
import { isSegment, toTimedText, type Run } from './subtitles.ts';
import { SPEECH_LANGS, type Language } from './transcribe.ts';

const CLI_FORMATS = ['txt', 'srt', 'timed', 'json'] as const;
export type CliFormat = (typeof CLI_FORMATS)[number];

/** `auto` is no language at all; anything else is a code the window offers too, or undefined. */
const speechLang = (lang: string): Language | undefined =>
  lang === 'auto' ? null : SPEECH_LANGS.find((code) => code === lang);

export type CliJob = {
  files: string[];
  merge: boolean;
  format: CliFormat;
  language: Language;
  summary: boolean;
  chapters: boolean;
  translate: boolean;
  exportAudio: boolean;
  out: string | null; // the folder the files go to; without it the one result goes to stdout
};

/** What the hidden window hands back: the run, and whatever else the job asked for. */
export type CliResult = Run & {
  summary?: string;
  chapters?: string;
  translations?: Record<string, string>; // .srt by language code
  failed?: Record<string, string>; // the reason, by language code
};

/** English only, whatever the interface speaks: this is read by scripts and by other tools' models. */
export const USAGE = `Usage: magscribe <file>... [options]
  <file>          video or audio; several are transcribed one after another into one text. Subtitles (.srt, .vtt)
                  or text (.txt, .md) open as they are, one at a time, for --summary, --chapters or --translate
  --merge         several files as one recording: the timings run on across them
  --format        txt: plain text (default), srt: subtitles, timed: lines of "[00:00] text",
                  json: the text, the segments and every result asked for, in one object
  --lang          the language of the recording: uk (default), auto to let the engine detect it, or one of
                  ${SPEECH_LANGS.slice(1).join(', ')}
  --summary       a summary, on the summary engine chosen in the window
  --chapters      YouTube chapters (one file, or --merge)
  --translate     the subtitles in every language the window's settings ask for
  --export-audio  the audio track of every file as OGG/Opus
  -o, --out <dir> write every result into this folder instead of stdout; an existing file is never replaced
The engines, the model and the prompts are the ones chosen in the window. Progress and errors go to stderr.
Without -o only one result fits stdout: the transcript, or everything at once with --format json.
`;

const STEM = /\.[^./\\]+$/;
/** The file name without its folder: `/v/talk.mp4` → `talk.mp4`. */
export const nameOf = (file: string): string => file.split(/[\\/]/).pop() ?? file;
/** The file name without its folder and its extension: `/v/talk.mp4` → `talk`. */
export const stemOf = (file: string): string => nameOf(file).replace(STEM, '');

const isOn = (value: unknown): boolean => value === true;

/**
 * `null` — no CLI flag or file at all, so this is an ordinary window start. `help` — print the usage. A string is
 * what is wrong with the arguments. Lenient on purpose: argv also carries Chromium's own switches.
 */
export const parseCli = (argv: string[]): CliJob | 'help' | string | null => {
  const { values, positionals } = parseArgs({
    args: argv,
    strict: false,
    allowPositionals: true,
    options: {
      transcribe: { type: 'string' }, // the older spelling of one file
      merge: { type: 'boolean' },
      format: { type: 'string' },
      lang: { type: 'string' },
      summary: { type: 'boolean' },
      chapters: { type: 'boolean' },
      translate: { type: 'boolean' },
      'export-audio': { type: 'boolean' },
      out: { type: 'string', short: 'o' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (isOn(values.help)) return 'help';

  const { transcribe, format = 'txt', lang = 'uk', out } = values;
  if (transcribe !== undefined && (typeof transcribe !== 'string' || transcribe === '')) {
    return '--transcribe needs a file path';
  }
  const files = [...(transcribe === undefined ? [] : [transcribe]), ...positionals];
  const flags = ['merge', 'format', 'lang', 'summary', 'chapters', 'translate', 'export-audio', 'out'] as const;
  if (files.length === 0) return flags.some((flag) => values[flag] !== undefined) ? 'no file given' : null;

  if (!CLI_FORMATS.includes(format as CliFormat)) return `unknown --format ${String(format)}`;
  const language = typeof lang === 'string' ? speechLang(lang) : undefined;
  if (language === undefined) return `unknown --lang ${String(lang)}`;
  if (out !== undefined && (typeof out !== 'string' || out === '')) return '--out needs a folder';
  return {
    files,
    merge: isOn(values.merge),
    format: format as CliFormat,
    language,
    summary: isOn(values.summary),
    chapters: isOn(values.chapters),
    translate: isOn(values.translate),
    exportAudio: isOn(values['export-audio']),
    out: out ?? null,
  };
};

/** What is wrong with a job before anything runs, by the names of its files alone; null when nothing is. */
export const checkJob = (job: CliJob): string | null => {
  const kinds = job.files.map((file) => kindOf(file));
  const unknown = kinds.indexOf(null);
  if (unknown >= 0) return `not a file MagScribe takes: ${job.files[unknown]}`;
  const [kind] = kinds;
  if (kind !== 'media' && job.files.length > 1) return 'subtitles and text open one at a time, without other files';
  if (kind !== 'media' && job.exportAudio) return '--export-audio needs video or audio';
  const timed = job.format === 'srt' || job.format === 'timed' || job.chapters || job.translate;
  if (kind === 'text' && timed) return 'a text file has no timings: srt, timed, --chapters and --translate need them';
  if (job.chapters && job.files.length > 1 && !job.merge) return '--chapters needs one file, or --merge';
  if (job.out === null && job.exportAudio) return '--export-audio writes files: give -o <dir>';
  if (job.out === null && job.format !== 'json' && (job.summary || job.chapters || job.translate)) {
    return 'several results do not fit stdout: give -o <dir>, or --format json';
  }
  return null;
};

const withNewline = (text: string): string => (text.endsWith('\n') ? text : `${text}\n`);

/** The transcript in the format asked for, always ending in a newline; json carries every result. */
export const renderOutput = (format: CliFormat, result: CliResult): string => {
  if (format === 'json') return `${JSON.stringify(result, null, 2)}\n`;
  return withNewline(format === 'srt' ? result.srt : format === 'timed' ? toTimedText(result.segments) : result.text);
};

const TRANSCRIPT_NAME: Record<CliFormat, (stem: string) => string> = {
  txt: (stem) => `${stem}.txt`,
  srt: (stem) => `${stem}.srt`,
  timed: (stem) => `${stem}.timed.txt`,
  json: (stem) => `${stem}.json`,
};

/** Every file a finished job writes into its folder: named after the first file, the audio after each of its own. */
export const outputFiles = (job: CliJob, result: CliResult): { name: string; text: string }[] => {
  const stem = stemOf(job.files[0]);
  return [
    { name: TRANSCRIPT_NAME[job.format](stem), text: renderOutput(job.format, result) },
    ...(result.summary === undefined ? [] : [{ name: `${stem}.summary.txt`, text: withNewline(result.summary) }]),
    ...(result.chapters === undefined ? [] : [{ name: `${stem}.chapters.txt`, text: withNewline(result.chapters) }]),
    ...Object.entries(result.translations ?? {}).map(([code, srt]) => ({ name: `${stem}.${code}.srt`, text: srt })),
  ];
};

/** The names `outputFiles` and the audio will take that are known before the run: checked for clashes up front. */
export const plannedNames = (job: CliJob): string[] => {
  const stem = stemOf(job.files[0]);
  return [
    TRANSCRIPT_NAME[job.format](stem),
    ...(job.summary ? [`${stem}.summary.txt`] : []),
    ...(job.chapters ? [`${stem}.chapters.txt`] : []),
    ...(job.exportAudio ? job.files.map((file) => `${stemOf(file)}.ogg`) : []),
  ];
};

/**
 * Whether a value that crossed the bridge is a result: the run's three fields and the optional rest. A language code
 * becomes part of a file name, so only the codes the app offers pass.
 */
export const isCliResult = (value: unknown): value is CliResult => {
  if (typeof value !== 'object' || value === null) return false;
  const { text, segments, srt, summary, chapters, translations, failed } = value as Record<string, unknown>;
  const optional = (field: unknown): boolean => field === undefined || typeof field === 'string';
  const map = (field: unknown): boolean =>
    field === undefined
    || (typeof field === 'object'
      && field !== null
      && Object.entries(field).every(([code, each]) => TRANSLATE_LANGS.includes(code) && typeof each === 'string'));
  return (
    typeof text === 'string'
    && typeof srt === 'string'
    && Array.isArray(segments)
    && segments.every(isSegment)
    && optional(summary)
    && optional(chapters)
    && map(translations)
    && map(failed)
  );
};
