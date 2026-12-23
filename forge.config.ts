import fs from 'node:fs';
import path from 'node:path';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerMSIX } from '@electron-forge/maker-msix';
import { MakerZIP } from '@electron-forge/maker-zip';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { bundleFfmpeg } from './packaging/ffmpeg';

// The local engine is not bundled (see src/local.ts): its binding, koffi and the native packages npm installed
// for this platform go into the package's node_modules, which the Vite plugin otherwise leaves out.
const scoped = (scope: string): string[] =>
  fs.readdirSync(path.join('node_modules', scope)).map((name) => path.join(scope, name));
const ENGINE_MODULES = ['transcribe-cpp', 'koffi', ...scoped('@koromix'), ...scoped('@transcribe-cpp')];

const config: ForgeConfig = {
  packagerConfig: {
    // dlopen reads no asar: koffi's module and transcribe.cpp's libraries (with their backend modules) stay
    // outside it, in app.asar.unpacked.
    asar: { unpack: '{**/*.node,**/node_modules/@transcribe-cpp/**}' },
    // The OFL (fonts) and the MIT/ISC notices have to accompany the app itself, not just the repository, so
    // the file lands next to the binary as <app>/resources/THIRD-PARTY-LICENSES.md. On Windows and macOS
    // ffmpeg lands beside it with its own licences, see the hook below.
    // icon.png is read at runtime for the window icon: the asar keeps only the bundle (see src/main.ts).
    // bin/magscribe is the macOS command line, which the app menu links into /usr/local/bin; Windows writes its
    // own on install (src/squirrel.ts), deb/rpm link /usr/bin/magscribe, Nix wraps the binary.
    extraResource: [
      './THIRD-PARTY-LICENSES.md',
      './assets/icon.png',
      ...(process.platform === 'darwin' ? ['./assets/bin'] : []),
    ],
    icon: './assets/icon', // packager appends .ico/.icns per platform
  },
  rebuildConfig: {},
  hooks: {
    packageAfterCopy: async (_config, buildPath, _electronVersion, platform, arch) => {
      // buildPath is <resources>/app, which becomes the asar; ffmpeg has to stay outside it to be run.
      await bundleFfmpeg(platform, arch, path.join(buildPath, '..', 'ffmpeg'));
      for (const name of ENGINE_MODULES) {
        await fs.promises.cp(path.join('node_modules', name), path.join(buildPath, 'node_modules', name), {
          recursive: true,
          // koffi also ships a build for musl; every Linux this app installs on is glibc, and the Nix package
          // could not even patch that one.
          filter: (source) => !/[\\/]musl_[^\\/]+$/.test(source),
        });
      }
    },
  },
  makers: [
    new MakerSquirrel({ setupIcon: './assets/icon.ico' }),
    // The Microsoft Store package, built on Windows next to Squirrel. Unsigned: the Store signs it on submission.
    // It is not a release installer, so no squirrel.ts runs and there is no `magscribe` command in it.
    // ponytail: the package identity is Forge's default (name and author) until the Store reserves the name;
    // then packageIdentity and publisher (CN=…) come from Partner Center → Product identity.
    new MakerMSIX({
      sign: false,
      packageAssets: './assets/msix',
      // Without it the maker looks for an SDK named after packageMinOSVersion, which no runner has.
      windowsKitVersion: '10.0.26100.0',
      manifestVariables: {
        appDisplayName: 'MagScribe',
        packageDisplayName: 'MagScribe',
        publisherDisplayName: 'Oleksandr Moiseiuk',
        packageMinOSVersion: '10.0.19041.0',
        packageMaxOSVersionTested: '10.0.26100.0',
      },
    }),
    new MakerZIP({}, ['darwin']),
    // ffmpeg comes with the package from the distribution. Fedora has it under two names (ffmpeg-free, RPM Fusion's
    // ffmpeg), so the rpm asks for the program and not for a package.
    new MakerRpm({ options: { icon: './assets/icon.png', requires: ['/usr/bin/ffmpeg'] } }),
    new MakerDeb({ options: { icon: './assets/icon.png', depends: ['ffmpeg'] } }),
  ],
  plugins: [
    new VitePlugin({
      // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
      // If you are familiar with Vite configuration, it will look really familiar.
      build: [
        {
          // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
          entry: 'src/main.ts',
          config: 'vite.main.config.mts',
          target: 'main',
        },
        {
          entry: 'src/preload.ts',
          config: 'vite.preload.config.mts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.mts',
        },
      ],
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
      // The app lives on app://; file:// privileges buy it nothing.
      [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
      // The two below keep Electron's defaults, spelled out because of the strict check.
      [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
      [FuseV1Options.WasmTrapHandlers]: true,
      // Packaging fails when Electron brings a fuse this list does not set, instead of leaving it at a default
      // nobody looked at.
      strictlyRequireAllFuses: true,
    }),
  ],
};

export default config;
