import { languageName } from './i18n.ts';

/** One timestamped piece of speech — a subtitle line, and the unit the chapter prompt reads. */
export type Segment = { start: number; end: number; text: string };

/** A line as a reply may send it: either timestamp can be missing, which `toSegments` makes good. */
type Chunk = { timestamp: (number | null)[]; text: string };

/** Whether a value that crossed a boundary is a segment: two finite times and a text. */
export const isSegment = (value: unknown): value is Segment => {
  if (typeof value !== 'object' || value === null) return false;
  const { start, end, text } = value as Record<string, unknown>;
  return Number.isFinite(start) && Number.isFinite(end) && typeof text === 'string';
};

const MIN_SEGMENT_S = 1.2; // what an unclosed last chunk gets, so no subtitle ends before it starts

const pad = (value: number): string => String(value).padStart(2, '0');

/** `00:30` under an hour, `1:10:46` over it — the shape YouTube and Telegram both read as a timecode. */
export const timecode = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  return `${hours > 0 ? `${hours}:` : ''}${pad(Math.floor(whole / 60) % 60)}:${pad(whole % 60)}`;
};

/** `00:00:30,500` — SRT wants two-digit hours and a comma before the milliseconds. */
const srtTime = (seconds: number): string => {
  const clamped = Math.max(0, seconds);
  const whole = Math.floor(clamped);
  const ms = Math.min(999, Math.round((clamped - whole) * 1000)); // capped: 999.6 ms must not become a fourth digit
  return `${pad(Math.floor(whole / 3600))}:${pad(Math.floor(whole / 60) % 60)}:${pad(whole % 60)},${String(ms).padStart(3, '0')}`;
};

