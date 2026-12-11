# MagScribe

Транскрибація відео й аудіо: текст, субтитри `.srt` і таймкоди розділів для YouTube.

> **In English.** MagScribe is a desktop app that transcribes video and audio locally with Whisper or Parakeet
> through transcribe.cpp (Vulkan, Metal or the processor), or over an API. It produces plain text, SubRip subtitles and YouTube-style chapter timecodes. The
> interface speaks Ukrainian and English — it opens in the language of the operating system, and the settings
> window switches it. Linux x86_64; Windows x64 and macOS (Apple Silicon) builds are made but not yet tried on
> a real machine.

## Що воно робить

- кидаєш відео або аудіо — отримуєш текст;
- із того ж прогону — субтитри `.srt` із таймкодами;
- за бажанням — конспект і список розділів («00:00 — Назва») через команду `claude`;
- окремо — витягує аудіодоріжку в OGG/Opus (контейнер, який Telegram грає як голосове).

Інтерфейс — українською або англійською: при першому запуску береться мова системи, далі перемикається в
налаштуваннях.

Текст, субтитри й таймкоди можна виправити просто у вікні перед збереженням: Whisper плутає імена, а назви
розділів інколи варто переписати людською мовою.

Довгий прогін можна **зупинити й продовжити** з місця зупинки — розшифроване лишається. Платня за це одна:
після продовження `.srt` для цього файлу вже не складеться, бо таймкоди зшиваються лише наприкінці повного
прогону. Вікно про це попереджає заздалегідь.

## Вимоги

- **Linux x86_64.** Збірки під Windows x64 і macOS (Apple Silicon) складаються, але на живій машині ще не
  перевірялися. Вони не підписані: Windows SmartScreen попередить перед першим запуском, а завантажений на macOS
  застосунок відкриється лише після `xattr -cr /Applications/magscribe.app`.
- **ffmpeg** у `PATH` — застосунок не несе власного бінарника (чому — нижче). Поставити його:
  `sudo apt install ffmpeg`, `sudo dnf install ffmpeg`, `nix profile add nixpkgs#ffmpeg`, `winget install ffmpeg`,
  `brew install ffmpeg`. На macOS застосунок бере `PATH` із login shell користувача, тож ffmpeg із Homebrew і
  CLI для конспекту знаходяться, навіть коли MagScribe відкрито з Finder.
  Без нього коротке відео чи аудіо (до 200 МБ) усе одно розшифрується — файл прочитає декодер самого браузера.
  Перевірено, що так читаються MP4, MOV, MKV, MP3, FLAC; AVI і WMV — ні. Збереження аудіодоріжки в OGG без
  ffmpeg не працює взагалі: кодувати Opus нічим.
- **Відеокарта з Vulkan** (Metal на Mac) — не обов'язково: без неї модель працює на процесорі, і тоді
  рекомендована Parakeet Ultra.
- **Windows:** [Microsoft Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe) 14.40 або
  новіший — його вимагають бібліотеки transcribe.cpp.
- **`claude` CLI** — лише для конспекту й таймкодів. Решта працює без нього.
- від 0,7 до 1,6 ГБ вільного місця під модель — залежно від того, яку вибрати.

## Моделі

Їх три, і при першому запуску застосунок питає, яку завантажити — мовчки не качає нічого. Усі три запускає
[transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) (MIT): на відеокарті через Vulkan (Metal на
Mac), без неї — на процесорі.

