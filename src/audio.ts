import { spawn } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { Decoded, ExportedAudio } from './ipc';
import { t } from './i18n';
import { BYTES_PER_SECOND, fitsInMemory, memoryBudget, SAMPLE_RATE } from './pcm';
import { parseClock } from './subtitles';
import { findOnPath } from './executables';

/*
 * The system's ffmpeg, looked up on PATH.
 *
 * We deliberately do not ship a binary: the prebuilt static builds are GPLv3 (their x264/x265 encoders force
 * it), and conveying one would oblige us to publish matching sources for ffmpeg and every library linked into
 * it — for capability this app never uses. It only decodes to raw PCM and encodes Opus. The distro's own copy
 * is the user's own copy, so nothing is conveyed and nothing is owed.
 */
let ffmpegPath: string | null | undefined; // undefined: PATH not searched yet

/** Absolute path to ffmpeg, or null when the system has none. Re-checked after a failed lookup, so the user
 *  can install ffmpeg and carry on without restarting the app. */
export const ffmpegBinary = (): string | null => {
  if (ffmpegPath === undefined || ffmpegPath === null) ffmpegPath = findOnPath('ffmpeg');
  return ffmpegPath;
};

type OnProgress = (percent: number) => void;

// The window never starts two conversions at once, so one handle is all it takes to stop the current run.
let running: ReturnType<typeof spawn> | null = null;

/** Kills the ffmpeg behind an extract or an export; the pending promise then rejects on its own. */
export const cancelFfmpeg = (): void => {
  running?.kill('SIGKILL');
};

type FfmpegHooks = {
  onProgress?: OnProgress;
  // Returning a message aborts the run with it, as `onDuration` below does.
  onData?: (chunk: Buffer) => string | null | void;
  skip?: number; // seconds seeked past before decoding, so the percentage counts what is left and not the whole file
  // Called once, as soon as ffmpeg prints the length of the input. Returning a message aborts the run with it:
  // this is where a decode too big for the machine is turned down, before any of it is in memory.
  onDuration?: (seconds: number) => string | null;
  input?: Uint8Array; // written to stdin, for `-i pipe:0`
};

/**
 * Runs ffmpeg to completion; stdout goes to `onData`, a non-zero exit becomes an error carrying stderr's tail.
 *
 * Progress rides on stderr: the input banner carries `Duration:` and `-progress pipe:2` adds `out_time_us=` lines
 * every half second, which together make a percentage. `-nostats` keeps the human-readable ticker out of it.
 */