/** SubRip, the format YouTube, Premiere and VLC all take. Segments come straight from Whisper's own boundaries. */
export const toSrt = (segments: Segment[]): string =>
  `${segments.map(({ start, end, text }, index) => `${index + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${text}`).join('\n\n')}\n`;

/** A reply's chunks, normalised into segments: no open ends, no empty lines. */
export const toSegments = (chunks: Chunk[]): Segment[] =>
  chunks.flatMap(({ timestamp: [start, end], text }, index): Segment[] => {
    const trimmed = text.trim();
    if (typeof start !== 'number' || trimmed === '') return [];

    const nextStart = chunks[index + 1]?.timestamp[0];
    const stop = typeof end === 'number' ? end : typeof nextStart === 'number' ? nextStart : 0;
    return [{ start, end: stop > start ? stop : start + MIN_SEGMENT_S, text: trimmed }];
  });

const LINE_MAX_S = 6; // how long one subtitle line may stay on screen
const LINE_MAX_CHARS = 80; // two short rows of a subtitle
const PAUSE_S = 1.5; // a silence this long starts a new line

/**
 * Subtitle lines out of single words, for a model whose own segments run to twenty seconds and more (Parakeet):
 * a line ends with its sentence, after a pause, or before it would grow past the limits above.
 */
export const wordsToLines = (words: Segment[]): Segment[] => {
  const lines: Segment[] = [];
  let line: Segment | null = null;
  for (const { start, end, text } of words) {
    const fits =
      line !== null &&
      start - line.end < PAUSE_S &&
      end - line.start <= LINE_MAX_S &&
      line.text.length + 1 + text.length <= LINE_MAX_CHARS;
    if (line !== null && fits) {
      line = { start: line.start, end, text: `${line.text} ${text}` };
    } else {
      if (line !== null) lines.push(line);
      line = { start, end, text };
    }
    if (/[.!?…]$/.test(text)) {
      lines.push(line);
      line = null;
    }
  }
  if (line !== null) lines.push(line);
  return lines;
};

/** `00:01:23.45` → seconds. The shape ffmpeg prints in its `Duration:` banner. */
export const parseClock = (clock: string): number => {
  const [hours, minutes, seconds] = clock.split(':').map(Number);
  return hours * 3600 + minutes * 60 + seconds;
};

/**
 * How many chapters the model's answer holds. Only a line that starts with a timecode is a chapter: a preamble or
 * an empty numbering would otherwise be counted as one.
 */
export const countChapters = (text: string): number =>
  text.split('\n').filter((line) => /^\s*\d{1,2}:\d\d/.test(line)).length;

/** What the chapter prompt reads: one `[timecode] речення` per line. */
export const toTimedText = (segments: Segment[]): string =>
  segments.map(({ start, text }) => `[${timecode(start)}] ${text}`).join('\n');

// What stands between two blocks of an .srt or a .vtt: an empty line, maybe with spaces on it.
const BLOCK_BREAK = /\r?\n[ \t]*\r?\n/;

// `00:01:02,500` in an .srt, `00:01:02.500` or just `01:02.500` in a WebVTT file.
const CUE_TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/;

const seconds = (hours = '0', minutes: string, secs: string, fraction: string): number =>
  Number(hours) * 3600 + Number(minutes) * 60 + Number(secs) + Number(fraction.padEnd(3, '0')) / 1000;

/**
 * An .srt or .vtt file as segments. A block without a timing line (the WEBVTT header, a NOTE) is skipped, and so
 * is markup inside a cue (`<i>`, WebVTT's word timings): the segments feed the plain text and a fresh .srt.
 */
export const fromSubtitles = (file: string): Segment[] =>
  file.split(BLOCK_BREAK).flatMap((block): Segment[] => {
    const lines = block.trim().split(/\r?\n/);
    const at = lines.findIndex((line) => CUE_TIME.test(line));
    const match = at === -1 ? null : CUE_TIME.exec(lines[at]);
    if (match === null) return [];
    const text = lines.slice(at + 1).join(' ').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (text === '') return [];
    const [, h1, m1, s1, f1, h2, m2, s2, f2] = match;
    return [{ start: seconds(h1, m1, s1, f1), end: seconds(h2, m2, s2, f2), text }];
  });

/** One block of an .srt: its number and timing lines as they stand, and the text under them on one line. */
export type Cue = { head: string; text: string };

/**
 * The .srt as it stands in the panel, edits included, which is why a translation starts here rather than from the
 * segments: a name fixed by hand must reach every language.
 */
export const srtCues = (srt: string): Cue[] =>
  srt
    .split(BLOCK_BREAK)
    .map((block) => block.trim())
    .filter((block) => block !== '')
    .map((block) => {
      const lines = block.split(/\r?\n/);
      return { head: lines.slice(0, 2).join('\n'), text: lines.slice(2).join(' ').trim() };
    });

/** What the translation prompt reads: `N. text`, one cue per line. */
export const numberedLines = (cues: Cue[]): string => cues.map(({ text }, index) => `${index + 1}. ${text}`).join('\n');

/**
 * The model's answer back as one text per cue, or null unless it holds every number from 1 to `count` and no
 * other: a line lost or merged would shift every subtitle after it onto the wrong timing.
 */
export const fromNumbered = (reply: string, count: number): string[] | null => {
  const texts = new Map<number, string>();
  for (const line of reply.split('\n')) {
    const match = /^\s*(\d+)[.)]\s*(.*)$/.exec(line);
    if (match) texts.set(Number(match[1]), match[2].trim());
  }
  const ordered = Array.from({ length: count }, (_, index) => texts.get(index + 1));
  return texts.size === count && ordered.every((text) => text !== undefined) ? (ordered as string[]) : null;
};

/** The same cues, the same timings, other words. */
export const withTexts = (cues: Cue[], texts: string[]): string =>
  `${cues.map(({ head }, index) => `${head}\n${texts[index]}`).join('\n\n')}\n`;

/** What goes between the files of one run: a Markdown rule, in the text and in the .srt alike. */
const SEPARATOR = '-----';
// A line of dashes as a block of its own, the way `joinParts` writes it: a blank line before, and one after (left to
// the next part, so two rules in a row both match). A dashes line inside a cue is that cue's text.
const SEPARATOR_LINE = /\r?\n[ \t]*\r?\n[ \t]*-{3,}[ \t]*(?=\r?\n[ \t]*\r?\n)/;

/** One text out of the parts of a run, a rule between each two; one part comes back as it was, trimmed. */
export const joinParts = (parts: string[]): string => parts.map((part) => part.trim()).join(`\n\n${SEPARATOR}\n\n`);

