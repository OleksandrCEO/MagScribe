/**
 * The ffmpeg the Windows and macOS packages carry, where the system has none of its own: our LGPL-2.1 build from
 * github.com/OleksandrCEO/ffmpeg, whose release also holds the exact source. Linux takes the distribution's.
 * forge.config.ts calls this while packaging, and nothing of it runs in the app; src/audio.ts finds the result.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { systemTool } from '../src/executables';

const RELEASE = 'https://github.com/OleksandrCEO/ffmpeg/releases/download/8.1.3-lgpl';

/** One archive per system, pinned by hash: a file changed in the release fails the build. */
const BUILDS: Record<string, { file: string; sha256: string }> = {
  'win32-x64': {
    file: 'ffmpeg-8.1.3-win64-lgpl-shared.zip',
    sha256: 'bf8584d7ed7c9223a7d93b3c8371bfae16dfa91e209e1d95646da8009d87dfb4',
  },
  'darwin-arm64': {
    file: 'ffmpeg-8.1.3-macos-arm64-lgpl-shared.tar.xz',
    sha256: '1952407f14e7649c1ce42630c80ee76894c796c6552f19b33278c3a0373ae852',
  },
  'darwin-x64': {
    file: 'ffmpeg-8.1.3-macos-x86_64-lgpl-shared.tar.xz',
    sha256: '353702e2ea0c6e98298183e51c123aa2b390f7e998e99fee7704b69e315362c6',
  },
};

// Headers, import libraries and ffprobe serve whoever builds on ffmpeg; the app runs one program. The licences stay.
const UNUSED = /(^|[\\/])(include|ffprobe(\.exe)?|[^\\/]+\.(lib|def|dll\.a))$/;

/** Puts ffmpeg for `platform` and `arch` into `folder`: `bin/ffmpeg`, its libraries and the licences. */
export const bundleFfmpeg = async (platform: string, arch: string, folder: string): Promise<void> => {
  if (platform === 'linux') return;
  const build = BUILDS[`${platform}-${arch}`];
  if (build === undefined) throw new Error(`no ffmpeg build for ${platform}-${arch}`);

  const response = await fetch(`${RELEASE}/${build.file}`);
  if (!response.ok) throw new Error(`ffmpeg: ${build.file} answered ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  const sha256 = crypto.createHash('sha256').update(archive).digest('hex');
  if (sha256 !== build.sha256) throw new Error(`ffmpeg: ${build.file} is not the pinned file (sha256 ${sha256})`);

  const temp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'magscribe-ffmpeg-'));
  try {
    await fs.promises.writeFile(path.join(temp, build.file), archive);
    // Windows' own tar reads .zip; the GNU one that Git puts on PATH does not.
    execFileSync(process.platform === 'win32' ? systemTool('tar.exe') : 'tar', ['-xf', build.file], { cwd: temp });
    await fs.promises.cp(path.join(temp, build.file.replace(/\.(zip|tar\.xz)$/, '')), folder, {
      recursive: true,
      verbatimSymlinks: true, // the macOS libraries are linked to by their short names, relative to themselves
      filter: (source) => !UNUSED.test(source),
    });
  } finally {
    await fs.promises.rm(temp, { recursive: true, force: true });
  }
};
