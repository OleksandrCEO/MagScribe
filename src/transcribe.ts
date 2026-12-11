/**
 * A transcription, whichever engine does it: the recording is cut at pauses into pieces, the engine runs each one —
 * the local model, or one request to the API — and their timestamps are moved to where the piece starts. No React
 * and no `window` here: the window and the command line both run it, and `transcribe.test.ts` covers it.
 */
import { API_CHUNK_S, LOCAL_CHUNK_S, SAMPLE_RATE, splitAtSilence } from './pcm.ts';
import type { Transcription } from './ipc';
import type { Segment } from './subtitles';

/** What a run reports on its way. `covered` is how far into the audio the text reaches, in seconds. */
export type RunHandlers = {
  onProgress: (percent: number, covered: number) => void;
  onPartial: (text: string) => void;
};

/**
 * The languages a recording can be named in: the widely spoken ones, Ukrainian and its neighbours first. Bare codes,
 * as both Whisper and the APIs take them; a local model that does not know one detects the language itself.
 */
export const SPEECH_LANGS = [
  'uk', 'en', 'ru', 'pl', 'de', 'fr', 'es', 'it', 'pt', 'tr', 'ar', 'hi', 'zh', 'ja', 'ko',
] as const;

// null lets the model find the language itself, per piece.
export type Language = (typeof SPEECH_LANGS)[number] | null;

/** Where a piece goes, how long a piece may be, and how to drop the one in flight. */
export type PieceEngine = {
  send: (samples: Float32Array, language: Language) => Promise<Transcription>;
  seconds: number;
  stop: () => void;
};

type Bridge = Pick<Window['api'], 'transcribeLocal' | 'stopLocal' | 'transcribeChunk' | 'cancelEngines'>;

/** Either engine over the window's bridge: the local model in main, or the transcription API. */
export const pieceEngine = (api: Bridge, local: boolean): PieceEngine =>
  local
    ? { send: api.transcribeLocal, stop: api.stopLocal, seconds: LOCAL_CHUNK_S }
    : { send: api.transcribeChunk, stop: api.cancelEngines, seconds: API_CHUNK_S };

/**
 * Runs the recording through `engine` piece by piece. Progress counts finished pieces, and `covered` is where the
 * last one ended, so a stopped run resumes there. `stopped` is asked after every piece; null means it said yes. A
 * piece that fails while `stopped` says no is the run's failure and rejects.
 */
export const transcribeInPieces = async (
  { send, seconds }: Pick<PieceEngine, 'send' | 'seconds'>,
  audio: Float32Array,
  language: Language,
  { onProgress, onPartial }: RunHandlers,
  stopped: () => boolean = () => false,
): Promise<Transcription | null> => {
  const pieces = splitAtSilence(audio, seconds);
  const texts: string[] = [];
  const segments: Segment[] = [];
  for (const [index, [start, end]] of pieces.entries()) {
    let piece: Transcription;
    try {
      // slice, not subarray: IPC clones the whole buffer behind a view, i.e. the entire recording every time.
      piece = await send(audio.slice(start, end), language);
    } catch (error) {
      if (stopped()) return null; // the stopped piece, not a failure
      throw error;
    }
    if (stopped()) return null;

    const offset = start / SAMPLE_RATE;
    for (const segment of piece.segments) {
      segments.push({ ...segment, start: segment.start + offset, end: segment.end + offset });
    }
    if (piece.text) texts.push(piece.text);
    onPartial(texts.join(' '));
    onProgress(((index + 1) / pieces.length) * 100, end / SAMPLE_RATE);
  }
  return { text: texts.join(' '), segments };
};
