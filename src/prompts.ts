/**
 * The instructions the summary engine gets. They live apart from `summary.ts` because the settings window
 * shows them for editing, and the renderer cannot import a module that pulls in node:child_process.
 *
 * They are written in English on purpose: the interface speaks more than one language, and the answer must follow
 * the recording, not the instruction. Hence the rule about the source language in the summary and the chapters —
 * keep it in any edit.
 */

/** The three things the model does for us; `ai:run` takes nothing else. */
export const AI_TASKS = ['summary', 'chapters', 'translate'] as const;
export type AiTask = (typeof AI_TASKS)[number];

const SUMMARY_PROMPT = [
  'Below is a transcript of a video or an audio recording.',
  'Summarise it in the language the transcript itself is written in — never in the language of these instructions.',
  '',
  'Shape of the answer:',
  '1. One sentence on what this is about as a whole.',
  '2. The key points as a list — substance only, no filler.',
  '3. If the text holds agreements, tasks or next steps, add them as a separate list under a short heading of',
  '   its own, written in the same language as the rest.',
  '',
  'Lists and paragraphs only: no tables and no checkboxes — the window renders neither.',
  'Rely on the text alone and invent nothing. No preamble such as "here is the summary".',
].join('\n');

// The transcript arrives as `[timecode] sentence` lines, one per subtitle.
const CHAPTERS_PROMPT = [
  'Below is a transcript of a video where every line starts with a timecode.',
  'Turn it into a list of chapters: one line each, formatted "00:00 - Title".',
  'Write the titles in the language the transcript itself is written in — never in the language of these',
  'instructions.',
  '',
  'Rules:',
  '- One chapter per real change of subject, on average one every 3 to 30 minutes. Chapters are signposts, not',
  '  an outline of every paragraph: when in doubt, make fewer of them.',
  '- Keep a title short, under 70 characters, with no full stop at the end — it has to fit on one line of a',
  '  chat message.',
  '- Take the timecode from the line where the subject starts, and keep the format used in the transcript.',
  '- The first chapter is always 00:00 — without it YouTube shows no chapters at all.',
  '- Chapters in ascending order of timecode, no repeats.',
  '',
  'Rely on the text alone and invent nothing. Output nothing but the list itself: no preamble, no explanations.',
].join('\n');

// The subtitles arrive as `N. text` lines under a first line that names the language; the window puts the
// timings back by number, so the numbering is the one thing the answer must not change.
const TRANSLATE_PROMPT = [
  'Below are the numbered lines of a video\'s subtitles. The first line names the language to translate them into.',
  'Translate every line into that language.',
  '',
  'Rules:',
  '- Keep the numbering exactly: one output line per input line, with the same number, formatted "N. text".',
  '  Never merge, split, drop or add lines, even where a sentence runs on across several of them.',
  '- Translate the meaning the way subtitles read, short and natural, not word for word.',
  '- Keep names, brands and terms that are not usually translated.',
  '',
  'Output nothing but the numbered lines: no preamble, no explanations.',
].join('\n');

export type Prompts = Record<AiTask, string>;

/** The built-in instructions: what the settings window starts from and what main falls back to. */
export const DEFAULT_PROMPTS: Prompts = {
  summary: SUMMARY_PROMPT,
  chapters: CHAPTERS_PROMPT,
  translate: TRANSLATE_PROMPT,
};

/** Where an edited prompt is kept. What the settings window calls it lives in i18n.ts, keyed by the same task. */
export const PROMPT_FIELDS: { task: AiTask; key: string }[] = [
  { task: 'summary', key: 'prompt.summary' },
  { task: 'chapters', key: 'prompt.chapters' },
  { task: 'translate', key: 'prompt.translate' },
];

// A prompt longer than this is a mistake, not a prompt; main refuses it and falls back to the default.
export const MAX_PROMPT = 8000;
