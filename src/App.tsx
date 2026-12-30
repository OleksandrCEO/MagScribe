import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  AudioLinesIcon,
  CaptionsIcon,
  ChevronDownIcon,
  ClipboardCopyIcon,
  DownloadIcon,
  FileTextIcon,
  FileAudioIcon,
  InfoIcon,
  LanguagesIcon,
  ListOrderedIcon,
  MonitorIcon,
  MoonIcon,
  PlayIcon,
  RotateCcwIcon,
  SettingsIcon,
  SparklesIcon,
  SunIcon,
} from 'lucide-react';
import Markdown from 'react-markdown';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Toaster } from '@/components/ui/sonner';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Textarea } from '@/components/ui/textarea';
import type { Result } from '@/archive';
import { byName, formatSize, languageName, setUiLang, STRINGS, UI_LANGS, type UiLang } from '@/i18n';
import { THEMES, type Decoded, type ExportedAudio, type SelectedFile, type Theme, type Transcription } from '@/ipc';
import { MODELS } from '@/models';
import type { AiTask, Prompts } from '@/prompts';
import {
  AboutDialog,
  ConfirmDialog,
  Dropdown,
  ModelPicker,
  popoverClass,
  SettingsDialog,
  SetupDialog,
} from '@/settings';
import {
  entryKey,
  HISTORY_MODE_KEY,
  HISTORY_MODES,
  KEEP_KEY,
  KEEP_MODES,
  LANG_KEY,
  readHistory,
  readPrompts,
  readSetting,
  readTranslateLangs,
  readTranslateMode,
  SETUP_KEY,
  SPEAKERS_KEY,
  TRANSLATE_MODE_KEY,
  withRecent,
  writeHistory,
  writePrompts,
  writeSetting,
  writeTranslateLangs,
  type HistoryEntry,
  type KeepMode,
  type TranslateMode,
} from '@/storage';
import { decodeInBrowser, SAMPLE_RATE } from '@/pcm';
import { extensionOf, kindOf, sortByKind } from '@/formats';
import { DropZone, RecentList, type Option } from '@/PickScreen';
import { Progress, type Bar } from '@/Progress';
import { ListRow, StatusLink, TranslationList } from '@/TranslationList';
import {
  assembleRun,
  countChapters,
  countCues,
  documentRun,
  hasParts,
  runText,
  timecode,
  toTimedText,
  withSpeakers,
  type Part,
} from '@/subtitles';
import { connectionLabel, type AiSettings } from '@/api';
import { useLocalModel } from '@/useLocalModel';
import { useArchive } from '@/useArchive';
import { finishedOnly, useTranslations } from '@/useTranslations';
import { pieceEngine, SPEECH_LANGS, transcribeInPieces, type Language } from '@/transcribe';
import { cn } from 'cn';
import { errorText, uniqueNames } from '@/lib/utils';

const countWords = (text: string): number => (text.trim() ? text.trim().split(/\s+/).length : 0);

const THEME_KEY = 'theme';

// The labels live in i18n, keyed by the same value — `s.theme[value]`.
const themes: { value: Theme; Icon: typeof SunIcon }[] = [
  { value: 'light', Icon: SunIcon },
  { value: 'system', Icon: MonitorIcon },
  { value: 'dark', Icon: MoonIcon },
];

// One run, five ways to read it. A finished run always lands on the transcript; the rest are a click away.
type View = 'transcript' | 'subtitles' | 'summary' | 'chapters' | 'translations';

type Screen = View | 'pick' | 'audio' | 'files';

// The text panel between the title and the pill, shared by the transcript editor and the rendered summary.
const panelClass =
  'min-h-0 flex-1 overflow-y-auto rounded-2xl border bg-background px-7 py-6 text-[15px] leading-[1.7] scrollbar-inset';

// Under ~790 px the pill cannot hold its labels: the buttons fall back to their icons, and the title carries
// the name for both the tooltip and the accessibility tree.
const wideOnly = 'max-[790px]:hidden';

type PillProps = {
  icon: ReactNode;
  label: string; // the name: the tooltip, the accessible name, and the text on a wide window
  wide?: string; // when a wide window says something longer than the name («Готую конспект…»)
  lead?: boolean; // the one filled button of the row
  disabled?: boolean;
  onClick: () => void;
};

/** Every button in the pill. Icon-only below ~790 px, so the name has to live outside the span. */
const PillButton = ({ icon, label, wide, lead, disabled, onClick }: PillProps) => (
  <Button
    variant={lead ? 'default' : 'ghost'}
    size="lg"
    className={cn('rounded-full', lead ? 'px-4.5' : 'px-3.5')}
    title={label}
    aria-label={label}
    disabled={disabled}
    onClick={onClick}
  >
    {icon}
    <span className={wideOnly}>{wide ?? label}</span>
  </Button>
);

/**
 * What the window is busy with — one at a time, and never two at once, which is what makes this a union and
 * not the six booleans it used to be. Everything downstream reads it: the block above the pill, the stop
 * button, whether the text panel is editable, and whether the machine is allowed to doze off.
 */
type Job =
  // The three ffmpeg runs: one percentage, one source. `reading` decodes the file into samples for the model,
  // `exporting` encodes the track the audio screen shows, `saving` is the same encode from a result screen.
  | { kind: 'reading' | 'exporting' | 'saving'; percent: number; step?: Step }
  // Either engine, piece by piece.
  | { kind: 'transcribing'; percent: number; step?: Step }
  // Who speaks when, over the whole file; a percentage only while the speaker model comes down.
  | { kind: 'speakers'; percent?: number; step?: Step }
  // The summary engine: work too, and minutes of it. A translation counts its languages.
  | { kind: 'ai'; task: AiTask; done?: number; total?: number };

// Which of several files a run is on, counted from 0.
type Step = { index: number; total: number };

// Where a stopped run picks up: a file of the list, and a second of it (only ever past 0 for a single file).
type Resume = { index: number; at: number };

const blankResult = (name: string): Result => ({
  name,
  ready: false,
  text: '',
  segments: [],
  subtitles: '',
  summary: '',
  chapters: '',
  translations: {},
});

const NO_RESULT = blankResult('');

const stem = (name: string): string => name.replace(/\.[^.]+$/, '');