| Модель | Для чого | Розмір |
|---|---|---|
| [Parakeet Ultra](https://huggingface.co/handy-computer/parakeet-ultra-gguf) | **рекомендована без відеокарти** — у кілька разів швидша за Whisper; англійські терміни посеред української розпізнає гірше | 706 МБ |
| [Whisper large-v3-turbo](https://huggingface.co/handy-computer/whisper-large-v3-turbo-gguf) | **рекомендована з відеокартою** — на ній найшвидша; без неї повільна | 845 МБ |
| [Whisper large-v3](https://huggingface.co/handy-computer/whisper-large-v3-gguf) | найточніша з Whisper, повільніша за turbo | 1,6 ГБ |

Заміряно на 10 хвилинах української лекції: на RTX 4060 Ti turbo впоралась за 10 с, Parakeet — за 31 с; на
процесорі (i7-7700K) — 308 с і 71 с. Whisper — модель OpenAI (MIT); Parakeet Ultra — Moondream на основі NVIDIA
Parakeet-TDT v3 (CC-BY-4.0). Файли — GGUF Q8_0 від handy-computer, кожен прив'язаний до коміту й перевіряється за
sha256 після завантаження. Поміняти модель або видалити завантажену можна в налаштуваннях; перерване
завантаження продовжується з того місця, де зупинилося.

Моделі лежать у `~/.config/magscribe/models/` (на macOS тека `magscribe` — у `~/Library/Application Support/`, на
Windows — у `%APPDATA%`). Кнопка «Видалити» в налаштуваннях прибирає звідти одну модель; усе разом зносить тека:

```bash
rm -rf ~/.config/magscribe/models
```

## Командний рядок

Той самий застосунок робить без вікна все, що вміє у вікні, тож це може зробити скрипт або агент:

```bash
magscribe video.mp4 --format srt > video.srt
magscribe part1.mp4 part2.mp4 --merge --format srt --summary --chapters --translate -o out/
magscribe video.srt --translate -o out/
```

| Прапорець | Значення |
|---|---|
| `<файл>…` | відео чи аудіо, кілька — одне за одним в один текст; субтитри (`.srt`, `.vtt`) чи текст (`.txt`, `.md`) — по одному, відкриваються як є. Відносний шлях рахується від поточної теки |
| `--merge` | кілька файлів як один запис: таймкоди йдуть наскрізь (без нього між файлами стоїть `-----`) |
| `--format txt\|srt\|timed\|json` | `txt` — суцільний текст (типово), `srt` — субтитри, `timed` — рядки `[00:00] текст`, `json` — текст, сегменти й усі інші результати одним об'єктом |
| `--lang <код>` | мова запису: `uk` (типово), `auto` — рушій визначає сам, або `en`, `ru`, `pl`, `de`, `fr`, `es`, `it`, `pt`, `tr`, `ar`, `hi`, `zh`, `ja`, `ko` |
| `--summary` | конспект |
| `--chapters` | таймкоди розділів для YouTube (один файл або `--merge`) |
| `--translate` | субтитри всіма мовами, вибраними в налаштуваннях вікна |
| `--export-audio` | аудіодоріжка кожного файла в OGG/Opus |
| `-o, --out <тека>` | усі результати файлами в цю теку замість stdout |
| `--help` | довідка |

Без `-o` у stdout іде один результат: текст у вибраному форматі, або все разом із `--format json`. З `-o` файли
називаються за першим файлом: `video.srt`, `video.summary.txt`, `video.chapters.txt`, `video.de.srt`, `video.ogg`.
**Наявний файл не замінюється**: команда відмовляється ще до початку роботи. Прогрес і помилки — у stderr. Код
виходу: `0` — готово, `1` — щось не вдалося (якщо не переклалася одна мова, решта однаково записується), `2` —
неправильні аргументи, немає файла або файл результату вже є.

- Рушії, модель, промпти й мови перекладу — ті, що вибрані у вікні: та сама завантажена модель або API з тими самими
  адресою й ключем. Окремих налаштувань команда не має. **Командний рядок нічого не завантажує**: якщо моделі ще
  немає, він так і скаже — завантаж її один раз у вікні.
- Команда працює і поки відкрите вікно, і кілька разів одночасно. Кожен запуск із локальною моделлю завантажує
  власну її копію в пам'ять.
- Потрібна графічна сесія (Wayland або X), як і будь-якому Electron-застосунку; вікно при цьому не з'являється.
- Звідки береться команда `magscribe`:
  - NixOS — пакет із `nix/magscribe.nix` кладе її в `PATH`;
  - deb / rpm — пакет створює `/usr/bin/magscribe`;
  - Windows — інсталятор кладе `magscribe.cmd` у `%LOCALAPPDATA%\magscribe\bin` і додає цю теку в `PATH`
    користувача; видалення застосунку прибирає її звідти. Термінал, відкритий до встановлення, її ще не бачить;
  - macOS — меню застосунку → «Встановити команду magscribe»: macOS спитає пароль і посилання ляже в
    `/usr/local/bin`.

## Збірка з вихідників

```bash
npm ci
npm start
```

На NixOS потрібна devShell з flake (`.envrc` підхоплює її через direnv, або `nix develop`): завантажений npm-ом
бінарник Electron зібраний під FHS, і бібліотеки йому підсовує nix-ld зі списку в `nix/electron-libs.nix`.

Встановити як застосунок у меню (NixOS):

```bash
npm run package && nix-build nix/magscribe.nix -o /tmp/magscribe-result && nix profile add /tmp/magscribe-result
```

Наступна збірка — це інший store path, тому перед повторним встановленням зроби `nix profile remove magscribe`.

Windows і macOS збираються на своїх ОС: `npm run make` кладе інсталятор Squirrel (Windows) або ZIP із `.app`
(macOS) в `out/make`. Без власної машини — workflow **Build** у GitHub Actions: він збирає Windows, macOS і Linux
(deb і rpm) і після публікації релізу сам додає файли до нього; запущений вручну
(`gh workflow run build.yml`) — лишає їх як artifacts.

Перевірки:

```bash
npx tsc --noEmit && npm run lint
```

## Чому ffmpeg системний, а не свій

Готові статичні збірки ffmpeg — GPLv3 (це нав'язують кодувальники x264/x265), а MagScribe тільки декодує звук і
кодує Opus, тобто нічого з того, через що вони GPL, не використовує. Розповсюджувати такий бінарник означало б
узяти на себе обов'язок публікувати відповідні вихідники ffmpeg і всіх статично злінкованих у нього бібліотек —
заради можливостей, які ніколи не викликаються. Системний ffmpeg — це копія користувача, і питання зникає.

Якщо ffmpeg у системі немає, застосунок скаже про це і запропонує відкрити сторінку завантаження — але
спершу спробує прочитати файл сам, декодером браузера (див. «Вимоги»).

## Ліцензія

MIT — див. [LICENSE](LICENSE).

Сторонні компоненти та їхні умови (зокрема шрифт Geist під SIL OFL 1.1 та іконки Lucide під ISC) зібрані у
[THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md); той самий файл кладеться поруч із встановленим застосунком.

MagScribe не постачає ні ffmpeg, ні ваги моделі, ні Claude Code — усе це береться з машини користувача або
завантажується ним самим.
