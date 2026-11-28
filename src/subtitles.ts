/** One timestamped piece of speech — a subtitle line, and the unit the chapter prompt reads. */
export type Segment = { start: number; end: number; text: string };

/**
 * A pair of timestamps as the tokenizer leaves it. It types them as two numbers, but it really leaves the end
 * (sometimes both ends) null on a chunk it never closed — hence the wider type here.
 */
export type Chunk = { timestamp: (number | null)[]; text: string };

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

/** Whisper's own chunks, normalised into segments: no open ends, no empty lines. */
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

/** What the chapter prompt reads: one `[timecode] речення` per line. */
export const toTimedText = (segments: Segment[]): string =>
  segments.map(({ start, text }) => `[${timecode(start)}] ${text}`).join('\n');

// `00:01:02,500` in an .srt, `00:01:02.500` or just `01:02.500` in a WebVTT file.
const CUE_TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/;

const seconds = (hours = '0', minutes: string, secs: string, fraction: string): number =>
  Number(hours) * 3600 + Number(minutes) * 60 + Number(secs) + Number(fraction.padEnd(3, '0')) / 1000;

/**
 * An .srt or .vtt file as segments. A block without a timing line (the WEBVTT header, a NOTE) is skipped, and so
 * is markup inside a cue (`<i>`, WebVTT's word timings): the segments feed the plain text and a fresh .srt.
 */
export const fromSubtitles = (file: string): Segment[] =>
  file.split(/\r?\n[ \t]*\r?\n/).flatMap((block): Segment[] => {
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
    .split(/\r?\n[ \t]*\r?\n/)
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
export const SEPARATOR = '-----';
// A line of dashes as a block of its own, the way `joinParts` writes it: a blank line before, and one after (left to
// the next part, so two rules in a row both match). A dashes line inside a cue is that cue's text.
const SEPARATOR_LINE = /\r?\n[ \t]*\r?\n[ \t]*-{3,}[ \t]*(?=\r?\n[ \t]*\r?\n)/;

/** One text out of the parts of a run, a rule between each two; one part comes back as it was, trimmed. */
export const joinParts = (parts: string[]): string => parts.map((part) => part.trim()).join(`\n\n${SEPARATOR}\n\n`);

/** The parts back out of a joined text or .srt: whatever a rule divides. */
export const splitParts = (text: string): string[] => text.split(SEPARATOR_LINE);

/** Whether the .srt holds more than one file: its timings start over after every rule. */
export const hasParts = (text: string): boolean => SEPARATOR_LINE.test(text);

/** The cues of every part of an .srt; one part for a single file. A file with no speech stays an empty part. */
export const srtParts = (srt: string): Cue[][] => splitParts(srt).map(srtCues);

/** `withTexts` over every part: the texts run on across the parts, and the rules are put back between them. */
export const withPartTexts = (parts: Cue[][], texts: string[]): string => {
  let at = 0;
  return `${joinParts(parts.map((part) => withTexts(part, texts.slice(at, (at += part.length)))))}\n`;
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