/** The parts back out of a joined text or .srt: whatever a rule divides. */
export const splitParts = (text: string): string[] => text.split(SEPARATOR_LINE);

/** Whether the .srt holds more than one file: its timings start over after every rule. */
export const hasParts = (text: string): boolean => SEPARATOR_LINE.test(text);

/** One file of an .srt: the name that stands above its cues, empty when none does, and the cues. */
export type SrtPart = { name: string; cues: Cue[] };

/** A file's name above what came out of it: the first thing under the rule. */
const titled = (name: string, body: string): string => (name === '' ? body : `${name}\n\n${body.trim()}`.trim());

/** The name `titled` put above the cues: a first block of one line, where a cue has its timing on the second. */
const splitName = (part: string): { name: string; body: string } => {
  const text = part.trim();
  const [first] = text.split(BLOCK_BREAK);
  return /\r?\n/.test(first) ? { name: '', body: text } : { name: first, body: text.slice(first.length) };
};

/** Every file of an .srt; one part for a single file. A file with no speech stays a part with no cues. */
export const srtParts = (srt: string): SrtPart[] =>
  splitParts(srt).map((part) => {
    const { name, body } = splitName(part);
    return { name, cues: srtCues(body) };
  });

/** The cues of an .srt over every part: neither the rule between two files nor a file's name is a cue. */
export const countCues = (srt: string): number => srtParts(srt).flatMap(({ cues }) => cues).length;

/** `withTexts` over every part: the texts run on across the parts, and the rules and the names are put back. */
export const withPartTexts = (parts: SrtPart[], texts: string[]): string => {
  let at = 0;
  return `${joinParts(
    parts.map(({ name, cues }) => titled(name, withTexts(cues, texts.slice(at, (at += cues.length))))),
  )}\n`;
};

/**
 * The segments of several files as one recording: each file's timings move on by how long the files before it run,
 * so the subtitles of the second start where the first one ends.
 */
export const mergeParts = (parts: { segments: Segment[]; duration: number }[]): Segment[] => {
  let offset = 0;
  return parts.flatMap(({ segments, duration }) => {
    const at = offset;
    offset += duration;
    return segments.map((segment) => ({ ...segment, start: segment.start + at, end: segment.end + at }));
  });
};

// Cues in one translation request: about ten minutes of speech, a reply well inside any model's output limit.
const TRANSLATE_BATCH = 200;

/**
 * The .srt of `parts` in another language. `ask` gets the numbered texts of at most `TRANSLATE_BATCH` cues, each
 * request numbered from 1 on its own — a long .srt in one would outrun the model's output limit and come back cut
 * short — and answers with the model's reply. The timings are put back by number, so the model cannot move them, and
 * the cues of several files run on across their rules, which go back where they stood. Null when a reply lost or
 * merged a line.
 */
export const translateSrt = async (
  parts: SrtPart[],
  ask: (lines: string) => Promise<string>,
): Promise<string | null> => {
  const cues = parts.flatMap((part) => part.cues);
  const texts: string[] = [];
  for (let at = 0; at < cues.length; at += TRANSLATE_BATCH) {
    const batch = cues.slice(at, at + TRANSLATE_BATCH);
    const translated = fromNumbered(await ask(numberedLines(batch)), batch.length);
    if (translated === null) return null;
    texts.push(...translated);
  }
  return withPartTexts(parts, texts);
};

// Languages translated at once. Each goes on its own, so one failure costs one language; more at once
// would only run into the API's rate limits or load the machine with CLI processes.
export const TRANSLATE_AT_ONCE = 3;

/** `translateSrt` into one language: every request opens with the language it is for. */
export const translateInto = (
  parts: SrtPart[],
  code: string,
  run: (input: string) => Promise<string>,
): Promise<string | null> => {
  const target = `Target language: ${languageName(code, 'en')} (${code})`;
  return translateSrt(parts, (lines) => run(`${target}\n\n${lines}`));
};

/**
 * One finished file of a run: its text, its timings from its own zero, and how long the file runs. `name` stands
 * above the file's text and cues where several files share one text; without it nothing does.
 */