export default function App() {
  const [files, setFiles] = useState<SelectedFile[]>([]); // in the order a run takes them; most often one
  const [merge, setMerge] = useState(false); // several files in one text; without it each has results of its own
  const [asOne, setAsOne] = useState(false); // and in one text as one recording: timings run on, no rules between
  const [fresh, setFresh] = useState(false); // picked and not run yet: a run sent back here shows no file list
  // Hidden is only hidden: the runs are still recorded, so the list is all there when it is shown again.
  const [showHistory, setShowHistory] = useState(() => readSetting(HISTORY_MODE_KEY, HISTORY_MODES, 'on') === 'on');
  const [history, setHistory] = useState<HistoryEntry[]>(readHistory); // runs asked for, newest first
  const [keep, setKeep] = useState<KeepMode>(() => readSetting(KEEP_KEY, KEEP_MODES, '100'));
  const [saved, setSaved] = useState<string[]>([]); // the history entries whose texts are on disk, by key
  const [forgetting, setForgetting] = useState<HistoryEntry | null>(null); // one of them, about to be deleted
  const [dragging, setDragging] = useState(false);
  // Dark by default: this is a window people leave open through a long run, and the system's choice is one click away.
  const [theme, setTheme] = useState<Theme>(() => readSetting(THEME_KEY, THEMES, 'dark'));
  // The interface language. Nothing saved yet means the system's own, which is what a first run should open in.
  const [uiLang, setUiLangState] = useState<UiLang>(() =>
    readSetting(LANG_KEY, UI_LANGS, window.api.systemLang),
  );
  const [dialog, setDialog] = useState<'settings' | 'about' | null>(null);
  // The engines and the API as main keeps them (no key); null for the moment until main answers.
  const [engines, setEngines] = useState<AiSettings | null>(null);
  // Whether the first-run form was answered; until it is, it stands in for «download the model?».
  const [setupDone, setSetupDone] = useState(() => readSetting(SETUP_KEY, ['done'], '') === 'done');
  const [prompts, setPrompts] = useState<Prompts>(readPrompts); // the instructions the summary engine gets
  const [language, setLanguage] = useState<Language>('uk');
  const [speakers, setSpeakers] = useState(() => readSetting(SPEAKERS_KEY, ['on', 'off'], 'off') === 'on');
  const skipSpeakers = useRef(false); // a stop while the voices are told apart drops only that step
  // Opened subtitles are in a language nobody named: none is skipped when translating, the original has no code.
  // The speech language stays as chosen for the next run; a click on it names the opened file's language too.
  const [unknownLang, setUnknownLang] = useState(false);
  const [job, setJob] = useState<Job | null>(null); // the one thing the window is doing, or nothing
  // What the run gives: one result, or one per file when the files are kept separate. `opened` is the one on screen,
  // null while the list of them is; the ref is for a job that ends after the person has gone elsewhere.
  const [results, setResults] = useState<Result[]>([]);
  const [opened, setOpened] = useState<number | null>(0);
  const openedNow = useRef<number | null>(0);
  // A run has put something on screen. Separate from the text because the panel is editable: selecting all
  // and cutting is a legitimate thing to do, and it must not throw the window back to the file picker.
  const [ran, setRan] = useState(false);
  const [elapsed, setElapsed] = useState<number | null>(null); // seconds the last finished run took
  const [translateMode, setTranslateMode] = useState<TranslateMode>(readTranslateMode);
  const [translateLangs, setTranslateLangs] = useState<string[]>(readTranslateLangs); // ticked for `pick`
  const [view, setView] = useState<View>('transcript'); // each result has its own screen over the transcript
  const [audio, setAudio] = useState<ExportedAudio | null>(null);
  const [pending, setPending] = useState(false); // asked to transcribe before the model finished loading
  const [resumeAt, setResumeAt] = useState<Resume | null>(null); // where a stopped run can pick up
  const [confirming, setConfirming] = useState(false); // the stop is one click away from costing the subtitles
  const [closeAsked, setCloseAsked] = useState(false); // main caught a close while a run was in flight
  const [noFfmpeg, setNoFfmpeg] = useState<string | null>(null); // why the «потрібен ffmpeg» window is open
  // Asked on startup and again whenever the «потрібен ffmpeg» window closes; assumed present until main says
  // otherwise. State, not a ref: the progress block reads it to decide whether it has a percentage to show.
  const [ffmpegReady, setFfmpegReady] = useState(true);

  const s = STRINGS[uiLang]; // every line this window shows
  const {
    modelId,
    models,
    gpu,
    recommended,
    started,
    download,
    device,
    modelError,
    modelStage,
    askModel,
    setAskModel,
    retry,
    cancelDownload,
    switchModel,
    allowModel,
    forgetModel,
  } = useLocalModel(engines?.speech === 'whisper');

  const speechLangs = byName(SPEECH_LANGS, uiLang); // the language of the recording, for its dropdown

  // dragenter/dragleave also fire for children, so count the nesting instead of toggling on every event.
  const dragDepth = useRef(0);
  const startedAt = useRef(0);
  // Every job takes a number and a stop moves it on. A cancelled ffmpeg or engine rejects like a broken one, and a
  // stopped job may still answer after the next one has started: its number tells it the answer is not wanted.
  const latestJob = useRef(0);
  const localRun = useRef(true); // the current transcription runs on the local model, not on the API
  const covered = useRef(0); // seconds of audio the text already reaches, counted from the start of the file
  const fileIndex = useRef(0); // the file of the list the run is on
  const parts = useRef<Part[]>([]); // the files a run has finished, which a resumed run keeps
  const pendingFrom = useRef<Resume | undefined>(undefined); // what the click asked for while the model loaded

  const failWith = (error: unknown): void => {
    toast.error(errorText(error));
  };

  const { keepAs, flush: flushArchive } = useArchive({
    results,
    language: unknownLang ? null : language,
    on: keep !== 'off',
    onError: failWith,
  });

  /** Hands out a job's number; the answer is whether a stop has come since. */
  const beginJob = (): (() => boolean) => {
    const mine = ++latestJob.current;
    return () => latestJob.current !== mine;
  };

  const batch = files.length > 1;
  const separate = results.length > 1; // a result per file, in the files' order
  const { text: transcript, segments, subtitles, summary, chapters, translations, name: resultName } =
    (opened === null ? undefined : results[opened]) ?? NO_RESULT;
  // The file on screen: the one opened from the list, the only one, or the first of several.
  const file = files[separate ? (opened ?? 0) : 0] ?? null;
  // What several files in one text are called: the first file's name, and how many more came with it.
  const joinedName = file ? `${stem(file.name)}${batch ? s.ui.andMore(files.length - 1) : ''}` : '';
  const baseName = resultName || joinedName;
  // Several files in one text have no track of their own, nor do subtitles and text.
  const hasTrack = (!batch || (separate && opened !== null)) && file !== null && kindOf(file.name) === 'media';

  const changeAt = (index: number, change: (current: Result) => Partial<Result>): void =>
    setResults((all) => all.map((each, at) => (at === index ? { ...each, ...change(each) } : each)));
  const original = unknownLang ? null : language; // the subtitles' own language, null when nobody knows it

  const {
    rows,
    done: doneTranslations,
    missing,
    openCode,
    open: openTranslation,
    openSrt,
    setOpenCode,
    translate,
    targets,
    saveAll,
    edit: editTranslation,
  } = useTranslations({
    s,
    translations,
    setTranslations: (change) => changeAt(opened ?? 0, (current) => ({ translations: change(current.translations) })),
    subtitles,
    original,
    mode: translateMode,
    langs: translateLangs,
    prompt: prompts.translate,
    baseName,
    work: {
      begin: beginJob,
      show: (done, total) => setJob({ kind: 'ai', task: 'translate', done, total }),
      end: () => setJob(null),
    },
    onError: failWith,
  });

  useEffect(() => {
    void window.api.hasFfmpeg().then(setFfmpegReady);
    // The percentage of whichever ffmpeg run is going on; nothing else in main reports one.
    const unsubscribe = [
      window.api.onAudioProgress((percent) =>
        setJob((current) =>
          current?.kind === 'reading' || current?.kind === 'exporting' || current?.kind === 'saving'
            ? { ...current, percent }
            : current,
        ),
      ),
      window.api.onSpeakersProgress((percent) =>
        setJob((current) => (current?.kind === 'speakers' ? { ...current, percent } : current)),
      ),
      window.api.onCloseAsk(() => setCloseAsked(true)),
    ];

    return () => unsubscribe.forEach((remove) => remove());
  }, []);

  useEffect(() => {
    writeSetting(THEME_KEY, theme);
    window.api.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    openedNow.current = opened;
  }, [opened]);

  useEffect(() => writePrompts(prompts), [prompts]);
  useEffect(() => writeSetting(SPEAKERS_KEY, speakers ? 'on' : 'off'), [speakers]);
  useEffect(() => writeSetting(TRANSLATE_MODE_KEY, translateMode), [translateMode]);
  useEffect(() => writeTranslateLangs(translateLangs), [translateLangs]);
  useEffect(() => writeSetting(KEEP_KEY, keep), [keep]);

  // Asked again when the history changes and when the window comes back to it from a run.
  useEffect(() => {
    if (!ran) void window.api.savedTranscripts(history.map(entryKey)).then(setSaved);
  }, [history, ran]);

  // The engine lives in main with the rest of the API settings; it can only change while the settings are open.
  useEffect(() => {
    if (dialog === null) void window.api.getAiSettings().then(setEngines);
  }, [dialog]);

  // What the window speaks: remembered, read out by a screen reader, and passed on to main, which has its own
  // strings for the open dialog and for the errors it reports.
  useEffect(() => {
    setUiLang(uiLang);
    writeSetting(LANG_KEY, uiLang);
    document.documentElement.lang = uiLang;
    window.api.setLang(uiLang);
  }, [uiLang]);

  // ffmpeg or the engine holding the file: this is what freezes the text and what the stop button can stop.
  const running = job !== null && job.kind !== 'ai';
  // The summary run counts as work too: it lasts minutes, the machine must not doze off in it, closing the
  // window has to ask, and nothing new may start underneath it and then be overwritten by its answer.
  const busy = job !== null;
  // The transcription goes to an API: no model to load or to ask about.
  const viaApi = engines !== null && engines.speech !== 'whisper';

  const stopDragging = (): void => {
    dragDepth.current = 0;
    setDragging(false);
  };

  /** Puts a result on screen, its text first; null is the list of them. */
  const openResult = (index: number | null): void => {
    setOpened(index);
    setOpenCode(null);
    setView('transcript');
  };

  const clearResults = (): void => {
    flushArchive();
    keepAs(null);
    setResults([]);
    openResult(0);
    setRan(false);
    setElapsed(null);
    setAudio(null);
    setResumeAt(null);
    // A click still waiting for the model was about the old file: it must not start on the new one.
    setPending(false);
    pendingFrom.current = undefined;
    setUnknownLang(false);
  };

  /**
   * Subtitles or plain text: no engine, the file is the result. Subtitles open on their own screen with the text
   * a crumb away, rebuilt as a clean .srt (a .vtt included), so the translation reads them like a run's own.
   */
  const openDocument = async (doc: SelectedFile, kind: 'subtitles' | 'text'): Promise<void> => {
    let bytes: Uint8Array;
    try {
      bytes = await window.api.readBytes(doc.path);
    } catch (error) {
      failWith(error);
      return;
    }
    const run = documentRun(bytes, kind);
    if (run === null) {
      toast.error(s.error.notUtf8);
      return;
    }
    if (run.text === '') {
      toast.error(kind === 'subtitles' ? s.error.noCues : s.error.emptyText);
      return;
    }

    setFiles([doc]);
    setFresh(false);
    clearResults();
    const { text, segments: lines, srt } = run;
    const asOpened = [{ ...blankResult(stem(doc.name)), ready: true, text, segments: lines, subtitles: srt }];
    setResults(asOpened);
    keepAs({ key: entryKey([doc]), asOpened });
    setRan(true);
    if (kind === 'subtitles') {
      setView('subtitles');
      setUnknownLang(true);
    }
    remember(withRecent(history, [doc], keep));
  };

  /** A history entry: its texts as they were left when they are on disk, its files to run otherwise. */
  const openEntry = async (entry: HistoryEntry): Promise<void> => {
    const key = entryKey(entry);
    const run = await window.api.readTranscript(key);
    if (run === null) {
      pickFiles(entry, true);
      return;
    }
    setFiles(entry);
    setFresh(false);
    clearResults();
    setResults(run.results);
    openResult(run.results.length > 1 ? null : 0);
    setRan(true);
    keepAs({ key, asOpened: run.results });
    const kind = kindOf(entry[0].name);
    if (kind === 'subtitles') setView('subtitles'); // where the file itself opens
    // The translations skip the recording's language, and another run of these files would take it. Opened subtitles
    // are in a language nobody named, unless it was picked since.
    if (kind === 'media' || run.language !== null) setLanguage(run.language);
    else setUnknownLang(true);
  };

  /**
   * Every way in (a drop, the dialog, the history) comes through here, so this is the one format check. Media
   * joins a list still being put together, in the order given; anything else, or `replace`, starts a new one.
   * Subtitles and text open alone: they are a result already, not something to queue.
   */
  const pickFiles = (chosen: SelectedFile[], replace = false): void => {
    const { media, documents, unsupported } = sortByKind(chosen);
    unsupported.forEach((each) => toast.error(s.toast.unsupported(each.name)));
    const [doc] = documents;
    if (doc && documents.length === 1 && media.length === 0) {
      void openDocument(doc, kindOf(doc.name) === 'subtitles' ? 'subtitles' : 'text');
      return;
    }
    if (doc) toast.error(s.toast.alone);
    if (media.length === 0) return;

    const base = replace || !showCard ? [] : files;
    const added = media.filter(({ path }, index) => media.findIndex((each) => each.path === path) === index);
    setFiles([...base, ...added.filter(({ path }) => !base.some((each) => each.path === path))]);
    setFresh(true);
    clearResults();
  };

  const startOver = (): void => {
    setFiles([]);
    clearResults();
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    stopDragging();

    // A drop mid-run would wipe the result the engine is still streaming into.
    const dropped = Array.from(event.dataTransfer.files);
    if (dropped.length === 0 || busy) return;
    pickFiles(dropped.map((each) => ({ path: window.api.getPathForFile(each), name: each.name, size: each.size })));
  };

  const chooseFile = async (): Promise<void> => {
    try {
      pickFiles(await window.api.selectFiles());
    } catch (error) {
      failWith(error);
    }
  };

  /** The history from now on. An entry that is not in it any more takes its texts on disk with it. */
  const remember = (entries: HistoryEntry[]): void => {
    const left = new Set(entries.map(entryKey));
    const gone = history.map(entryKey).filter((key) => !left.has(key));
    if (gone.length > 0) window.api.deleteTranscripts(gone).catch(failWith);
    setHistory(entries);
    writeHistory(entries);
  };

  const forget = (entry: HistoryEntry): void =>
    remember(history.filter((each) => entryKey(each) !== entryKey(entry)));

  const switchHistory = (show: boolean): void => {
    setShowHistory(show);
    writeSetting(HISTORY_MODE_KEY, show ? 'on' : 'off');
  };

  /** Stops whatever is running and keeps whatever it has already produced. */
  const stop = (): void => {
    setConfirming(false);
    // The text is there by now: the stop drops only the speakers, and the run ends with the text as it is.
    if (job?.kind === 'speakers') {
      skipSpeakers.current = true;
      window.api.stopLocal();
      return;
    }
    latestJob.current += 1;
    setJob(null);
    // A summary run has nothing to resume: cancel it and drop its answer. A stopped translation keeps the finished
    // languages and forgets the rest, so «Перекласти» offers them again.
    if (job?.kind === 'ai') {
      window.api.cancelEngines();
      setResults((all) => all.map((each) => ({ ...each, translations: finishedOnly(each.translations) })));
      return;
    }
    window.api.cancelAudio(); // kills ffmpeg if we are still converting
    // Either way the run in flight resolves with nothing: the piece in flight is dropped, the model stays loaded.
    pieceEngine(window.api, localRun.current).stop();

    // Only a transcription has a place to pick up from: an export or a save stopped after a finished run would
    // offer to «continue» from the end of the file and wipe the results for it.
    if (job?.kind !== 'reading' && job?.kind !== 'transcribing') {
      toast.info(s.toast.stopped);
      return;
    }
    // Several files pick up at the start of the one in flight: the files before it are done, and a part of one
    // would leave a hole in the subtitles. A single file picks up where its text got to.
    if (batch) {
      setResumeAt({ index: fileIndex.current, at: 0 });
      toast.info(s.toast.stoppedAtFile(fileIndex.current + 1));
      return;
    }
    const reached = covered.current;
    setResumeAt(reached > 0 ? { index: 0, at: reached } : null);
    toast.info(reached > 0 ? s.toast.stoppedAt(timecode(reached)) : s.toast.stopped);
  };

  /**
   * Samples for the engine. ffmpeg does it when the machine has one — it streams, reports a percentage and
   * reads anything. Without it the browser's own decoder stands in: it holds the whole file in memory and only
   * knows the containers Chromium can demux, which is enough for the short clips this case is about.
   */
  const readSamples = async (path: string, from?: number): Promise<Decoded> => {
    if (ffmpegReady) return window.api.extractAudio(path, from);

    const samples = await decodeInBrowser(await window.api.readBytes(path));
    // ffmpeg seeks before decoding; here the whole file is already decoded, so a resumed run just skips ahead.
    return {
      samples: from ? samples.subarray(Math.floor(from * SAMPLE_RATE)) : samples,
      duration: samples.length / SAMPLE_RATE,
    };
  };

  /**
   * A file's text with its speakers named. A failure costs the speakers, not the text: it is said, and the file
   * comes back as it was; so does a stop, which in this step means «without speakers».
   */
  const withVoices = async (file: Transcription, samples: Float32Array, at?: Step): Promise<Transcription> => {
    setJob({ kind: 'speakers', step: at });
    skipSpeakers.current = false;
    try {
      return withSpeakers(file, await window.api.diarize(samples, true), s.speakers.name);
    } catch (error) {
      if (!skipSpeakers.current) failWith(error);
      return file;
    }
  };

  /**
   * The files one after another, every one through the same read and the same engine. Separate, each has a result of
   * its own and the list of them is on screen; otherwise they make one text and one .srt, where each file keeps its
   * name and its own timings, or, as one recording, the timings run on.
   * `from` picks a stopped run up: at a file of the list, or at a second of a single file, keeping what is done.
   */
  const startTranscription = async (from?: Resume, local = true): Promise<void> => {
    const list = files;
    if (list.length === 0) return;
    const several = list.length > 1;
    const apart = several && !merge;
    const merged = several && merge && asOne;
    localRun.current = local;

    const resuming = from !== undefined;
    const first = from?.index ?? 0;
    const done = resuming ? parts.current.slice(0, first) : [];
    // A single file picked up mid-way: its text so far stays, the rest is appended, and its timings are lost —
    // half an .srt is worse than none.
    const kept = from !== undefined && from.at > 0 ? `${transcript.trimEnd()} ` : '';
    const nameAt = (index: number): string | undefined => (several ? list[index].name : undefined);
    const step = (index: number): Step | undefined => (several ? { index, total: list.length } : undefined);
    const show = (finished: Pick<Part, 'name' | 'text'>[]): void => {
      changeAt(0, () => ({ text: runText(finished, merged) }));
      setRan(true);
    };
    if (!resuming) clearResults();
    keepAs({ key: entryKey(list) });
    if (!apart) {
      // A resumed run keeps the text it has; what was made out of that text is about to be out of date.
      setResults([{ ...blankResult(joinedName), text: resuming ? transcript : '' }]);
      openResult(0);
    } else if (!resuming) {
      setResults(uniqueNames(list.map((each) => stem(each.name))).map(blankResult));
      openResult(null);
      setRan(true); // the list is on screen from the start: it says which file is on
    }
    // A run that broke on one file of several keeps the files before it, and can pick up at the broken one. A
    // single file picks up where its text got to, as after a stop: a failed request need not cost the whole file.
    const keepDone = (index: number): void => {
      if (!several) {
        setResumeAt(covered.current > 0 ? { index: 0, at: covered.current } : null);
        return;
      }
      if (!apart && done.length > 0) show(done);
      setResumeAt({ index, at: 0 });
    };

    const stopped = beginJob();
    setPending(false);
    // A click or the effect that waits for the model calls this, never a render; the compiler loses track of that.
    // eslint-disable-next-line react-hooks/purity
    startedAt.current = Date.now();
    try {
      for (let index = first; index < list.length; index += 1) {
        const at = index === first ? (from?.at ?? 0) : 0;
        fileIndex.current = index;
        covered.current = at;
        setJob({ kind: 'reading', percent: 0, step: step(index) });
        let decoded: Decoded;
        try {
          decoded = await readSamples(list[index].path, at > 0 ? at : undefined);
        } catch (error) {
          // A killed ffmpeg rejects like a broken one. With no ffmpeg at all, a failure here means the browser
          // could not read this particular file, and the answer to that is the same window as a missing binary.
          if (!stopped()) {
            if (ffmpegReady) failWith(error);
            else setNoFfmpeg(s.ffmpegDialog.cannotRead);
            keepDone(index);
          }
          return;
        }
        if (stopped()) return; // the stop caught up while ffmpeg was finishing

        setJob({ kind: 'transcribing', percent: 0, step: step(index) });
        const result = await transcribeInPieces(pieceEngine(window.api, local), decoded.samples, language, {
          onProgress: (percent, reached) => {
            setJob({ kind: 'transcribing', percent, step: step(index) });
            covered.current = at + reached;
          },
          // Once a piece, not a token: every one is painted, so a stop or a failure leaves the text as far as
          // `covered` says it goes.
          onPartial: (text) => {
            if (!apart) show([...done, { name: nameAt(index), text: kept + text }]);
          },
        });
        if (!result) return; // stopped, or the model went away — the stop and the status line already said so

        // A file picked up mid-way has lost its timings, and with them anything to hang the voices on.
        const named = speakers && at === 0 ? await withVoices(result, decoded.samples, step(index)) : result;
        if (stopped()) return;
        const part = { text: kept + named.text, segments: at > 0 ? [] : named.segments, duration: decoded.duration };
        done.push({ ...part, name: nameAt(index) });
        parts.current = [...done];
        if (apart) {
          const { text, segments: lines, srt } = assembleRun([part], false);
          changeAt(index, () => ({ ready: true, text, segments: lines, subtitles: srt }));
        }
      }

      const run = assembleRun(done, merged);
      if (!apart) {
        const timed = kept ? { segments: [], subtitles: '' } : { segments: run.segments, subtitles: run.srt };
        changeAt(0, () => ({ ready: true, text: run.text, ...timed }));
        setRan(true);
      }
      setResumeAt(null);
      // eslint-disable-next-line react-hooks/purity -- see startedAt above
      setElapsed(Math.round((Date.now() - startedAt.current) / 1000));
      window.api.notify('MagScribe', s.toast.transcribed(s.words(countWords(run.text))));
    } catch (error) {
      failWith(error);
      keepDone(fileIndex.current);
    } finally {
      if (!stopped()) setJob(null); // a stopped run's job is gone already, and the next run's is not its to clear
    }
  };

  /** Starts the run, or arranges for it: the model may still be loading, or not be downloaded at all yet. */
  const startOrWait = (from?: Resume): void => {
    pendingFrom.current = from;
    if (files.length > 0) remember(withRecent(history, files, keep));
    setFresh(false);
    if (viaApi || device) {
      void startTranscription(from, !viaApi);
      return;
    }
    setPending(true);
    if (!started && modelId) setAskModel(modelId); // nothing loading yet: ask before anything is downloaded
  };

  /**
   * The first-run form answered. The model is downloaded on that word; with an API, a waiting click goes on
   * straight away. A click waiting for the model goes on when it has loaded, as after «download the model?».
   */
  const finishSetup = (settings: AiSettings): void => {
    writeSetting(SETUP_KEY, 'done');
    setSetupDone(true);
    setEngines(settings);
    if (settings.speech === 'whisper') {
      allowModel();
      return;
    }
    setAskModel(null);
    if (!pending) return;
    setPending(false);
    void startTranscription(pendingFrom.current, false);
  };

  // «Not now» to either question also calls off a click that was waiting for the model.
  const declineModel = (): void => {
    setAskModel(null);
    setPending(false);
  };

  const convertToAudio = async (): Promise<void> => {
    if (!file) return;
    if (!ffmpegReady) {
      setNoFfmpeg(s.ffmpegDialog.forTrack);
      return;
    }

    clearResults();
    setFresh(false); // the list is not being put together any more: a drop on the audio screen starts a new one
    const stopped = beginJob();
    setJob({ kind: 'exporting', percent: 0 });
    try {
      const track = await window.api.exportAudio(file.path);
      if (stopped()) return; // stopped mid-encode: do not throw the window onto the audio screen
      setAudio(track);
    } catch (error) {
      if (!stopped()) failWith(error);
    } finally {
      if (!stopped()) setJob(null);
    }
  };

  /**
   * Hands over the audio track from a result screen. Nothing kept it: the transcription decodes the file into
   * samples, gives them to the engine and lets them go, so the track is encoded now — and deliberately without
   * touching `audio`, which would send the window to the export screen and take the results off it.
   */
  const saveTrack = async (): Promise<void> => {
    if (!file) return;
    if (!ffmpegReady) {
      setNoFfmpeg(s.ffmpegDialog.forTrack);
      return;
    }

    const stopped = beginJob();
    setJob({ kind: 'saving', percent: 0 });
    try {
      const track = audio ?? (await window.api.exportAudio(file.path));
      if (stopped()) return; // stopped mid-encode: a save dialog nobody asked for is worse than nothing
      await save(window.api.saveAudio(track.path, `${baseName}.ogg`));
    } catch (error) {
      if (!stopped()) failWith(error);
    } finally {
      if (!stopped()) setJob(null);
    }
  };

  const copy = (text: string): void =>
    void window.api.copyText(text).then(
      (copied) => (copied ? toast.success(s.toast.copied) : toast.error(s.toast.clipboardRefused)),
      failWith,
    );

  const save = async (saved: Promise<boolean>): Promise<void> => {
    try {
      if (await saved) toast.success(s.toast.saved);
    } catch (error) {
      failWith(error);
    }
  };

  /** The files of the list into one folder: the texts, the subtitles, or both. */
  const saveResults = async (chosen: { name: string; text: string }[]): Promise<void> => {
    try {
      const saved = await window.api.saveFiles(chosen);
      if (saved !== null) toast.success(s.toast.savedFiles(saved));
    } catch (error) {
      failWith(error);
    }
  };

  // Both stages run on the summary engine in main: a summary of the plain text, chapters of the timed lines.
  const runAi = async (task: 'summary' | 'chapters'): Promise<void> => {
    const index = opened ?? 0;
    const stopped = beginJob();
    setJob({ kind: 'ai', task });
    try {
      const text = await window.api.runAi(
        task,
        task === 'summary' ? transcript : toTimedText(segments),
        prompts[task],
      );
      if (stopped()) return; // stopped while the engine was writing: the answer is not wanted any more
      changeAt(index, () => ({ [task]: text }));
      if (openedNow.current === index) setView(task); // the answer waits with its file when another one is open
    } catch (error) {
      if (stopped()) return; // our own kill, not a failure
      failWith(error);
    } finally {
      if (!stopped()) setJob(null);
    }
  };

  // Main keeps the machine awake while this is true, and asks before closing the window.
  useEffect(() => {
    window.api.setWorking(busy);
  }, [busy]);

  // Loading the model takes a few seconds on every start — let the click wait for it instead of the person.
  useEffect(() => {
    if (!pending || device === null || busy) return;
    // The wait is over, and clearing the flag is what keeps this effect from firing again.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPending(false);
    void startTranscription(pendingFrom.current);
    // startTranscription is a new function on every render; the flag above, not its identity, decides when
    // this runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, device, busy]);

  /** Where a file with no result yet has got to, for the list; a stopped run leaves the rest untranscribed. */
  const fileState = (index: number): 'queued' | 'running' | 'none' => {
    const step = job === null || job.kind === 'ai' ? undefined : job.step;
    if (step === undefined || index < step.index) return 'none';
    return index === step.index ? 'running' : 'queued';
  };

  const ofFiles = (step?: Step): string => (step ? s.job.ofFiles(step.index + 1, step.total) : '');

  /** The job in words, or — when there is no job — whatever the model itself is still doing. */
  const barFor = (current: Job | null): Bar | null => {
    if (current === null) {
      if (modelStage === 'downloading') return { label: s.job.downloading, value: download };
      if (modelStage === 'preparing') return { label: s.status.preparing };
      return null;
    }
    switch (current.kind) {
      case 'reading':
        // The browser decoder reports nothing on its way; only ffmpeg has a percentage to show.
        return { label: s.job.readingAudio + ofFiles(current.step), value: ffmpegReady ? current.percent : undefined };
      case 'exporting':
      case 'saving':
        return { label: s.job.audioFile, value: current.percent };
      case 'transcribing':
        return { label: s.job.transcribing + ofFiles(current.step), value: current.percent };
      case 'speakers':
        return current.percent === undefined
          ? { label: s.job.speakers + ofFiles(current.step) }
          : { label: s.job.speakersModel, value: current.percent };
      case 'ai':
        if (current.task === 'translate') {
          const { done = 0, total = 1 } = current;
          return { label: s.job.translating(done, total), value: (done / total) * 100 };
        }
        return { label: current.task === 'summary' ? s.job.summary : s.job.chapters };
    }
  };

  const bar = barFor(job);
  // The bar is the model's own download, with no job in front of it: its cross cancels the download.
  const downloadingModel = job === null && modelStage === 'downloading';

  /** Drops the download, and with it a click that was waiting for the model to arrive. */
  const cancelModel = (): void => {
    setPending(false);
    cancelDownload();
  };

  const status = busy
    ? s.status.awake
    : viaApi || device
      ? ran || audio
        ? s.status.done
        : viaApi
          ? s.status.api
          : s.status.modelReady
      : modelStage === 'absent'
        ? s.status.modelAbsent
        : modelStage === 'downloading'
          ? s.status.downloading
          : s.status.preparing; // also what the few milliseconds of `checking` say

  // What does the transcription and how, for the status line and the About window.
  const engineLine = viaApi
    ? connectionLabel(engines.apis.speech)
    : device;
  // A Whisper that failed is no news while the API transcribes.
  const shownError = viaApi ? null : modelError;

  // What the window is about right now: picking a file, reading what a run produced, or holding an exported track.
  const stage = audio || job?.kind === 'exporting' ? 'audio' : ran || running ? 'text' : 'pick';
  // Nothing switches the view by itself: a run ends on the transcript, and the pill opens the rest.
  const screen: Screen = stage === 'text' ? (opened === null ? 'files' : view) : stage;
  const finished = results.filter(({ ready }) => ready);
  const textFiles = finished.map(({ name, text }) => ({ name: `${name}.txt`, text }));
  const srtFiles = finished.flatMap(({ name, segments: lines, subtitles: srt }) =>
    lines.length > 0 ? [{ name: `${name}.srt`, text: srt }] : [],
  );
  const done = transcript !== '' && !running; // the text can still be copied and saved while the engine thinks
  const onSubtitles = screen === 'subtitles'; // the text screen and the .srt screen share one set of buttons

  // Electron takes the window title from the document, so the taskbar can say which screen is open.
  // The page name leads the system title bar, the app name follows it, the way a browser tab reads.
  const screenTitle = job?.kind === 'exporting'
    ? s.screen.conversion
    : job?.kind === 'reading' || job?.kind === 'transcribing' || job?.kind === 'speakers'
      ? s.screen.transcription
      : { pick: '', ...s.screen }[screen];

  useEffect(() => {
    document.title = screenTitle ? `${screenTitle} — MagScribe` : 'MagScribe';
  }, [screenTitle]);
  // Transcript, .srt, chapters and one translation are editable texts; only the source differs.
  const showList = screen === 'translations' && openTranslation?.state !== 'done';
  const panelText =
    screen === 'subtitles'
      ? subtitles
      : screen === 'chapters'
        ? chapters
        : screen === 'translations'
          ? openSrt
          : transcript;
  const setPanelText = (text: string): void => {
    if (screen === 'translations') editTranslation(text);
    else changeAt(opened ?? 0, () => ({ [screen === 'subtitles' || screen === 'chapters' ? screen : 'text']: text }));
  };

  /** Somewhere up the trail; a translation left open is closed on the way, so the list is what comes back. */
  const go = (to: View): void => {
    setOpenCode(null);
    setView(to);
  };

  // The way back, under the title: the screens this one was opened from, each a link.
  const textCrumb = { label: s.screen.transcript, onClick: () => go('transcript') };
  const subtitlesCrumb = { label: s.screen.subtitles, onClick: () => go('subtitles') };
  const filesCrumb = { label: s.screen.files, onClick: () => openResult(null) };
  const within =
    screen === 'subtitles' || screen === 'summary'
      ? [textCrumb]
      : screen === 'chapters'
        ? [textCrumb, subtitlesCrumb]
        : screen === 'translations'
          ? [
              textCrumb,
              subtitlesCrumb,
              ...(showList ? [] : [{ label: s.screen.translations, onClick: () => go('translations') }]),
            ]
          : [];

  const trail = separate && screen !== 'files' ? [filesCrumb, ...within] : within;

  // The history steps aside while the list shows the picked files. With the history off, a run that stopped or
  // failed before any text keeps the list on screen: nothing else would show what «Транскрибувати» is about to take.
  const showCard = files.length > 0 && (fresh || (!showHistory && stage === 'pick'));

  const mergeOptions: Option[] = [
    { label: s.ui.merge, hint: merge ? s.ui.mergeOn : s.ui.mergeOff, on: merge, onChange: setMerge },
    ...(merge ? [{ label: s.ui.asOne, hint: s.ui.asOneHint, on: asOne, onChange: setAsOne, nested: true }] : []),
  ];
  const runOptions: Option[] = [
    { label: s.speakers.title, hint: s.speakers.hint, on: speakers, onChange: setSpeakers },
    ...(batch ? mergeOptions : []),
  ];

  const dropZone: ReactNode = (
    <DropZone
      s={s}
      dragging={dragging}
      onChoose={chooseFile}
      list={showCard ? { files, onChange: setFiles } : null}
      options={showCard ? runOptions : []}
    />
  );

  const recent: ReactNode = showHistory && history.length > 0 && !showCard && (
    <RecentList
      s={s}
      history={history}
      current={files}
      saved={saved}
      onOpen={(entry) => void openEntry(entry).catch(failWith)}
      onRerun={(entry) => pickFiles(entry, true)}
      onForget={(entry) => (saved.includes(entryKey(entry)) ? setForgetting(entry) : forget(entry))}
    />
  );

  /** The tail every result screen shares: the text out as a copy, and the text out as a file. */
  const takeOut = (out: { text: string; file: string; label: string; lead?: boolean; disabled?: boolean }): ReactNode => (
    <>
      <PillButton
        icon={<ClipboardCopyIcon />}
        label={s.pill.copy}
        disabled={out.disabled}
        onClick={() => copy(out.text)}
      />
      <PillButton
        icon={<DownloadIcon />}
        label={out.label}
        lead={out.lead}
        disabled={out.disabled}
        onClick={() => save(window.api.saveText(out.text, out.file))}
      />
    </>
  );

  const aiOn = engines !== null && engines.engine !== 'off'; // the summary engine also does chapters and translations

  /**
   * The lead button of a result the summary engine writes: the run that writes it, then the way to it. It follows
   * what is on screen — the text leads to a summary, the .srt to chapters.
   */
  const aiButton = (
    task: 'summary' | 'chapters',
    result: string,
    icon: ReactNode,
    label: { open: string; run: string; running: string },
    ready = true, // what the engine reads is there: chapters need the timings
  ): ReactNode =>
    result ? (
      <PillButton lead icon={icon} label={label.open} disabled={!done} onClick={() => setView(task)} />
    ) : (
      <PillButton
        lead
        icon={icon}
        label={label.run}
        wide={job?.kind === 'ai' && job.task === task ? label.running : undefined}
        disabled={!done || !ready || job?.kind === 'ai'}
        onClick={() => runAi(task)}
      />
    );

  /** The line under the title: what is on screen, in numbers. */
  const metaLine = (on: Screen): string | null => {
    switch (on) {
      case 'summary':
        return `${s.screen.summary} · ${s.words(countWords(summary))}`;
      case 'subtitles':
        return `${s.screen.subtitles} · SRT · ${s.cues(segments.length)}`;
      case 'chapters':
        return `${s.screen.chapters} · ${s.chapters(countChapters(chapters))}`;
      case 'translations':
        return showList || openCode === null
          ? `${s.screen.translations} · ${s.languages(rows.length + 1)}`
          : `${languageName(openCode, uiLang)} · SRT · ${s.cues(countCues(openSrt))}`;
    }
    if (audio) return `OGG · Opus · ${formatSize(audio.size, s)}`;
    if (batch && on !== 'files' && separate) return s.words(countWords(transcript));
    if (batch) return `${on === 'files' ? '' : `${s.files(files.length)} · `}${formatSize(files.reduce((sum, each) => sum + each.size, 0), s)}`;
    return file && `${formatSize(file.size, s)} · ${extensionOf(file.name).toUpperCase()}`;
  };

  // The API engine does not need the model, so a model that failed to load does not stop it.
  const cannotStart = !file || busy || pending || engines === null || (modelStage === 'failed' && !viaApi);
  const transcribeButton = (lead: boolean): ReactNode => (
    <PillButton
      lead={lead}
      icon={<AudioLinesIcon />}
      label={s.pill.transcribe}
      wide={busy && stage === 'text' ? s.pill.transcribing : pending ? s.pill.waitingForModel : undefined}
      disabled={cannotStart}
      onClick={() => startOrWait()}
    />
  );

  const resumeButton: ReactNode = resumeAt !== null && (
    <PillButton
      icon={<PlayIcon />}
      label={batch ? s.pill.resumeFile(resumeAt.index + 1) : s.pill.resumeFrom(timecode(resumeAt.at))}
      disabled={cannotStart}
      onClick={() => startOrWait(resumeAt)}
    />
  );

  return (
    // One provider for every tooltip in the window: the title's track button and the speech languages.
    <TooltipProvider delay={350}>
      {/* The whole window takes drops: the zone is what lights up, but dropping beside it must not navigate away. */}
      <div
        className="relative h-screen overflow-hidden"
        onDragEnter={() => {
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => {
          dragDepth.current -= 1;
          if (dragDepth.current <= 0) stopDragging();
        }}
        onDrop={handleDrop}
      >
        {stage === 'pick' ? (
          // Two equal halves around the zone keep it in the middle; the history sits in the lower one, above the pill.
          // pt-14 clears the top bar and pb-24 the pill, pb-33 the progress block over it too (the model loading):
          // a long file list may take everything in between. The history asks for the height of its five rows and a hair
          // (basis-58): a lower window first takes the space above the zone, then rows of the history.
          <div className={cn('absolute inset-0 flex flex-col items-center px-6 pt-14', bar ? 'pb-33' : 'pb-24')}>
            <div className={cn('flex-1', recent && 'shrink-9999 basis-58')} />
            {dropZone}
            <div
              className={cn('flex w-120 max-w-full flex-1 flex-col justify-center', recent && 'basis-58 @container-size')}
            >
              {recent}
            </div>
          </div>
        ) : (
          // The text scrolls inside its own panel: the top bar, the pill and the progress block stay put.
          <div className={cn('absolute inset-0 flex flex-col px-6 pt-22', bar ? 'pb-33' : 'pb-24')}>
            <div className="mx-auto flex min-h-0 w-170 max-w-full flex-1 flex-col">
              <div className="mb-1.5 flex items-center justify-center gap-2">
                <h1 className="min-w-0 text-center text-[26px] leading-tight font-semibold tracking-[-0.02em] break-words">
                  {screen === 'files' ? s.files(results.length) : baseName}
                </h1>
                {/* The export screen has its own save button; everywhere else the track hides behind this one. */}
                {stage !== 'audio' && hasTrack && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          aria-label={s.ui.saveTrack}
                          disabled={busy}
                          onClick={() => void saveTrack()}
                          className={cn(
                            'flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground',
                            'transition-colors hover:bg-muted hover:text-foreground',
                            'disabled:pointer-events-none disabled:opacity-40',
                          )}
                        >
                          <DownloadIcon className="size-4" />
                        </button>
                      }
                    />
                    <TooltipContent>{s.ui.saveTrack}</TooltipContent>
                  </Tooltip>
                )}
              </div>
              <p className="mb-6 text-center text-[13px] text-muted-foreground">
                {trail.map(({ label, onClick }) => (
                  <span key={label}>
                    <button
                      type="button"
                      className={cn(
                        'underline decoration-border underline-offset-[3px] transition-colors',
                        'hover:text-foreground',
                      )}
                      onClick={onClick}
                    >
                      {label}
                    </button>
                    <span className="px-1.5" aria-hidden>
                      ›
                    </span>
                  </span>
                ))}
                {metaLine(screen)}
                {(screen === 'files' || (screen === 'transcript' && !separate)) &&
                  elapsed !== null &&
                  s.ui.transcribedIn(
                    timecode(elapsed),
                    s.words(results.reduce((sum, { text }) => sum + countWords(text), 0)),
                  )}
              </p>

              {screen === 'audio' ? (
                audio && (
                  <div className="flex items-center justify-center gap-3 text-muted-foreground">
                    <FileAudioIcon className="size-5" strokeWidth={1.75} />
                    <span>{s.ui.audioReady}</span>
                  </div>
                )
              ) : screen === 'summary' ? (
                <div className={cn(panelClass, 'markdown')}>
                  <Markdown>{summary}</Markdown>
                </div>
              ) : screen === 'files' ? (
                <div className={cn(panelClass, 'px-3 py-3')}>
                  {results.map(({ name, ready, text }, index) => (
                    <ListRow
                      key={name}
                      name={name}
                      status={ready ? s.words(countWords(text)) : s.fileState[fileState(index)]}
                      onClick={ready ? () => openResult(index) : undefined}
                    />
                  ))}
                </div>
              ) : showList ? (
                <TranslationList
                  s={s}
                  lang={uiLang}
                  className={cn(panelClass, 'px-3 py-3')}
                  original={original}
                  subtitles={subtitles}
                  rows={rows}
                  translations={translations}
                  onOriginal={() => go('subtitles')}
                  onOpen={setOpenCode}
                  onPickLanguages={() => setDialog('settings')}
                />
              ) : (
                // All three are editable in place — misheard names, subtitle wording before YouTube, clumsy
                // chapter titles. The engine still streams into the transcript while it runs, so that one waits.
                <Textarea
                  className={cn(
                    panelClass,
                    'field-sizing-fixed resize-none border-border focus-visible:ring-0 md:text-[15px] dark:bg-background',
                  )}
                  value={panelText}
                  readOnly={running}
                  onChange={(event) => setPanelText(event.target.value)}
                />
              )}
            </div>
          </div>
        )}

        {stage !== 'pick' && dragging && !busy && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/80 pb-15 backdrop-blur-sm">
            {dropZone}
          </div>
        )}

        {/* The name is the menu: one trigger instead of a tool hung on the brand mark. The negative margin keeps
            the row as tall as the text, so nothing else in the corner moves. */}
        <button
          type="button"
          popoverTarget="app-menu"
          className={cn(
            'absolute top-[14px] left-4 flex items-center gap-2 rounded-[9px] px-2 py-1.5',
            'text-muted-foreground transition-colors hover:bg-muted/60',
          )}
        >
          <AudioLinesIcon className="size-4" />
          <span className="text-[13px] font-medium text-foreground">MagScribe</span>
          <ChevronDownIcon className="size-3.5" />
        </button>

        {/* A native popover: the top layer, Esc and click-outside come from the platform, so there is no JS here. */}
        <div
          id="app-menu"
          popover="auto"
          className={cn('fixed top-12 left-4 m-0 w-56', popoverClass)}
        >
          {([
            ['settings', s.ui.settings, SettingsIcon],
            ['about', s.ui.about, InfoIcon],
          ] as const).map(([target, label, Icon]) => (
            <button
              key={target}
              type="button"
              popoverTarget="app-menu"
              popoverTargetAction="hide"
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-muted"
              onClick={() => setDialog(target)}
            >
              <Icon className="size-4 text-muted-foreground" />
              {label}
            </button>
          ))}
        </div>

        <div className="absolute top-4 right-5 flex items-center gap-2">
          {stage !== 'pick' && !busy && (
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={startOver}>
              <RotateCcwIcon /> {s.ui.startOver}
            </Button>
          )}
          <div className="flex items-center gap-0.5 rounded-[10px] border bg-background p-[3px]">
            {themes.map(({ value, Icon }) => (
              <Button
                key={value}
                variant="ghost"
                size="icon-xs"
                title={s.theme[value]}
                aria-label={s.theme[value]}
                aria-pressed={theme === value}
                className={cn(
                  'size-6.5 rounded-[7px] text-muted-foreground',
                  theme === value && 'bg-muted text-foreground',
                )}
                onClick={() => setTheme(value)}
              >
                <Icon className="size-3.5" />
              </Button>
            ))}
          </div>
        </div>

        {bar && (
          <Progress
            bar={bar}
            cancel={
              busy
                ? {
                    label: s.ui.stop,
                    // Only a run that is decoding has something to lose; reading the file, encoding a track or
                    // waiting on the summary stops without a word.
                    onClick: () => (job?.kind === 'transcribing' ? setConfirming(true) : stop()),
                  }
                : downloadingModel
                  ? { label: s.ui.cancelDownload, onClick: cancelModel }
                  : undefined
            }
          />
        )}

        {/* A grid, not two absolutes: the status can never slide under the pill on a narrow window. */}
        <div
          className={cn(
            'pointer-events-none absolute inset-x-0 bottom-0 grid grid-cols-[1fr_auto_1fr] items-end gap-4 px-6 pb-6',
          )}
        >
          {/* Two rows, roughly the pill's height: what is happening, then which engine does it. */}
          <div
            className={cn(
              'pointer-events-auto flex flex-col gap-0.5 pb-1.5 text-xs',
              shownError ? 'text-destructive' : cn('text-muted-foreground', wideOnly),
            )}
            aria-live="polite"
          >
            <span>{shownError ?? status}</span>
            {shownError ? (
              <StatusLink label={s.ui.retry} onClick={retry} />
            ) : !viaApi && modelStage === 'absent' && modelId ? (
              <StatusLink label={s.ui.downloadModel} onClick={() => setAskModel(modelId)} />
            ) : (
              engineLine && <span className="text-[11px] opacity-75">{engineLine}</span>
            )}
          </div>

          <div
            className={cn(
              'pointer-events-auto flex items-center gap-1 rounded-full bg-card p-1.5',
              'ring-1 ring-border shadow-[0_12px_32px_-12px_rgb(0_0_0/0.35)]',
            )}
          >
            {stage === 'pick' && (
              <>
                {transcribeButton(true)}
                <PillButton
                  icon={<FileAudioIcon />}
                  label={s.pill.convert}
                  wide={s.pill.convertShort}
                  disabled={!file || batch}
                  onClick={convertToAudio}
                />
              </>
            )}
            {screen === 'files' && (
              <>
                {resumeButton}
                <PillButton
                  icon={<FileTextIcon />}
                  label={s.pill.saveTexts}
                  disabled={busy || textFiles.length === 0}
                  onClick={() => void saveResults(textFiles)}
                />
                <PillButton
                  icon={<CaptionsIcon />}
                  label={s.pill.saveSubtitles}
                  disabled={busy || srtFiles.length === 0}
                  onClick={() => void saveResults(srtFiles)}
                />
                <PillButton
                  lead
                  icon={<DownloadIcon />}
                  label={s.pill.saveEverything}
                  disabled={busy || textFiles.length === 0}
                  onClick={() => void saveResults([...textFiles, ...srtFiles])}
                />
              </>
            )}
            {/* The text and the .srt are the same run, so they share one row: copy, save, swap, and what is next. */}
            {(screen === 'transcript' || onSubtitles) && (
              <>
                {takeOut({
                  text: onSubtitles ? subtitles : transcript,
                  file: `${baseName}${onSubtitles ? '.srt' : '.txt'}`,
                  label: onSubtitles ? s.pill.saveSrt : s.pill.saveTxt,
                  disabled: !done,
                })}
                {!separate && resumeButton}
                {/* The way back from the .srt is the trail under the title, so this place goes to the translations. */}
                {segments.length > 0 && !onSubtitles && (
                  <PillButton
                    icon={<CaptionsIcon />}
                    label={s.pill.toSubtitles}
                    wide={s.pill.subtitles}
                    disabled={!done}
                    onClick={() => setView('subtitles')}
                  />
                )}
                {onSubtitles && aiOn && translateMode !== 'off' && (
                  <PillButton
                    icon={<LanguagesIcon />}
                    label={Object.keys(translations).length > 0 ? s.pill.translations : s.pill.translate}
                    disabled={!done}
                    onClick={() => {
                      go('translations');
                      // The first visit starts the work; after that the button only opens the screen.
                      if (Object.keys(translations).length === 0 && job === null) void translate(targets);
                    }}
                  />
                )}
                {/* Several files kept apart start their timings over at every rule: chapters of that would mislead. */}
                {aiOn &&
                  (onSubtitles
                    ? !hasParts(subtitles) &&
                      aiButton(
                        'chapters',
                        chapters,
                        <ListOrderedIcon />,
                        { open: s.pill.chapters, run: s.pill.makeChapters, running: s.pill.chaptering },
                        segments.length > 0,
                      )
                    : aiButton('summary', summary, <SparklesIcon />, {
                        open: s.pill.summary,
                        run: s.pill.process,
                        running: s.pill.processing,
                      }))}
              </>
            )}
            {screen === 'chapters' &&
              takeOut({ text: chapters, file: s.file.chapters(baseName), label: s.pill.saveTxt, lead: true })}
            {screen === 'summary' &&
              takeOut({ text: summary, file: s.file.summary(baseName), label: s.pill.saveTxt, lead: true })}
            {screen === 'translations' &&
              (showList ? (
                <>
                  {/* What the settings ask for and is not done yet: never started, failed, or dropped by a stop. */}
                  {missing.length > 0 && (
                    <PillButton
                      icon={<LanguagesIcon />}
                      label={s.pill.translate}
                      wide={job?.kind === 'ai' && job.task === 'translate' ? s.pill.translating : undefined}
                      disabled={busy}
                      onClick={() => void translate(missing)}
                    />
                  )}
                  <PillButton
                    lead
                    icon={<DownloadIcon />}
                    label={s.pill.saveAll}
                    disabled={doneTranslations.length === 0}
                    onClick={() => void saveAll()}
                  />
                </>
              ) : (
                openCode !== null &&
                takeOut({ text: openSrt, file: `${baseName}.${openCode}.srt`, label: s.pill.saveSrt, lead: true })
              ))}
            {stage === 'audio' && (
              <>
                <PillButton
                  lead
                  icon={<DownloadIcon />}
                  label={s.pill.saveOgg}
                  disabled={!audio}
                  onClick={() => audio && save(window.api.saveAudio(audio.path, `${baseName}.ogg`))}
                />
                {transcribeButton(false)}
              </>
            )}
          </div>

          {/* The language of the recording, not of the interface: titled like the status line, so nobody takes it
              for the window's language. Set once per file, it should not compete with the pill. */}
          <div className="pointer-events-auto justify-self-end pb-1.5">
            <Dropdown
              title={s.speech.title}
              value={language ?? 'auto'}
              groups={[
                { options: [{ value: 'auto', label: s.speech.auto }] },
                { options: speechLangs.map(({ code, name }) => ({ value: code, label: name })) },
              ]}
              disabled={busy}
              onChange={(value) => {
                setLanguage(value === 'auto' ? null : value);
                setUnknownLang(false);
              }}
            />
          </div>
        </div>

        <ConfirmDialog
          open={confirming}
          title={s.stopDialog.title}
          cancel={s.stopDialog.cancel}
          confirm={s.stopDialog.confirm}
          close={s.ui.close}
          body={s.stopDialog.body}
          onConfirm={stop}
          onClose={() => setConfirming(false)}
        />
        <ConfirmDialog
          open={closeAsked}
          title={s.closeDialog.title}
          cancel={s.closeDialog.cancel}
          confirm={s.closeDialog.confirm}
          close={s.ui.close}
          body={s.closeDialog.body}
          onConfirm={() => {
            setCloseAsked(false);
            window.api.answerClose(true);
          }}
          onClose={() => {
            setCloseAsked(false);
            window.api.answerClose(false);
          }}
        />
        <ConfirmDialog
          open={forgetting !== null}
          title={s.forgetDialog.title}
          cancel={s.forgetDialog.cancel}
          confirm={s.forgetDialog.confirm}
          close={s.ui.close}
          body={s.forgetDialog.body(forgetting?.[0].name ?? '')}
          onConfirm={() => {
            if (forgetting) forget(forgetting);
            setForgetting(null);
          }}
          onClose={() => setForgetting(null)}
        />
        <SetupDialog
          s={s}
          open={askModel !== null && !setupDone}
          modelSize={formatSize(MODELS[askModel ?? recommended].bytes, s)}
          onDone={finishSetup}
          onClose={declineModel}
        />
        <ConfirmDialog
          open={askModel !== null && setupDone}
          title={s.modelDialog.title}
          cancel={s.modelDialog.cancel}
          confirm={s.modelDialog.confirm(formatSize(MODELS[askModel ?? recommended].bytes, s))}
          close={s.ui.close}
          body={s.modelDialog.body(MODELS[recommended].name, gpu)}
          tone="default"
          onConfirm={allowModel}
          onClose={declineModel}
        >
          <ModelPicker
            s={s}
            value={askModel ?? recommended}
            states={models}
            recommended={recommended}
            busy={false}
            onChange={setAskModel}
          />
        </ConfirmDialog>
        <ConfirmDialog
          open={noFfmpeg !== null}
          title={s.ffmpegDialog.title}
          cancel={s.ffmpegDialog.cancel}
          confirm={s.ffmpegDialog.confirm}
          close={s.ui.close}
          body={s.ffmpegDialog.body(noFfmpeg ?? '')}
          tone="default"
          onConfirm={() => {
            window.api.openLink('ffmpeg');
            setNoFfmpeg(null);
          }}
          // Re-ask on the way out: ffmpeg may have been installed while this window was open.
          onClose={() => {
            setNoFfmpeg(null);
            void window.api.hasFfmpeg().then(setFfmpegReady);
          }}
        />
        <SettingsDialog
          open={dialog === 'settings'}
          s={s}
          lang={uiLang}
          onLang={setUiLangState}
          model={modelId ?? recommended}
          states={models}
          recommended={recommended}
          busy={busy}
          onModel={switchModel}
          onDeleteModel={(id) => void forgetModel(id).then(() => toast.success(s.toast.modelDeleted), failWith)}
          download={modelStage === 'downloading' ? { percent: download, onCancel: cancelModel } : null}
          prompts={prompts}
          onPrompts={setPrompts}
          translateMode={translateMode}
          onTranslateMode={setTranslateMode}
          translateLangs={translateLangs}
          onTranslateLangs={setTranslateLangs}
          showHistory={showHistory}
          onShowHistory={switchHistory}
          keep={keep}
          onKeep={setKeep}
          onClose={() => setDialog(null)}
        />
        <AboutDialog
          open={dialog === 'about'}
          s={s}
          model={viaApi ? s.settings.speechEngines.api : MODELS[modelId ?? recommended].name}
          engine={engineLine}
          onClose={() => setDialog(null)}
        />
        {/* Top right: at the bottom the toasts sat over the pill, i.e. over the buttons they are reporting on. */}
        <Toaster position="top-right" />
      </div>
    </TooltipProvider>
  );
}
