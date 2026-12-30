/**
 * Every line the app shows, in both languages it speaks. No framework: two objects and `en: typeof uk`, which
 * makes a forgotten key a type error instead of a Ukrainian word in an English window.
 *
 * Keep this module free of node and React imports — main and the renderer both read it.
 *
 * Markup inside a line: `*emphasis*` and `` `code` ``, the two things the dialogs need. `rich()` in settings.tsx
 * renders them, so a whole sentence stays one translatable string instead of three fragments in a fixed order.
 *
 * The prompts are not here on purpose: they are instructions for the model, in English for both languages, and
 * the answer follows the recording rather than the interface — see prompts.ts.
 */

export type UiLang = 'uk' | 'en';

export const UI_LANGS: readonly UiLang[] = ['uk', 'en'];

/** What the language picker in the settings window says — each in its own language, as every list of them does. */
export const LANG_NAMES: Record<UiLang, string> = { uk: 'Українська', en: 'English' };

/**
 * The system's languages (BCP 47 tags) → the one a first run opens in. Ukrainian anywhere in the list is enough: an
 * English Windows whose owner added Ukrainian, if only to type in it, is a Ukrainian speaker's.
 */
export const pickUiLang = (tags: string[]): UiLang => (tags.some((tag) => /^uk\b/i.test(tag)) ? 'uk' : 'en');

/** «Німецька», «German»: the language's name in the interface's language, from the browser's own data. */
export const languageName = (code: string, lang: UiLang): string => {
  const name = new Intl.DisplayNames([lang], { type: 'language' }).of(code) ?? code;
  return name.charAt(0).toLocaleUpperCase(lang) + name.slice(1);
};

/** Codes with their names, sorted by the name the reader sees: a different order in each interface language. */
export const byName = <T extends string>(codes: readonly T[], lang: UiLang): { code: T; name: string }[] =>
  codes.map((code) => ({ code, name: languageName(code, lang) })).sort((a, b) => a.name.localeCompare(b.name, lang));

/** 1 слово · 2 слова · 5 слів. Ukrainian needs all three, and the one-liner is cheaper than reading «1 слів». */
const plural = (n: number, one: string, few: string, many: string): string =>
  n % 10 === 1 && n % 100 !== 11
    ? one
    : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)
      ? few
      : many;