export type Part = { name?: string; text: string; segments: Segment[]; duration: number };

/** A stretch of one voice, from the speaker model: `speaker` counts from 1. */
export type Turn = { start: number; end: number; speaker: number };

/** The voice that talks longest inside a line, or 0 when none does. */
const speakerOf = (line: Segment, turns: Turn[]): number => {
  let speaker = 0;
  let most = 0;
  for (const turn of turns) {
    const overlap = Math.min(turn.end, line.end) - Math.max(turn.start, line.start);
    if (overlap > most) [speaker, most] = [turn.speaker, overlap];
  }
  return speaker;
};

/**
 * A file's text and lines with the speakers named where the voice changes: «Спікер 1: …», a paragraph each, the
 * numbers in the order the voices come in. A line nobody's turn covers stays with the voice before it. One voice, or
 * no lines, leaves the file as it was.
 */
export const withSpeakers = <T extends Pick<Part, 'text' | 'segments'>>(
  file: T,
  turns: Turn[],
  name: (n: number) => string,
): T => {
  if (file.segments.length === 0 || new Set(turns.map(({ speaker }) => speaker)).size < 2) return file;
  const numbers = new Map<number, number>();
  const paragraphs: string[] = [];
  let current = -1;
  const segments = file.segments.map((segment) => {
    const speaker = speakerOf(segment, turns) || Math.max(current, 0);
    if (speaker === current) {
      paragraphs[paragraphs.length - 1] += ` ${segment.text}`;
      return segment;
    }
    current = speaker;
    if (speaker > 0 && !numbers.has(speaker)) numbers.set(speaker, numbers.size + 1);
    const text = speaker > 0 ? `${name(numbers.get(speaker) ?? 0)}: ${segment.text}` : segment.text;
    paragraphs.push(text);
    return { ...segment, text };
  });
  return { ...file, text: paragraphs.join('\n\n'), segments };
};

/** A whole run as one result: the text, the segments and the .srt. */
export type Run = { text: string; segments: Segment[]; srt: string };

/**
 * The text of a run's files. Merged, they are paragraphs of one recording and a file with no speech leaves no gap;
 * apart, a rule stands between each two and the file's name opens each, and an empty file stays a part of its own, so
 * the parts keep their count.
 */
export const runText = (parts: Pick<Part, 'name' | 'text'>[], merged: boolean): string =>
  merged
    ? parts
        .map(({ text }) => text.trim())
        .filter((text) => text !== '')
        .join('\n\n')
    : joinParts(parts.map(({ name = '', text }) => titled(name, text)));

/**
 * A run's files as one result: the text, the segments and the .srt. Merged, the timings run on across the files and
 * the .srt is one; apart, each file keeps its own timings and the .srt has the rules and the names, like the text.
 */
export const assembleRun = (parts: Part[], merged: boolean): Run => {
  const segments = merged ? mergeParts(parts) : parts.flatMap((part) => part.segments);
  const srt = merged ? toSrt(segments) : `${joinParts(parts.map(({ name = '', segments: own }) => titled(name, toSrt(own))))}\n`;
  return { text: runText(parts, merged), segments, srt };
};

/**
 * An opened .srt/.vtt or .txt/.md as a run: no engine, the file is the result. Subtitles become a clean .srt (a .vtt
 * included), and those of several files, as a run without «merge» saves them, come back apart at their rules. A text
 * has no timings. Null when the file is not UTF-8 — a cp1251 .srt would otherwise open as mojibake.
 */
export const documentRun = (bytes: Uint8Array, kind: 'subtitles' | 'text'): Run | null => {
  let content: string;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  if (kind === 'text') return { text: content.trim(), segments: [], srt: '' };
  // A name counts only between rules: a single file's first line without a timing is a header (WEBVTT), not a name.
  const several = hasParts(content);
  const parts = splitParts(content).map((part) => {
    const segments = fromSubtitles(part);
    const text = segments.map((cue) => cue.text).join(' ');
    return { name: several ? splitName(part).name : '', text, segments, duration: 0 };
  });
  return assembleRun(parts, false);
};
