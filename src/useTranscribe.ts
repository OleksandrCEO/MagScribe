import { useRef } from 'react';
import { API_CHUNK_S, LOCAL_CHUNK_S, SAMPLE_RATE, splitAtSilence } from '@/pcm';
import type { Segment } from '@/subtitles';

/** What a finished run hands back — the same shape whichever engine produced it. */
export type Transcription = { text: string; segments: Segment[] };

/** What a run reports on its way. `covered` is how far into the audio the text reaches, in seconds. */
export type RunHandlers = {
  onProgress: (percent: number, covered: number) => void;
  onPartial: (text: string) => void;
};

// null lets the model find the language itself, per piece.
export type Language = 'uk' | 'en' | null;

/** Where a piece goes, how to stop it there, and how long a piece may be. */
const engine = (local: boolean) =>
  local
    ? { send: window.api.transcribeLocal, stop: window.api.stopLocal, seconds: LOCAL_CHUNK_S }
    : { send: window.api.transcribeChunk, stop: window.api.cancelAi, seconds: API_CHUNK_S };

/**
 * A transcription, whichever engine does it: the recording is cut at pauses into pieces, main runs each one —
 * on the local model, or as one request to the API — and their timestamps are moved to where the piece starts.
 * Progress counts finished pieces, and `covered` is where the last one ended, so a stopped run resumes there. No
 * React here: the command line runs it too. `stopped` is asked after every piece; null means it said yes.
 */
export const transcribeInPieces = async (
  local: boolean,
  audio: Float32Array,
  language: Language,
  { onProgress, onPartial }: RunHandlers,
  stopped: () => boolean = () => false,
): Promise<Transcription | null> => {
  const { send, seconds } = engine(local);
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

/** `transcribeInPieces` for the window, with a stop: the piece in flight is dropped and no further one is sent. */
export function useTranscribe() {
  const stopped = useRef(false);

  const transcribe = (local: boolean, audio: Float32Array, language: Language, handlers: RunHandlers) => {
    stopped.current = false;
    return transcribeInPieces(local, audio, language, handlers, () => stopped.current);
  };

  const stop = (local: boolean): void => {
    stopped.current = true;
    engine(local).stop();
  };

  return { transcribe, stop };
}