const uk = {
  locale: 'uk', // for toLocaleString: the decimal comma, and the group separators that come with it
  sizes: ['Б', 'КБ', 'МБ', 'ГБ'],
  words: (n: number): string => `${n} ${plural(n, 'слово', 'слова', 'слів')}`,
  cues: (n: number): string => `${n} ${plural(n, 'репліка', 'репліки', 'реплік')}`,
  chapters: (n: number): string => `${n} ${plural(n, 'розділ', 'розділи', 'розділів')}`,
  languages: (n: number): string => `${n} ${plural(n, 'мова', 'мови', 'мов')}`,
  files: (n: number): string => `${n} ${plural(n, 'файл', 'файли', 'файлів')}`,

  ui: {
    settings: 'Налаштування',
    about: 'Про MagScribe',
    startOver: 'Почати заново',
    close: 'Закрити',
    stop: 'Зупинити',
    cancelDownload: 'Скасувати завантаження',
    retry: 'Спробувати ще раз',
    dropTitle: 'Перетягніть відео або аудіо',
    dropHint: 'MP4, MKV, MOV, MP3, WAV тощо, а також SRT, TXT',
    dropPick: 'Вибрати файл',
    recent: 'Нещодавні',
    forget: 'Прибрати з історії',
    rerun: 'Транскрибувати ще раз',
    reopen: 'Відкрити сам файл',
    unpick: 'Прибрати файл',
    andMore: (n: number): string => ` і ще ${n}`,
    reorder: 'Перетягніть, щоб змінити порядок (або Alt+↑↓)',
    merge: 'Об’єднати в один текст',
    mergeOn: 'Кожен файл під своєю назвою, таймінги з нуля',
    mergeOff: 'Кожен файл матиме свій текст і субтитри',
    asOne: 'Сприймати як одне відео',
    asOneHint: 'Таймінги кожного наступного файлу йдуть від кінця попереднього',
    saveTrack: 'Зберегти аудіодоріжку .ogg',
    downloadModel: 'Завантажити модель',
    audioReady: 'Аудіодоріжку витягнуто. Збережи її або запусти транскрибацію.',
    transcribedIn: (time: string, words: string): string => ` · розпізнано за ${time} · ${words}`,
  },

  theme: { light: 'Світла', system: 'Як у системі', dark: 'Темна' },

  /** The language of the recording, not of the interface: a titled dropdown in the corner opposite the status. */
  speech: {
    title: 'Мова розпізнавання',
    auto: 'Автоматично',
  },

  speakers: {
    title: 'Розпізнавати спікерів',
    hint: 'Репліки в тексті матимуть пронумеровані підписи спікерів',
    name: (n: number): string => `Спікер ${n}`,
  },

  /** Where a file of a run that keeps them separate has got to. */
  fileState: { queued: 'у черзі', running: 'розпізнається…', none: 'не розпізнано' },

  screen: {
    files: 'Усі файли',
    transcript: 'Текст',
    subtitles: 'Субтитри',
    summary: 'Конспект',
    chapters: 'Таймкоди',
    translations: 'Переклад',
    audio: 'Аудіо',
    conversion: 'Конвертація',
    transcription: 'Транскрибація',
  },

  job: {
    audioFile: 'Готую аудіофайл',
    readingAudio: 'Читаю звук із файлу',
    transcribing: 'Транскрибація',
    summary: 'Готую конспект',
    chapters: 'Готую таймкоди',
    translating: (done: number, total: number): string => `Перекладаю · ${done} з ${total}`,
    ofFiles: (n: number, total: number): string => ` · файл ${n} з ${total}`,
    downloading: 'Завантаження моделі',
    speakers: 'Розрізняю спікерів',
    speakersModel: 'Завантаження моделі спікерів',
  },

  status: {
    awake: 'Машина не засне до завершення',
    done: 'Готово',
    modelReady: 'Модель готова',
    api: 'Розпізнавання через API',
    preparing: 'Підготовка моделі',
    downloading: 'Завантажую модель',
    modelAbsent: 'Модель не завантажена',
  },

  toast: {
    copied: 'Скопійовано',
    unsupported: (name: string): string => `${name} — такий формат не підтримується`,
    clipboardRefused: 'Буфер обміну не прийняв текст',
    saved: 'Збережено',
    savedFiles: (n: number): string => `Збережено: ${n} ${plural(n, 'файл', 'файли', 'файлів')}`,
    stopped: 'Зупинено',
    stoppedAt: (time: string): string => `Зупинено на ${time} — можна продовжити`,
    stoppedAtFile: (n: number): string => `Зупинено на файлі ${n} — можна продовжити з нього`,
    alone: 'Субтитри й текст відкриваються по одному файлу',
    transcribed: (words: string): string => `Транскрибація завершена — ${words}`,
    modelDeleted: 'Модель видалено — наступного разу застосунок спитає знову',
  },

  pill: {
    copy: 'Копіювати',
    saveTxt: 'Зберегти .txt',
    saveSrt: 'Зберегти .srt',
    saveOgg: 'Зберегти .ogg',
    resumeFrom: (time: string): string => `Продовжити з ${time}`,
    resumeFile: (n: number): string => `Продовжити з файлу ${n}`,
    toSubtitles: 'До субтитрів',
    subtitles: 'Субтитри',
    transcribe: 'Транскрибувати',
    transcribing: 'Транскрибую…',
    waitingForModel: 'Чекаю на модель…',
    convert: 'Конвертувати у звук',
    convertShort: 'Конвертувати',
    summary: 'Конспект',
    process: 'Опрацювати',
    processing: 'Готую конспект…',
    chapters: 'Таймкоди',
    makeChapters: 'Скласти таймкоди',
    chaptering: 'Готую таймкоди…',
    translate: 'Перекласти',
    translations: 'Переклад',
    translating: 'Перекладаю…',
    saveAll: 'Зберегти всі',
    saveTexts: 'Зберегти текст',
    saveSubtitles: 'Зберегти субтитри',
    saveEverything: 'Зберегти все',
  },

  /** A row of the translations screen: where that language is. A finished one shows its cue count instead. */
  translation: {
    none: 'не перекладено',
    original: 'Оригінал',
    originalNote: 'оригінал',
    queued: 'у черзі',
    running: 'перекладається…',
    noLanguages: 'Мови перекладу не обрано.',
    pickLanguages: 'Обрати в налаштуваннях',
  },

  forgetDialog: {
    title: 'Видалити транскрибацію?',
    cancel: 'Скасувати',
    confirm: 'Видалити',
    body: (name: string): string[] => [
      `Рядок *${name}* зникне з історії, а його текст, субтитри, конспект, таймкоди й переклади — з диска.`,
      'Сам файл лишиться на місці.',
    ],
  },

  /** The native question before a folder save overwrites files that are already there. */
  filesDialog: {
    title: (n: number): string =>
      `У теці вже є ${n} ${plural(n, 'такий файл', 'такі файли', 'таких файлів')}. Замінити?`,
    replace: 'Замінити',
    cancel: 'Скасувати',
  },

  /** What a saved file is called; the base name is the recording's own. */
  file: {
    chapters: (base: string): string => `${base} — таймкоди.txt`,
    summary: (base: string): string => `${base} — конспект.txt`,
  },

  stopDialog: {
    title: 'Зупинити транскрибацію?',
    cancel: 'Хай працює',
    confirm: 'Зупинити',
    body: [
      'Розпізнане лишиться, і прогін можна буде продовжити з місця зупинки.',
      'Але субтитри *.srt* для цього файлу вже не вийдуть: таймкоди складаються в одне ціле лише наприкінці ' +
        'повного прогону.',
    ],
  },

  closeDialog: {
    title: 'Закрити застосунок?',
    cancel: 'Хай працює',
    confirm: 'Закрити',
    body: [
      'Робота ще триває.',
      'Якщо закрити зараз, усе розпізнане *зникне без сліду* — на відміну від зупинки, тут нічого не ' +
        'лишається на екрані.',
    ],
  },

  // The first time the model would be asked about: both engines and the key on one screen, the rest in settings.
  setup: {
    model: (size: string): string => `Модель · ${size}`,
    keyLater: 'можна пізніше — у налаштуваннях',
    done: 'Готово',
  },

  // The one thing the app downloads by itself, so it is asked for out loud — and only when the model is not on
  // disk already, because loading one that is downloads nothing.
  modelDialog: {
    title: 'Завантажити модель?',
    cancel: 'Не зараз',
    confirm: (size: string): string => `Завантажити ${size}`,
    body: (name: string, gpu: boolean): string[] => [
      'Для розпізнавання потрібна модель. Вона завантажується один раз із huggingface.co і лишається в теці ' +
        'застосунку — змінити чи видалити її можна в налаштуваннях.',
      gpu
        ? `Рекомендована *${name}*: на відеокарті вона найшвидша.`
        : `Рекомендована *${name}*: без відеокарти вона в кілька разів швидша за Whisper. Англійські терміни ` +
          'посеред української Whisper розпізнає краще. Розпізнавати можна й через API — це в налаштуваннях.',
    ],
  },

  /** The models themselves: what each is for, and what the row says about it. */
  model: {
    parakeet: 'Найшвидша, але не завжди точна',
    turbo: 'Швидка на відеокарті з гарною точністю',
    large: 'Найточніша, але найповільніша',
    recommended: 'рекомендовано',
    downloaded: 'завантажена',
    downloading: 'завантажується',
    stale: 'завантажена частково',
  },

  // «Скинути» under the transcription API: the address and the model go back to Deepgram's.
  speechReset: {
    title: 'Повернути Deepgram?',
    cancel: 'Лишити як є',
    confirm: 'Повернути',
    body: (url: string, model: string): string[] => [
      `Адреса й модель розпізнавання стануть \`${url}\` і \`${model}\`.`,
      'Ключ від теперішньої адреси нікуди не дінеться: він повернеться, якщо цю адресу ввести знову.',
    ],
  },

  ffmpegDialog: {
    title: 'Потрібен ffmpeg',
    cancel: 'Зрозуміло',
    confirm: 'Відкрити сайт ffmpeg',
    cannotRead: 'Цей файл не вдалося прочитати — для нього потрібен ffmpeg.',
    forTrack: 'Щоб зберегти аудіодоріжку окремим файлом, потрібен ffmpeg.',
    body: (reason: string): string[] => [
      `${reason} Утиліта *ffmpeg* у системі не знайшлася.`,
      'Коротке відео чи аудіо MagScribe розпізнає й без неї — прочитає сам, декодером браузера. Але довгі ' +
        'файли, контейнери AVI та WMV і збереження аудіодоріжки без ffmpeg не вийдуть.',
      'У Linux вона майже завжди є в пакетах дистрибутива (`ffmpeg`).',
    ],
  },

  settings: {
    language: 'Мова інтерфейсу',
    deleteModel: 'Видалити',
    downloadModel: 'Завантажити',
    promptsHint:
      'Інструкції, які отримує модель. Можна замінити на власні, або підкоригувати за бажанням. Порожнє поле ' +
      'підставить промпт за замовчуванням.',
    reset: 'Скинути',
    speechEngine: 'Модель розпізнавання',
    speechEngines: { whisper: 'Локально', api: 'API' },
    aiEngine: 'Конспект і таймкоди',
    engines: { claude: 'Claude', codex: 'Codex', off: 'Вимкнено' },
    engineGroups: { cli: 'Програма на компʼютері', api: 'API' },
    custom: 'Свій сервер',
    speechHint: 'Deepgram або будь-який OpenAI-сумісний `/audio/transcriptions` з таймкодами.',
    summaryHint: 'Будь-який OpenAI-сумісний `/chat/completions`.',
    // How the model suggestions are labelled; see providers.ts.
    tier: { cheap: 'дешевша', light: 'легша', smart: 'розумніша' },
    baseUrl: 'Адреса',
    speechModel: 'Модель розпізнавання',
    apiModel: 'Модель конспекту',
    apiKey: 'Ключ',
    keyNone: 'обовʼязковий для зовнішніх сервісів',
    forgetKey: 'Забути ключ',
    check: 'Перевірити',
    checking: 'Перевіряю…',
    checkOk: 'відповідає',
    // Keyed by task, so prompts.ts holds only the storage keys and the settings window needs no mapping.
    prompt: {
      summary: 'Конспект — кнопка «Опрацювати»',
      chapters: 'Таймкоди — для формування розділів',
      translate: 'Переклад субтитрів — кнопка «Перекласти»',
    },
    translate: 'Переклад субтитрів',
    translateModes: { off: 'Вимкнено', all: 'Усі мови', pick: 'Вибрати' },
    recent: 'Нещодавні файли',
    recentModes: { on: 'Показувати', off: 'Приховано' },
    recentHint:
      'Файли, які транскрибували, під зоною перетягування. Прихований список і далі поповнюється; рядок ' +
      'прибирає хрестик біля нього.',
    keep: 'Зберігати транскрибації',
    keepModes: { off: 'Ні', '100': 'Останні 100', all: 'Усі' },
    keepHint:
      'Текст, субтитри, конспект, таймкоди й переклади лишаються в теці застосунку, і рядок у «Нещодавніх» ' +
      'відкриває їх готовими. Прибраний рядок видаляє їх з диска. «Останні 100» видаляє й найстаріші, коли додається нова.',
    translateHint:
      'Кнопка «Перекласти» на екрані субтитрів перекладає на кожну мову окремим запитом. Мову розпізнавання ' +
      'пропускає.',
    pickAll: 'Усі',
    pickNone: 'Жодної',
  },

  /** `version` is the build, `model` the one in use, `engine` the adapter line (null while it is loading). */
  // The About window: what the app is, what it transcribes with right now, what it is made of, and where to read
  // more. The names in `credits` are links and stay untranslated; these are the words next to them.
  about: {
    tagline: 'Транскрибація відео й аудіо: текст, субтитри .srt і таймкоди розділів.',
    version: (version: string): string => `Версія ${version}`,
    now: 'Розпізнає зараз',
    credits: 'Складові',
    roles: {
      transcribeCpp: 'рушій розпізнавання',
      whisper: 'моделі large-v3 і large-v3-turbo від OpenAI',
      parakeet: 'модель від Moondream на основі NVIDIA Parakeet',
      ffmpeg: 'читає звук; береться із системи, якщо є в ній',
      electron: 'оболонка застосунку',
    },
    repo: 'Сторінка на GitHub',
    thirdParty: 'Ліцензії складових',
    license: 'Ліцензія MagScribe (MIT)',
  },

  /** Names in the system's own open dialog. */
  filter: { video: 'Відео', audio: 'Аудіо', subtitles: 'Субтитри', text: 'Текст' },

  error: {
    ffmpegMissing: 'Не знайдено ffmpeg. Встанови його — без нього не вийде ні прочитати звук, ні зберегти аудіо.',
    ffmpegBusy: 'Конвертація вже триває',
    noAudioTrack: 'У файлі немає звукової доріжки',
    tooLongForMemory: (need: string, free: string) =>
      `Запис задовгий для вільної памʼяті: розпізнавання потребує ~${need} ГБ, а вільно ~${free} ГБ. `
      + 'Розріжте файл на частини й розпізнайте кожну окремо — або звільніть памʼять і спробуйте ще раз.',
    cliMissing: {
      claude: 'Команду claude не знайдено. Встанови Claude Code CLI і перевір, що вона є у PATH.',
      codex: 'Команду codex не знайдено. Встанови Codex CLI і перевір, що вона є у PATH.',
    },
    replyTooBig: 'Відповідь не вмістилася у 8 МБ',
    translationBroken: 'Модель повернула не всі репліки — спробуйте ще раз',
    noCues: 'У файлі немає жодної репліки з таймкодом',
    emptyText: 'Файл порожній',
    documentTooBig: (mb: number): string => `Файл більший за ${mb} МБ — це не схоже на субтитри чи текст`,
    notUtf8: 'Файл не в кодуванні UTF-8. Збережи його в UTF-8 і відкрий знову.',
    cliTimeout: (cli: string, seconds: number): string => `${cli} не вклався у ${seconds} секунд`,
    summaryOff: 'Конспект вимкнено в налаштуваннях.',
    apiBadUrl: 'Адреса API має починатися з https:// (http:// — лише для localhost) і бути без логіна та параметрів.',
    apiIncomplete: 'Для API потрібні адреса й модель.',
    apiKeyMalformed: 'У ключі не може бути пробілів чи переносів рядка.',
    noKeyring:
      'Немає системного сховища ключів (KWallet чи GNOME Keyring), тож ключ не збережено: без нього він лежав би '
      + 'на диску відкритим текстом.',
    keyUnreadable: 'Збережений ключ не вдалося розшифрувати. Введи його ще раз у налаштуваннях.',
    apiUnreachable: (host: string, reason: string): string => `Не вдалося зʼєднатися з ${host}: ${reason}`,
    apiKeyRejected: (detail: string): string => `Сервер не прийняв ключ: ${detail}`,
    apiFailed: (status: number, detail: string): string => `Сервер відповів ${status}: ${detail}`,
    apiEmpty: 'Сервер відповів без тексту',
    apiTimeout: (seconds: number): string => `Сервер не відповів за ${seconds} секунд`,
    noTimestamps: (model: string): string =>
      `Модель ${model} повернула текст без таймкодів, а без них не буде ні субтитрів, ні розділів. Обери модель, `
      + 'що вміє verbose_json (наприклад, whisper-1), або Deepgram.',
    modelNotLoaded: 'Модель ще не завантажена',
    modelDownload: (status: number): string => `Модель не завантажилась: huggingface.co відповів ${status}`,
    modelCorrupt: 'Завантажений файл моделі пошкоджений. Його видалено — спробуй ще раз.',
    modelCancelled: 'Завантаження моделі скасовано',
  },

  // The command line (see cli.ts). Progress and errors go to stderr; stdout carries nothing but the result.
  cli: {
    notAFile: (file: string): string => `Не файл: ${file}`,
    noModel: (name: string): string =>
      `Модель ${name} ще не завантажена. Відкрий MagScribe і завантаж її у вікні — командний рядок `
      + 'сам нічого не качає.',
    engine: (adapter: string): string => `Рушій: ${adapter}`,
    reading: (percent: number): string => `Читаю звук: ${percent}%`,
    transcribing: (percent: number): string => `Розпізнаю: ${percent}%`,
    file: (index: number, total: number, name: string): string => `Файл ${index} з ${total}: ${name}`,
    summary: 'Пишу конспект…',
    chapters: 'Складаю таймкоди…',
    chaptersApart: 'У субтитрах кілька файлів, кожен зі своїми таймкодами: розділи для них не складаються.',
    translating: (count: number): string => `Перекладаю на мов: ${count}`,
    translated: (language: string): string => `Готово: ${language}`,
    translateFailed: (language: string, error: string): string => `Не перекладено, ${language}: ${error}`,
    translateOff: 'Переклад вимкнено в налаштуваннях: вибери мови у вікні MagScribe.',
    exporting: (percent: number): string => `Аудіодоріжка: ${percent}%`,
    written: (file: string): string => `Записано: ${file}`,
    exists: (file: string): string => `Файл уже є, не замінюю: ${file}`,
  },

  /** The macOS app menu; elsewhere the app has no menu bar. */
  menu: {
    installCli: 'Встановити команду magscribe',
    installed: 'Команда magscribe тепер є в /usr/local/bin. Відкрий новий термінал і спробуй magscribe --help.',
    installFailed: (reason: string): string => `Не вдалося встановити команду magscribe: ${reason}`,
  },
};