const runFfmpeg = (
  args: string[],
  { onProgress, onData, skip = 0, onDuration, input }: FfmpegHooks = {},
): Promise<void> =>
  new Promise((resolve, reject) => {
    const binary = ffmpegBinary();
    if (binary === null) {
      reject(new Error(t().error.ffmpegMissing));
      return;
    }
    // One conversion at a time: `running` is a single handle, and a second run would leave the first one
    // unkillable. The window already prevents this; main does not take the window's word for it.
    if (running !== null) {
      reject(new Error(t().error.ffmpegBusy));
      return;
    }

    const ffmpeg = spawn(binary, ['-hide_banner', '-loglevel', 'info', '-nostats', '-progress', 'pipe:2', ...args]);
    running = ffmpeg;
    let errorOutput = '';
    let pendingLine = '';
    let duration = 0;

    // Either hook may turn the run down: ffmpeg is killed (`close` clears the slot), rejecting twice is a no-op.
    const refuse = (refusal: string | null | void): boolean => {
      if (!refusal) return false;
      ffmpeg.kill();
      reject(new Error(refusal));
      return true;
    };
    ffmpeg.stdout.on('data', (chunk: Buffer) => refuse(onData?.(chunk)));
    // An ffmpeg that dies mid-input breaks the pipe; `close` below reports why, the EPIPE itself must not throw.
    ffmpeg.stdin.on('error', () => undefined);
    if (input) ffmpeg.stdin.end(input);
    ffmpeg.stderr.on('data', (chunk: Buffer) => {
      const lines = (pendingLine + chunk.toString()).split('\n');
      pendingLine = lines.pop() ?? '';
      for (const line of lines) {
        const clock = /^\s*Duration: (\d+:\d\d:\d\d\.\d+)/.exec(line);
        const time = /^out_time_us=(\d+)/.exec(line);
        if (clock) {
          duration = parseClock(clock[1]);
          if (refuse(onDuration?.(duration))) return;
        }
        else if (time) {
          const span = duration - skip;
          onProgress?.(span > 0 ? Math.min(100, Number(time[1]) / 1e6 / span * 100) : 0);
        }
        else if (!/^\w+=/.test(line)) errorOutput = `${errorOutput}${line}\n`.slice(-2000); // keep the tail
      }
    });

    ffmpeg.on('error', (error) => {
      running = null; // a failed spawn must not leave the slot occupied forever
      reject(error); // binary missing or not executable
    });
    ffmpeg.on('close', (code) => {
      running = null;
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg failed with code ${code}: ${errorOutput.trim() || 'no error output'}`));
    });
  });

const gb = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1);

/**
 * Decodes the audio track of any media file ffmpeg can read into 16 kHz mono samples.
 *
 * ffmpeg writes raw `f32le` to stdout — the exact byte layout of a Float32Array, i.e. WAV without the
 * 44-byte header we would have to strip again anyway.
 */
export const extractAudio = async (filePath: string, onProgress?: OnProgress, from = 0): Promise<Decoded> => {
  let duration = 0; // the container's own length, as ffmpeg's banner gives it
  const budget = memoryBudget(process.platform, os.freemem(), os.totalmem());
  const refusal = (seconds: number): string | null =>
    fitsInMemory(seconds, budget) ? null : t().error.tooLongForMemory(gb(seconds * BYTES_PER_SECOND * 2), gb(budget));
  let decoded = 0; // bytes so far: a stream without a `Duration:` (MediaRecorder's webm) is measured as it comes
  // ponytail: the whole track is buffered in RAM (~230 MB per hour); stream it to disk if long files start to hurt
  const chunks: Buffer[] = [];
  // -vn: video streams would only slow the decode down. -ss ahead of -i seeks on the input, which is the fast one,
  // and is how a resumed run decodes only the part it still needs.
  // -protocol_whitelist file: a hostile playlist (.m3u8, concat) could otherwise make ffmpeg read other local
  // files or go out to the network, and their audio would land in the transcript.
  await runFfmpeg(
    ['-protocol_whitelist', 'file', ...(from > 0 ? ['-ss', String(from)] : []), '-i', filePath, '-vn', '-ac', '1',
      '-ar', String(SAMPLE_RATE), '-f', 'f32le', 'pipe:1'],
    {
      onProgress,
      onData: (chunk) => {
        chunks.push(chunk);
        decoded += chunk.length;
        return refusal(decoded / BYTES_PER_SECOND);
      },
      skip: from,
      // ffmpeg reports the length of the whole file even when seeking past part of it, so a resumed run is
      // measured by what is actually left to decode.
      onDuration: (seconds) => {
        duration = seconds;
        return refusal(Math.max(0, seconds - from));
      },
    },
  );

  const pcm = Buffer.concat(chunks);
  const samples = Math.floor(pcm.length / Float32Array.BYTES_PER_ELEMENT);
  if (samples === 0) throw new Error(t().error.noAudioTrack);

  // Buffer.concat may hand back a view into a larger pool, so respect byteOffset instead of assuming 0.
  // Without a `Duration:` line the decoded sound is the best measure there is.
  return {
    samples: new Float32Array(pcm.buffer, pcm.byteOffset, samples),
    duration: duration || samples / SAMPLE_RATE,
  };
};

// What mkdtemp names the export folder, and what the cleanup looks for: narrow enough to miss anything else of
// ours in temp (a `magscribe-result` link from a Nix build).
export const EXPORT_PREFIX = 'magscribe-export-';

// Only one exported track lives at a time: a new export or quitting removes the previous one from temp.
let lastExport: string | null = null;

export const discardExport = (): void => {
  if (lastExport === null) return;
  try {
    // The whole private directory, not just the file: mkdtemp made it for this one export.
    fs.rmSync(path.dirname(lastExport), { recursive: true, force: true });
  } catch {
    // runs from will-quit; a temp file we cannot delete is not worth blocking the exit
  }
  lastExport = null;
};

/**
 * A private temporary folder (0700) of this process — an export, a command-line run's profile. Its name carries the
 * process id, so a later sweep can tell whether anyone still uses it. A private directory rather than a predictable
 * name in a world-readable /tmp: the recording is the user's, and ffmpeg's `-y` would follow a symlink put there first.
 */
export const makeTemp = (prefix: string): string =>
  fs.mkdtempSync(path.join(app.getPath('temp'), `${prefix}${process.pid}-`));

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0); // signal 0 sends nothing: it only asks whether the process is there
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'; // there, but someone else's
  }
};

/**
 * Temporary folders of ours that a process left behind, by their prefix: a crash never reaches the way out, and
 * Chromium writes a profile's last files after a command-line run removed its folder. A folder goes once the
 * process named in it is gone; one without a process id (an older version made it) a day after its last change.
 */
export const discardStaleTemp = (prefix: string): void => {
  const temp = app.getPath('temp');
  try {
    for (const entry of fs.readdirSync(temp)) {
      if (!entry.startsWith(prefix)) continue;
      const dir = path.join(temp, entry);
      const stat = fs.lstatSync(dir); // a link is not a folder mkdtemp made, whatever it points at
      const pid = Number(/^(\d+)-/.exec(entry.slice(prefix.length))?.[1]);
      const gone = Number.isInteger(pid) ? !isRunning(pid) : Date.now() - stat.mtimeMs > 24 * 3600_000;
      if (stat.isDirectory() && gone) fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // an unreadable temp folder is not worth an error on startup; the leftovers just stay
  }
};

/** The file `exportAudio` produced last — the only source `audio:save` agrees to copy out. */
export const isExport = (filePath: string): boolean => filePath === lastExport;

/**
 * 16 kHz mono samples as OGG/Opus in memory — a piece of a recording for a transcription API, a tenth of its WAV.
 * ponytail: 24 kbps is ample for speech recognition; raise it if a provider ever complains about quality.
 */
export const encodeOpus = async (samples: Float32Array): Promise<Uint8Array<ArrayBuffer>> => {
  const chunks: Buffer[] = [];
  await runFfmpeg(
    ['-f', 'f32le', '-ar', String(SAMPLE_RATE), '-ac', '1', '-i', 'pipe:0',
      '-c:a', 'libopus', '-b:a', '24k', '-f', 'ogg', 'pipe:1'],
    {
      onData: (chunk) => void chunks.push(chunk),
      input: new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength),
    },
  );
  return Buffer.concat(chunks);
};

/** Re-encodes the audio track to OGG/Opus in the temp folder — the container Telegram plays as a voice message. */
export const exportAudio = async (filePath: string, onProgress?: OnProgress): Promise<ExportedAudio> => {
  discardExport();
  const folder = makeTemp(EXPORT_PREFIX);
  const target = path.join(folder, 'export.ogg');
  try {
    // ponytail: 64 kbps is plenty for speech and passable for music; raise it if the export is meant for listening
    await runFfmpeg(
      ['-protocol_whitelist', 'file', '-y', '-i', filePath, '-vn', '-c:a', 'libopus', '-b:a', '64k', target],
      { onProgress },
    );
  } catch (error) {
    fs.rmSync(folder, { recursive: true, force: true }); // stopped or failed: half a track is nobody's
    throw error;
  }
  lastExport = target;

  const { size } = await fs.promises.stat(target);
  return { path: target, size };
};
