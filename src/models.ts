/**
 * The local models the window offers. All three run through transcribe.cpp (see local.ts) from one GGUF file
 * each, downloaded on the person's word into the app's data folder.
 *
 * - Parakeet Ultra — Moondream's post-trained NVIDIA Parakeet-TDT v3: the most accurate in Ukrainian on FLEURS
 *   and several times faster than Whisper on a processor, but weaker on English words inside Ukrainian speech.
 *   A machine without a graphics card starts here.
 * - Whisper large-v3-turbo — the default on a graphics card, where it is the fastest of the three.
 * - Whisper large-v3 — all 32 decoder layers instead of turbo's 4: slower, more accurate.
 *
 * Measured on one Ukrainian lecture (10 minutes, Q8_0): on an RTX 4060 Ti turbo took 10 s and Parakeet 31 s; on
 * the processor alone 308 s and 71 s.
 *
 * Every file is pinned to a commit of its repository and checked against its sha256 after the download, so what
 * runs is exactly what was measured. No node, React or electron imports: main and the window both read this.
 */
import type { BackendInfo } from 'transcribe-cpp';

export type ModelId = 'parakeet' | 'turbo' | 'large';

export const MODEL_IDS: readonly ModelId[] = ['parakeet', 'turbo', 'large'];

export type Model = { name: string; repo: string; revision: string; file: string; bytes: number; sha256: string };

/** Q8_0 everywhere: transcribe.cpp measures it at the full-precision word error rate. Sizes and hashes from the Hub. */
export const MODELS: Record<ModelId, Model> = {
  parakeet: {
    name: 'Parakeet Ultra',
    repo: 'handy-computer/parakeet-ultra-gguf',
    revision: 'a1539be1b849ea7463b88343e5277b373d0c4ea9',
    file: 'parakeet-ultra-Q8_0.gguf',
    bytes: 740_363_168,
    sha256: '007a59761e9258779f189df396b50d12b83bb5b79e66df4b955c230d2f2a0a59',
  },
  turbo: {
    name: 'Whisper large-v3-turbo',
    repo: 'handy-computer/whisper-large-v3-turbo-gguf',
    revision: '18ada752005f5fddef499256f9a458d0b37a203a',
    file: 'whisper-large-v3-turbo-Q8_0.gguf',
    bytes: 886_381_728,
    sha256: '257aa7ec9121c22c167d5e2c49e3e76b4ba0e6e27ebc13074eba0a80f8190220',
  },
  large: {
    name: 'Whisper large-v3',
    repo: 'handy-computer/whisper-large-v3-gguf',
    revision: '274ad1d1cf680b7ee53cc70f78461394cd3a344b',
    file: 'whisper-large-v3-Q8_0.gguf',
    bytes: 1_668_741_440,
    sha256: '2fa1a5f179f8a511a53e2108db270aa4af3ce08cd976af4180e2854666bb4ba3',
  },
};

/**
 * Who speaks when: NVIDIA's Streaming Sortformer, up to four voices, run over the whole recording after the
 * transcription. Downloaded the first time «Спікери» is on.
 */
export const SPEAKER_MODEL: Model = {
  name: 'Sortformer',
  repo: 'handy-computer/diar_streaming_sortformer_4spk-v2.1-gguf',
  revision: '60ebab3ef7cae9869be0abcde13360347e96ba03',
  file: 'diar_streaming_sortformer_4spk-v2.1-Q8_0.gguf',
  bytes: 139_310_336,
  sha256: 'a5dacdc650790266c7a362e54e6bf51952015487edaa606c4e11632bc32442a9',
};

export const modelUrl = ({ repo, revision, file }: Model): string =>
  `https://huggingface.co/${repo}/resolve/${revision}/${file}`;

/**
 * Where a machine starts. A discrete card runs turbo fastest; without one — the processor, or an integrated
 * card, where Handy measured Parakeet at 23× realtime against turbo's 3× — Parakeet.
 */
export const recommendedModel = (gpu: boolean): ModelId => (gpu ? 'turbo' : 'parakeet');

/**
 * `ready` — the whole file is on disk. `stale` — part of a download that was stopped; the next one continues it.
 * `none` — nothing at all.
 */
export type ModelState = 'none' | 'stale' | 'ready';

type Device = Pick<BackendInfo, 'deviceType' | 'kind' | 'description'>;

const BACKENDS: Record<string, string> = { vulkan: 'Vulkan', metal: 'Metal', cuda: 'CUDA', rocm: 'ROCm' };
const VENDORS: [RegExp, string][] = [
  [/nvidia/i, 'NVIDIA'],
  [/amd|radeon/i, 'AMD'],
  [/intel/i, 'Intel'],
  [/apple/i, 'Apple'],
];

/**
 * What the status line says the model runs on: `Vulkan · NVIDIA GPU`, or `CPU`. Processor or card is all it is
 * for, and the window ends up in screen recordings: the exact model of the hardware stays out of it.
 */
export const deviceLabel = ({ deviceType, kind, description }: Device): string => {
  if (deviceType === 'cpu') return 'CPU';
  const vendor = VENDORS.find(([pattern]) => pattern.test(description))?.[1];
  return `${BACKENDS[kind] ?? kind} · ${vendor ? `${vendor} ` : ''}GPU`;
};
