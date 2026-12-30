#!/bin/bash
# Installs MagScribe on a Mac, or updates it to the latest release:
#   curl -fsSL https://raw.githubusercontent.com/OleksandrCEO/MagScribe/main/install-macos.sh | bash
#
# curl marks nothing as quarantined, which is what makes the unsigned app open; a browser's download does not.
# The settings, the models and the transcripts live in ~/Library/Application Support/magscribe and stay as they are.
# macOS has bash 3.2: nothing newer here, and ${braces} before a non-ASCII letter, which it takes for a part of the name.
set -euo pipefail

RELEASES=https://github.com/OleksandrCEO/MagScribe/releases
APPS=/Applications
APP=$APPS/magscribe.app
# Next to the app, so the swap is two renames.
STAGED=$APPS/.magscribe-new.app
OLD=$APPS/.magscribe-old.app
QUIT_TIMEOUT=60

die() {
  echo "MagScribe: $*" >&2
  exit 1
}

running() { pgrep -f "^$APP/Contents/MacOS/" >/dev/null; }

# All in a function called on the last line: a script cut off mid-download then does nothing.
main() {
  [ "$(uname -s)" = Darwin ] || die 'цей скрипт лише для macOS.'
  # Not `uname -m`: it says x86_64 in a Terminal that runs under Rosetta.
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ] || die 'потрібен Mac з Apple Silicon (M1 або новіший).'
  [ -w "$APPS" ] || die "немає прав на запис у $APPS. Запустіть з облікового запису адміністратора."

  # The «latest» page redirects to the release's own, whose address ends in its version.
  local page version installed
  page=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$RELEASES/latest") || die 'не вдалося дізнатися останню версію.'
  version=${page##*/v}
  [[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "не вдалося дізнатися останню версію ($page)."

  installed=$(defaults read "$APP/Contents/Info" CFBundleShortVersionString 2>/dev/null || true)
  if [ "$installed" = "$version" ]; then
    echo "MagScribe $version уже встановлено, це остання версія."
    return
  fi

  # Global: the trap runs after main has returned.
  temp=$(mktemp -d)
  trap 'rm -rf "$temp" "$STAGED"' EXIT

  echo "Завантажую MagScribe ${version}…"
  curl -fL --progress-bar "$RELEASES/download/v$version/magscribe-$version-macos-arm64.zip" -o "$temp/app.zip" ||
    die 'не вдалося завантажити. Встановлена версія лишилася як була.'
  ditto -xk "$temp/app.zip" "$temp/app" || die 'архів пошкоджено. Встановлена версія лишилася як була.'
  [ -d "$temp/app/magscribe.app" ] || die 'в архіві немає застосунку. Встановлена версія лишилася як була.'
  rm -rf "$STAGED"
  ditto "$temp/app/magscribe.app" "$STAGED" || die 'не вдалося скопіювати. Встановлена версія лишилася як була.'

  # Asked to quit, never killed: mid-run the app asks the person first.
  if running; then
    echo 'Закриваю MagScribe…'
    osascript -e "tell application \"$APP\" to quit" >/dev/null 2>&1 || true
    local waited=0
    while running; do
      [ "$waited" -lt "$QUIT_TIMEOUT" ] || die 'MagScribe ще працює. Закрийте його й запустіть команду ще раз.'
      sleep 1
      waited=$((waited + 1))
    done
  fi

  rm -rf "$OLD"
  if [ -d "$APP" ]; then
    mv "$APP" "$OLD" || die "macOS не дала замінити $APP. Перетягніть його до Смітника й запустіть команду ще раз."
  fi
  if ! mv "$STAGED" "$APP"; then
    [ ! -d "$OLD" ] || mv "$OLD" "$APP"
    die 'не вдалося замінити застосунок. Встановлена версія лишилася як була.'
  fi
  rm -rf "$OLD"
  echo "Готово: MagScribe $version у теці «Програми»${installed:+ (було $installed)}."
  open "$APP"
}

main