const en: typeof uk = {
  locale: 'en',
  sizes: ['B', 'KB', 'MB', 'GB'],
  words: (n: number): string => `${n} word${n === 1 ? '' : 's'}`,
  cues: (n: number): string => `${n} cue${n === 1 ? '' : 's'}`,
  chapters: (n: number): string => `${n} chapter${n === 1 ? '' : 's'}`,
  languages: (n: number): string => `${n} language${n === 1 ? '' : 's'}`,
  files: (n: number): string => `${n} file${n === 1 ? '' : 's'}`,

  ui: {
    settings: 'Settings',
    about: 'About MagScribe',
    startOver: 'Start over',
    close: 'Close',
    stop: 'Stop',
    cancelDownload: 'Cancel the download',
    retry: 'Try again',
    dropTitle: 'Drop a video or an audio file',
    dropHint: 'MP4, MKV, MOV, MP3, WAV and others, plus SRT and TXT',
    dropPick: 'Choose a file',
    recent: 'Recent',
    forget: 'Remove from history',
    rerun: 'Transcribe again',
    reopen: 'Open the file itself',
    unpick: 'Remove the file',
    andMore: (n: number): string => ` and ${n} more`,
    reorder: 'Drag to reorder (or Alt+↑↓)',
    merge: 'Merge into one text',
    mergeOn: 'Each file under its own name, its timings from zero',
    mergeOff: 'Each file gets its own text and subtitles',
    asOne: 'Treat as one video',
    asOneHint: 'Each next file’s timings run on from where the previous one ends',
    saveTrack: 'Save the audio track as .ogg',
    downloadModel: 'Download the model',
    audioReady: 'The audio track is out. Save it, or start the transcription.',
    transcribedIn: (time: string, words: string): string => ` · transcribed in ${time} · ${words}`,
  },

  theme: { light: 'Light', system: 'Follow the system', dark: 'Dark' },

  speech: {
    title: 'Speech language',
    auto: 'Automatic',
  },

  speakers: {
    title: 'Recognize speakers',
    hint: 'Lines in the text get numbered speaker labels',
    name: (n: number): string => `Speaker ${n}`,
  },

  /** Where a file of a run that keeps them separate has got to. */
  fileState: { queued: 'queued', running: 'transcribing…', none: 'not transcribed' },

  screen: {
    files: 'All files',
    transcript: 'Text',
    subtitles: 'Subtitles',
    summary: 'Summary',
    chapters: 'Chapters',
    translations: 'Translation',
    audio: 'Audio',
    conversion: 'Conversion',
    transcription: 'Transcription',
  },

  job: {
    audioFile: 'Preparing the audio file',
    readingAudio: 'Reading the sound out of the file',
    transcribing: 'Transcription',
    summary: 'Writing the summary',
    chapters: 'Writing the chapters',
    translating: (done: number, total: number): string => `Translating · ${done} of ${total}`,
    ofFiles: (n: number, total: number): string => ` · file ${n} of ${total}`,
    downloading: 'Downloading the model',
    speakers: 'Telling the speakers apart',
    speakersModel: 'Downloading the speaker model',
  },

  status: {
    awake: 'The machine stays awake until this is done',
    done: 'Done',
    modelReady: 'The model is ready',
    api: 'Transcription over the API',
    preparing: 'Preparing the model',
    downloading: 'Downloading the model',
    modelAbsent: 'The model is not downloaded',
  },

  toast: {
    copied: 'Copied',
    unsupported: (name: string): string => `${name} — this format is not supported`,
    clipboardRefused: 'The clipboard refused the text',
    saved: 'Saved',
    savedFiles: (n: number): string => `Saved: ${n} file${n === 1 ? '' : 's'}`,
    stopped: 'Stopped',
    stoppedAt: (time: string): string => `Stopped at ${time} — you can carry on from there`,
    stoppedAtFile: (n: number): string => `Stopped at file ${n} — you can carry on from it`,
    alone: 'Subtitles and text open one file at a time',
    transcribed: (words: string): string => `Transcription finished — ${words}`,
    modelDeleted: 'The model is deleted — the app will ask again next time',
  },

  pill: {
    copy: 'Copy',
    saveTxt: 'Save .txt',
    saveSrt: 'Save .srt',
    saveOgg: 'Save .ogg',
    resumeFrom: (time: string): string => `Carry on from ${time}`,
    resumeFile: (n: number): string => `Carry on from file ${n}`,
    toSubtitles: 'To the subtitles',
    subtitles: 'Subtitles',
    transcribe: 'Transcribe',
    transcribing: 'Transcribing…',
    waitingForModel: 'Waiting for the model…',
    convert: 'Convert to sound',
    convertShort: 'Convert',
    summary: 'Summary',
    process: 'Process',
    processing: 'Writing the summary…',
    chapters: 'Chapters',
    makeChapters: 'Write chapters',
    chaptering: 'Writing the chapters…',
    translate: 'Translate',
    translations: 'Translation',
    translating: 'Translating…',
    saveAll: 'Save all',
    saveTexts: 'Save the text',
    saveSubtitles: 'Save the subtitles',
    saveEverything: 'Save everything',
  },

  translation: {
    none: 'not translated',
    original: 'Original',
    originalNote: 'original',
    queued: 'queued',
    running: 'translating…',
    noLanguages: 'No translation languages are chosen.',
    pickLanguages: 'Choose them in the settings',
  },

  forgetDialog: {
    title: 'Delete the transcript?',
    cancel: 'Cancel',
    confirm: 'Delete',
    body: (name: string): string[] => [
      `*${name}* leaves the history, and its text, subtitles, summary, chapters and translations leave the disk.`,
      'The file itself stays where it is.',
    ],
  },

  filesDialog: {
    title: (n: number): string =>
      n === 1
        ? 'The folder already holds a file of that name. Replace it?'
        : `The folder already holds ${n} such files. Replace them?`,
    replace: 'Replace',
    cancel: 'Cancel',
  },

  file: {
    chapters: (base: string): string => `${base} — chapters.txt`,
    summary: (base: string): string => `${base} — summary.txt`,
  },

  stopDialog: {
    title: 'Stop the transcription?',
    cancel: 'Let it run',
    confirm: 'Stop',
    body: [
      'Everything transcribed so far stays, and the run can carry on from where it stopped.',
      'But *.srt* subtitles for this file are off the table: the timecodes are only put together at the very ' +
        'end of a full run.',
    ],
  },

  closeDialog: {
    title: 'Close the app?',
    cancel: 'Let it run',
    confirm: 'Close',
    body: [
      'Work is still in progress.',
      'Closing now makes everything transcribed *disappear without a trace* — unlike stopping, which leaves ' +
        'it on screen.',
    ],
  },

  setup: {
    model: (size: string): string => `Model · ${size}`,
    keyLater: 'can wait — it is in the settings',
    done: 'Done',
  },

  modelDialog: {
    title: 'Download the model?',
    cancel: 'Not now',
    confirm: (size: string): string => `Download ${size}`,
    body: (name: string, gpu: boolean): string[] => [
      'Transcription needs a model. It is downloaded once from huggingface.co and stays in the app folder — ' +
        'the settings window changes it or deletes it again.',
      gpu
        ? `The recommended one is *${name}*: on a graphics card it is the fastest.`
        : `The recommended one is *${name}*: without a graphics card it is several times faster than Whisper. ` +
          'Whisper hears English terms inside Ukrainian speech better. Transcription can also go to an API — ' +
          'that is in the settings.',
    ],
  },

  model: {
    parakeet: 'The fastest, but not always accurate',
    turbo: 'Fast on a graphics card, with good accuracy',
    large: 'The most accurate, but the slowest',
    recommended: 'recommended',
    downloaded: 'downloaded',
    downloading: 'downloading',
    stale: 'partly downloaded',
  },

  speechReset: {
    title: 'Back to Deepgram?',
    cancel: 'Keep it',
    confirm: 'Go back',
    body: (url: string, model: string): string[] => [
      `The transcription address and model become \`${url}\` and \`${model}\`.`,
      'The key for the current address stays: it comes back if that address is typed in again.',
    ],
  },

  ffmpegDialog: {
    title: 'ffmpeg is needed',
    cancel: 'Understood',
    confirm: 'Open the ffmpeg site',
    cannotRead: 'This file could not be read — it needs ffmpeg.',
    forTrack: 'Saving the audio track as a separate file needs ffmpeg.',
    body: (reason: string): string[] => [
      `${reason} The *ffmpeg* tool was not found on this machine.`,
      'A short video or audio file MagScribe transcribes without it — the browser decoder reads those. Long ' +
        'files, AVI and WMV containers and saving the audio track all need ffmpeg.',
      'On Linux it is almost always in the distribution packages (`ffmpeg`).',
    ],
  },

  settings: {
    language: 'Interface language',
    deleteModel: 'Delete',
    downloadModel: 'Download',
    promptsHint:
      'The instructions the model gets. Replace them with your own, or tweak them as you like. An empty field ' +
      'falls back to the built-in prompt.',
    reset: 'Reset',
    speechEngine: 'Speech model',
    speechEngines: { whisper: 'Local', api: 'API' },
    aiEngine: 'Summary and chapters',
    engines: { claude: 'Claude', codex: 'Codex', off: 'Off' },
    engineGroups: { cli: 'A program on this computer', api: 'API' },
    custom: 'Your own server',
    speechHint: 'Deepgram or any OpenAI-compatible `/audio/transcriptions` with timestamps.',
    summaryHint: 'Any OpenAI-compatible `/chat/completions`.',
    tier: { cheap: 'cheaper', light: 'lighter', smart: 'smarter' },
    baseUrl: 'Address',
    speechModel: 'Transcription model',
    apiModel: 'Summary model',
    apiKey: 'Key',
    keyNone: 'required for hosted services',
    forgetKey: 'Forget the key',
    check: 'Check',
    checking: 'Checking…',
    checkOk: 'answers',
    prompt: {
      summary: 'Summary — the “Process” button',
      chapters: 'Chapters — for building the sections',
      translate: 'Subtitle translation — the “Translate” button',
    },
    translate: 'Subtitle translation',
    translateModes: { off: 'Off', all: 'All languages', pick: 'Choose' },
    recent: 'Recent files',
    recentModes: { on: 'Show', off: 'Hidden' },
    recentHint:
      'The files you transcribed, under the drop zone. A hidden list still fills up; the cross beside a row ' +
      'removes it.',
    keep: 'Keep transcripts',
    keepModes: { off: 'No', '100': 'Last 100', all: 'All' },
    keepHint:
      'The text, subtitles, summary, chapters and translations stay in the app’s folder, and a row under “Recent” ' +
      'opens them as they were. Removing the row deletes them from the disk. “Last 100” also deletes the oldest when a new one ' +
      'is added.',
    translateHint:
      'The “Translate” button on the subtitles screen translates into each language in a request of its own. ' +
      'The speech language is skipped.',
    pickAll: 'All',
    pickNone: 'None',
  },

  about: {
    tagline: 'Transcription of video and audio: text, .srt subtitles and chapter timecodes.',
    version: (version: string): string => `Version ${version}`,
    now: 'Transcribes with',
    credits: 'Made with',
    roles: {
      transcribeCpp: 'the transcription engine',
      whisper: 'the large-v3 and large-v3-turbo models by OpenAI',
      parakeet: 'the model by Moondream, built on NVIDIA Parakeet',
      ffmpeg: 'reads the sound; the system’s own if there is one',
      electron: 'the application shell',
    },
    repo: 'Page on GitHub',
    thirdParty: 'Third-party licences',
    license: 'MagScribe licence (MIT)',
  },

  filter: { video: 'Video', audio: 'Audio', subtitles: 'Subtitles', text: 'Text' },

  error: {
    ffmpegMissing: 'ffmpeg was not found. Install it — without it the sound cannot be read, nor the audio saved.',
    ffmpegBusy: 'A conversion is already running',
    noAudioTrack: 'The file has no audio track',
    tooLongForMemory: (need: string, free: string) =>
      `The recording is too long for the free memory: transcribing it needs ~${need} GB and ~${free} GB is `
      + 'free. Split the file and transcribe the parts, or free some memory and try again.',
    cliMissing: {
      claude: 'The claude command was not found. Install the Claude Code CLI and check that it is on PATH.',
      codex: 'The codex command was not found. Install the Codex CLI and check that it is on PATH.',
    },
    replyTooBig: 'The answer did not fit into 8 MB',
    translationBroken: 'The model did not return every cue — try again',
    noCues: 'The file holds no timed cues',
    emptyText: 'The file is empty',
    documentTooBig: (mb: number): string => `The file is over ${mb} MB — too big for subtitles or text`,
    notUtf8: 'The file is not UTF-8. Save it again as UTF-8 and open it once more.',
    cliTimeout: (cli: string, seconds: number): string => `${cli} did not finish within ${seconds} seconds`,
    summaryOff: 'The summary is switched off in the settings.',
    apiBadUrl: 'The API address must start with https:// (http:// only for localhost), with no login or parameters.',
    apiIncomplete: 'The API needs an address and a model.',
    apiKeyMalformed: 'A key cannot contain spaces or line breaks.',
    noKeyring:
      'There is no system keyring (KWallet or GNOME Keyring), so the key was not saved: without one it would sit '
      + 'on disk in plain text.',
    keyUnreadable: 'The saved key could not be decrypted. Enter it again in the settings.',
    apiUnreachable: (host: string, reason: string): string => `Could not connect to ${host}: ${reason}`,
    apiKeyRejected: (detail: string): string => `The server did not accept the key: ${detail}`,
    apiFailed: (status: number, detail: string): string => `The server answered ${status}: ${detail}`,
    apiEmpty: 'The server answered with no text',
    apiTimeout: (seconds: number): string => `The server did not answer within ${seconds} seconds`,
    noTimestamps: (model: string): string =>
      `The model ${model} returned text without timestamps, and without them there are no subtitles and no `
      + 'chapters. Pick a model that does verbose_json (such as whisper-1), or Deepgram.',
    modelNotLoaded: 'The model is not loaded yet',
    modelDownload: (status: number): string => `The model did not download: huggingface.co answered ${status}`,
    modelCorrupt: 'The downloaded model file is damaged. It was deleted — try again.',
    modelCancelled: 'The model download was cancelled',
  },

  cli: {
    notAFile: (file: string): string => `Not a file: ${file}`,
    noModel: (name: string): string =>
      `The ${name} model is not downloaded yet. Open MagScribe and download it there — the command line `
      + 'downloads nothing.',
    engine: (adapter: string): string => `Engine: ${adapter}`,
    reading: (percent: number): string => `Reading audio: ${percent}%`,
    transcribing: (percent: number): string => `Transcribing: ${percent}%`,
    file: (index: number, total: number, name: string): string => `File ${index} of ${total}: ${name}`,
    summary: 'Writing the summary…',
    chapters: 'Writing the chapters…',
    chaptersApart: 'The subtitles hold several files, each with timings of its own: they make no chapters.',
    translating: (count: number): string => `Translating into ${count} languages`,
    translated: (language: string): string => `Done: ${language}`,
    translateFailed: (language: string, error: string): string => `Not translated, ${language}: ${error}`,
    translateOff: 'Translation is off in the settings: pick the languages in the MagScribe window.',
    exporting: (percent: number): string => `Audio track: ${percent}%`,
    written: (file: string): string => `Written: ${file}`,
    exists: (file: string): string => `The file is already there, not replacing it: ${file}`,
  },

  menu: {
    installCli: 'Install the magscribe command',
    installed: 'The magscribe command is now in /usr/local/bin. Open a new terminal and try magscribe --help.',
    installFailed: (reason: string): string => `Could not install the magscribe command: ${reason}`,
  },
};

export type Strings = typeof uk;

export const STRINGS: Record<UiLang, Strings> = { uk, en };

// Main, and the modules both sides share (api.ts, pcm.ts), have no React to re-render, so they read the language off
// the module: the window sets it here for itself and tells main over `lang:set`. Components read STRINGS directly.
let current: UiLang = 'uk';

export const setUiLang = (lang: UiLang): void => {
  current = lang;
};

export const t = (): Strings => STRINGS[current];

/** `1,4 ГБ` / `1.4 GB`. A decimal only where it says something: past 100 of anything it is noise. */
export const formatSize = (bytes: number, s: Strings): string => {
  const power = bytes > 0 ? Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), s.sizes.length - 1) : 0;
  const value = bytes / 1024 ** power;
  const digits = power === 0 || value >= 100 ? 0 : 1;
  return `${value.toLocaleString(s.locale, { maximumFractionDigits: digits })} ${s.sizes[power]}`;
};
