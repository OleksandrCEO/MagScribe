/**
 * The pages the app opens in the browser. Main opens these and nothing else: the window names one by its key,
 * so no address from the renderer ever reaches `shell.openExternal`. No node, React or electron imports.
 */
export const LINKS = {
  repo: 'https://github.com/OleksandrCEO/MagScribe',
  license: 'https://github.com/OleksandrCEO/MagScribe/blob/main/LICENSE',
  thirdParty: 'https://github.com/OleksandrCEO/MagScribe/blob/main/THIRD-PARTY-LICENSES.md',
  transcribeCpp: 'https://github.com/handy-computer/transcribe.cpp',
  whisper: 'https://github.com/openai/whisper',
  parakeet: 'https://huggingface.co/moondream/parakeet-ultra',
  ffmpeg: 'https://ffmpeg.org/download.html',
  electron: 'https://www.electronjs.org',
} as const;

export type LinkId = keyof typeof LINKS;
