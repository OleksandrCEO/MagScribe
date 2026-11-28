// The files the app takes, by extension: the open dialog filters on them and the window refuses anything else
// (a drop, a history entry). ffmpeg reads more than this, but a file it cannot read fails only after a click.
// Subtitles and plain text skip the engine: they open straight on the subtitles or the text screen.
// No node, React or electron imports: main and the window both read it.

export const VIDEO_EXTENSIONS = ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'mpg', 'mpeg', 'wmv'];
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'flac', 'ogg', 'opus', 'aac', 'wma'];
export const SUBTITLE_EXTENSIONS = ['srt', 'vtt'];
export const TEXT_EXTENSIONS = ['txt', 'md'];

export type FileKind = 'media' | 'subtitles' | 'text';

/** The extension, lower-cased, without the dot; empty for a name without one. */
export const extensionOf = (name: string): string => /\.([^./\\]+)$/.exec(name)?.[1].toLowerCase() ?? '';

/** What the window does with the file, or null for one it does not take. */
export const kindOf = (name: string): FileKind | null => {
  const extension = extensionOf(name);
  if ([...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS].includes(extension)) return 'media';
  if (SUBTITLE_EXTENSIONS.includes(extension)) return 'subtitles';
  if (TEXT_EXTENSIONS.includes(extension)) return 'text';
  return null;
};

/**
 * A pick sorted the way the window takes it: media to queue for the engine, documents (subtitles, text) that open on
 * their own, and what the app does not take at all. Each keeps the order it was picked in.
 */
type Sorted<T> = { media: T[]; documents: T[]; unsupported: T[] };

export const sortByKind = <T extends { name: string }>(files: T[]): Sorted<T> => {
  const kinds = files.map(({ name }) => kindOf(name));
  return {
    media: files.filter((_, index) => kinds[index] === 'media'),
    documents: files.filter((_, index) => kinds[index] === 'subtitles' || kinds[index] === 'text'),
    unsupported: files.filter((_, index) => kinds[index] === null),
  };
};
