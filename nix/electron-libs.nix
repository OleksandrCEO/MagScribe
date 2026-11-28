# Every shared library the npm Electron binary links against, in one place: nix-ld feeds them to the dev run
# (`flake.nix`) and autoPatchelfHook links the packaged build against them (`nix/magscribe.nix`). Keep the two
# in sync by keeping the list here — `patchelf --print-needed` over `out/magscribe-linux-x64` says what is
# missing if Electron ever gains a dependency.
#
# vulkan-loader and stdenv.cc.cc.lib are also what transcribe.cpp's prebuilt libraries need (libggml-vulkan.so
# dlopens libvulkan.so.1; all of them link libstdc++). They run in the main process, outside Chromium's GPU
# sandbox, so nixpkgs' loader and its /run/opengl-driver/share manifests are fine there.
pkgs:

with pkgs;
[
  alsa-lib
  at-spi2-atk
  at-spi2-core
  atk
  cairo
  cups
  dbus
  expat
  glib
  gtk3
  libdrm
  libgbm
  libGL
  libnotify
  libxkbcommon
  mesa
  nspr
  nss
  pango
  stdenv.cc.cc.lib
  systemd
  vulkan-loader
  libx11
  libxcomposite
  libxdamage
  libxext
  libxfixes
  libxrandr
  libxscrnsaver
  libxtst
  libxcb
]
