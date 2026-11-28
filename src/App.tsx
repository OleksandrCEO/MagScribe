import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  AudioLinesIcon,
  CaptionsIcon,
  ChevronDownIcon,
  ClipboardCopyIcon,
  DownloadIcon,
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
  UploadIcon,
  XIcon,
} from 'lucide-react';
import { Switch } from '@base-ui/react/switch';
import Markdown from 'react-markdown';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Toaster } from '@/components/ui/sonner';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Textarea } from '@/components/ui/textarea';
import { formatSize, pickUiLang, setUiLang, STRINGS, UI_LANGS, type UiLang } from '@/i18n';
import { MODELS } from '@/models';
import type { Decoded, ExportedAudio, SelectedFile, Theme } from '@/preload';
import type { AiTask, Prompts } from '@/prompts';
import {
  AboutDialog,
  ConfirmDialog,
  LANG_KEY,
  languageName,
  ModelPicker,
  SettingsDialog,
  SetupDialog,
  SETUP_KEY,
  HISTORY_MODE_KEY,
  entryKey,
  HISTORY_MODES,
  readHistory,
  readPrompts,
  readSetting,
  readTranslateLangs,
  TRANSLATE_LANGS,
  TRANSLATE_MODE_KEY,
  TRANSLATE_MODES,
  withRecent,
  writeHistory,
  writePrompts,
  writeSetting,
  writeTranslateLangs,
  type HistoryEntry,
  type TranslateMode,
} from '@/settings';
import { decodeInBrowser, SAMPLE_RATE } from '@/pcm';
import { kindOf } from '@/formats';
import { FileList, HoverClose } from '@/FileList';
import {
  fromNumbered,
  fromSubtitles,
  hasParts,
  joinParts,
  mergeParts,
  numberedLines,
  splitParts,
  srtParts,
  timecode,
  toSrt,
  toTimedText,
  withPartTexts,
  type Segment,
} from '@/subtitles';
import { connectionLabel, type AiSettings, type SpeechEngine } from '@/api';
import { useLocalModel } from '@/useLocalModel';
import { stopPiece, transcribeInPieces, type Language } from '@/useTranscribe';
import { cn } from 'cn';
import { errorText } from '@/lib/utils';

const countWords = (text: string): number => (text.trim() ? text.trim().split(/\s+/).length : 0);

// Over every part: the rule between two files is not a cue.
const countCues = (srt: string): number => srtParts(srt).flat().length;

// Only a line that starts with a timecode is a chapter: a preamble or an empty numbering from the model
// would otherwise be counted as one.
const countChapters = (text: string): number =>
  text.split('\n').filter((line) => /^\s*\d{1,2}:\d\d/.test(line)).length;

const THEME_KEY = 'theme';

// The labels live in i18n, keyed by the same value — `s.theme[value]`.
const themes: { value: Theme; Icon: typeof SunIcon }[] = [
  { value: 'light', Icon: SunIcon },
  { value: 'system', Icon: MonitorIcon },
  { value: 'dark', Icon: MoonIcon },
];

const THEME_VALUES = themes.map(({ value }) => value);

// One run, five ways to read it. A finished run always lands on the transcript; the rest are a click away.
type View = 'transcript' | 'subtitles' | 'summary' | 'chapters' | 'translations';

// One language of the translations screen: waiting for its turn, with the engine, done, or refused.
type Translation =
  | { state: 'queued' | 'running' }
  | { state: 'done'; srt: string }
  | { state: 'failed'; error: string };

// Languages translated at once. Each goes on its own, so one failure costs one language; more at once
// would only run into the API's rate limits or load the machine with CLI processes.
const TRANSLATE_AT_ONCE = 3;
// Cues in one translation request: about ten minutes of speech, a reply well inside any model's output limit.
const TRANSLATE_BATCH = 200;

type Screen = View | 'pick' | 'audio';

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

type RowProps = { key?: string; name: string; status: string; failed?: boolean; onClick?: () => void };

/** A row of the translations list: the language, and where it is. Only a row with somewhere to go is a button. */
const listRow = ({ key, name, status, failed, onClick }: RowProps): ReactNode => (
  <button
    key={key}
    type="button"
    disabled={onClick === undefined}
    className={cn(
      'flex w-full items-center justify-between gap-4 rounded-lg px-4 py-2.5 text-left text-[14px]',
      'transition-colors enabled:hover:bg-muted',
    )}
    onClick={onClick}
  >
    <span>{name}</span>
    <span
      className={cn('min-w-0 truncate text-[12.5px]', failed ? 'text-destructive' : 'text-muted-foreground')}
      title={failed ? status : undefined}
    >
      {status}
    </span>
  </button>
);

/** The one-line offer under the status: retry a load that failed, or ask for the model that is not there. */
const StatusLink = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button
    type="button"
    className="w-fit text-[11px] underline underline-offset-2 opacity-90 hover:opacity-100"
    onClick={onClick}
  >
    {label}
  </button>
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
  // The summary engine: work too, and minutes of it. A translation counts its languages.
  | { kind: 'ai'; task: AiTask; done?: number; total?: number };

// Which of several files a run is on, counted from 0.
type Step = { index: number; total: number };

// Where a stopped run picks up: a file of the list, and a second of it (only ever past 0 for a single file).
type Resume = { index: number; at: number };

// One finished file of a run: its text, its timings from its own zero, and how long the file runs.
type Part = { text: string; segments: Segment[]; duration: number };

// One block above the pill for every long wait; `value` is undefined for stages that have no percentage.
type Bar = { label: string; value?: number };

export default function App() {
  const [files, setFiles] = useState<SelectedFile[]>([]); // in the order a run takes them; most often one
  const [merge, setMerge] = useState(false); // several files as one recording: timings run on, no rules between
  const [fresh, setFresh] = useState(false); // picked and not run yet: a run sent back here shows no file list
  const [keepHistory, setKeepHistory] = useState(() => readSetting(HISTORY_MODE_KEY, HISTORY_MODES, 'on') === 'on');
  const [history, setHistory] = useState<HistoryEntry[]>(readHistory); // runs asked for, newest first
  const [dragging, setDragging] = useState(false);
  // Dark by default: this is a window people leave open through a long run, and the system's choice is one click away.
  const [theme, setTheme] = useState<Theme>(() => readSetting(THEME_KEY, THEME_VALUES, 'dark'));
  // The interface language. Nothing saved yet means the system's own, which is what a first run should open in.
  const [uiLang, setUiLangState] = useState<UiLang>(() =>
    readSetting(LANG_KEY, UI_LANGS, pickUiLang(navigator.language)),
  );
  const [dialog, setDialog] = useState<'settings' | 'about' | null>(null);
  // The engines and the API as main keeps them (no key); null for the moment until main answers.
  const [engines, setEngines] = useState<AiSettings | null>(null);
  // Whether the first-run form was answered; until it is, it stands in for «download the model?».
  const [setupDone, setSetupDone] = useState(() => readSetting(SETUP_KEY, ['done'], '') === 'done');
  const [prompts, setPrompts] = useState<Prompts>(readPrompts); // the instructions the summary engine gets
  const [language, setLanguage] = useState<Language>('uk');
  // Opened subtitles are in a language nobody named: none is skipped when translating, the original has no code.
  // The speech language stays as chosen for the next run; a click on it names the opened file's language too.
  const [unknownLang, setUnknownLang] = useState(false);
  const [job, setJob] = useState<Job | null>(null); // the one thing the window is doing, or nothing
  const [transcript, setTranscript] = useState('');
  // A run has put its text on screen. Separate from `transcript` because the panel is editable: selecting all
  // and cutting is a legitimate thing to do, and it must not throw the window back to the file picker.
  const [ran, setRan] = useState(false);
  const [segments, setSegments] = useState<Segment[]>([]); // timestamped speech, behind the subtitles and chapters
  const [subtitles, setSubtitles] = useState(''); // the .srt itself, so it can be fixed up before saving
  const [elapsed, setElapsed] = useState<number | null>(null); // seconds the last finished run took
  const [summary, setSummary] = useState('');
  const [chapters, setChapters] = useState('');
  const [translations, setTranslations] = useState<Record<string, Translation>>({}); // keyed by language code
  const [picked, setPicked] = useState<string | null>(null); // the language open on the translations screen
  const [translateMode, setTranslateMode] = useState<TranslateMode>(() =>
    readSetting(TRANSLATE_MODE_KEY, TRANSLATE_MODES, 'all'),
  );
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

  // The language of the recording, not of the interface: three bare words, each with a tooltip of its own.
  const speech: { value: Language; label: string; title: string }[] = [
    { value: null, label: s.speech.auto, title: s.speech.autoHint },
    { value: 'uk', label: 'UK', title: s.speech.ukHint },
    { value: 'en', label: 'EN', title: s.speech.enHint },
  ];

  // dragenter/dragleave also fire for children, so count the nesting instead of toggling on every event.
  const dragDepth = useRef(0);
  const startedAt = useRef(0);
  // Every job takes a number and a stop moves it on. A cancelled ffmpeg or engine rejects like a broken one, and a
  // stopped job may still answer after the next one has started: its number tells it the answer is not wanted.
  const latestJob = useRef(0);
  const speechEngine = useRef<SpeechEngine>('whisper'); // which engine the current transcription runs on
  const covered = useRef(0); // seconds of audio the text already reaches, counted from the start of the file
  const fileIndex = useRef(0); // the file of the list the run is on
  const parts = useRef<Part[]>([]); // the files a run has finished, which a resumed run keeps
  const pendingFrom = useRef<Resume | undefined>(undefined); // what the click asked for while the model loaded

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
      window.api.onCloseAsk(() => setCloseAsked(true)),
    ];

    return () => unsubscribe.forEach((remove) => remove());
  }, []);

  useEffect(() => {
    writeSetting(THEME_KEY, theme);
    window.api.setTheme(theme);
  }, [theme]);

  useEffect(() => writePrompts(prompts), [prompts]);
  useEffect(() => writeSetting(TRANSLATE_MODE_KEY, translateMode), [translateMode]);
  useEffect(() => writeTranslateLangs(translateLangs), [translateLangs]);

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

  const clearResults = (keepText = false): void => {
    if (!keepText) {
      setTranscript('');
      setRan(false);
      setElapsed(null);
      setAudio(null);
      setResumeAt(null);
      // A click still waiting for the model was about the old file: it must not start on the new one.
      setPending(false);
      pendingFrom.current = undefined;
      setUnknownLang(false);
    }
    setSegments([]);
    setSubtitles('');
    setSummary('');
    setChapters('');
    setTranslations({});
    setPicked(null);
    setView('transcript');
  };

  /**
   * Subtitles or plain text: no engine, the file is the result. Subtitles open on their own screen with the text
   * a crumb away, rebuilt as a clean .srt (a .vtt included), so the translation reads them like a run's own.
   */
  const openDocument = async (picked: SelectedFile, kind: 'subtitles' | 'text'): Promise<void> => {
    let bytes: Uint8Array;
    try {
      bytes = await window.api.readBytes(picked.path);
    } catch (error) {
      failWith(error);
      return;
    }
    let content: string;
    try {
      // fatal: a cp1251 .srt would otherwise open as mojibake, with nothing to say why.
      content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      toast.error(s.error.notUtf8);
      return;
    }
    // Subtitles of several files, as a run without «merge» saves them, come back apart at their rules.
    const cueParts = kind === 'subtitles' ? splitParts(content).map(fromSubtitles) : [];
    const text =
      kind === 'subtitles' ? joinParts(cueParts.map((part) => part.map((cue) => cue.text).join(' '))) : content.trim();
    if (text === '') {
      toast.error(kind === 'subtitles' ? s.error.noCues : s.error.emptyText);
      return;
    }

    setFiles([picked]);
    setFresh(false);
    clearResults();
    setTranscript(text);
    setRan(true);
    setSegments(cueParts.flat());
    setSubtitles(kind === 'subtitles' ? `${joinParts(cueParts.map(toSrt))}\n` : '');
    if (kind === 'subtitles') {
      setView('subtitles');
      setUnknownLang(true);
    }
    if (keepHistory) remember(withRecent(history, [picked]));
  };

  /**
   * Every way in (a drop, the dialog, the history) comes through here, so this is the one format check. Media
   * joins a list still being put together, in the order given; anything else, or `replace`, starts a new one.
   * Subtitles and text open alone: they are a result already, not something to queue.
   */
  const pickFiles = (picked: SelectedFile[], replace = false): void => {
    const kinds = picked.map((each) => kindOf(each.name));
    picked.forEach((each, index) => kinds[index] === null && toast.error(s.toast.unsupported(each.name)));
    const supported = picked.filter((_, index) => kinds[index] !== null);
    const standalone = picked.find((_, index) => kinds[index] === 'subtitles' || kinds[index] === 'text');
    const media = picked.filter((_, index) => kinds[index] === 'media');
    if (standalone && supported.length === 1) {
      void openDocument(standalone, kindOf(standalone.name) === 'subtitles' ? 'subtitles' : 'text');
      return;
    }
    if (standalone) toast.error(s.toast.alone);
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

  const remember = (entries: HistoryEntry[]): void => {
    setHistory(entries);
    writeHistory(entries);
  };

  /** Off also empties the list: what is not kept is not shown either. */
  const switchHistory = (keep: boolean): void => {
    setKeepHistory(keep);
    writeSetting(HISTORY_MODE_KEY, keep ? 'on' : 'off');
    if (!keep) remember([]);
  };

  const failWith = (error: unknown): void => {
    toast.error(errorText(error));
  };

  /** Hands out a job's number; the answer is whether a stop has come since. */
  const beginJob = (): (() => boolean) => {
    const mine = ++latestJob.current;
    return () => latestJob.current !== mine;
  };

  /** Stops whatever is running and keeps whatever it has already produced. */
  const stop = (): void => {
    setConfirming(false);
    latestJob.current += 1;
    setJob(null);
    // A summary run has nothing to resume: cancel it and drop its answer. A stopped translation keeps the finished
    // languages and forgets the rest, so «Перекласти» offers them again.
    if (job?.kind === 'ai') {
      window.api.cancelAi();
      setTranslations((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([, each]) => each.state === 'done' || each.state === 'failed'),
        ),
      );
      return;
    }
    window.api.cancelAudio(); // kills ffmpeg if we are still converting
    // Either way the run in flight resolves with nothing: the piece in flight is dropped, the model stays loaded.
    stopPiece(speechEngine.current === 'whisper');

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

  const file = files[0] ?? null; // the one file, or the first of several
  const batch = files.length > 1;
  const stem = (name: string): string => name.replace(/\.[^.]+$/, '');
  // What the results are saved as: the first file's name, and how many more came with it.
  const baseName = file ? `${stem(file.name)}${batch ? s.ui.andMore(files.length - 1) : ''}` : '';
  const extension = file?.name.split('.').pop() ?? '';
  const hasTrack = !batch && file !== null && kindOf(file.name) === 'media'; // nor do subtitles and text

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
   * The files one after another, every one through the same read and the same engine, into one text and one .srt.
   * Apart, each file keeps its own timings and a rule stands between files; merged, they read as one recording.
   * `from` picks a stopped run up: at a file of the list, or at a second of a single file, keeping what is done.
   */
  const startTranscription = async (from?: Resume, engine: SpeechEngine = 'whisper'): Promise<void> => {
    const list = files;
    if (list.length === 0) return;
    const merged = merge && list.length > 1;
    speechEngine.current = engine;

    const resuming = from !== undefined;
    clearResults(resuming);
    const first = from?.index ?? 0;
    const done = resuming ? parts.current.slice(0, first) : [];
    // A single file picked up mid-way: its text so far stays, the rest is appended, and its timings are lost —
    // half an .srt is worse than none.
    const kept = from !== undefined && from.at > 0 ? `${transcript.trimEnd()} ` : '';
    const textOf = (finished: { text: string }[]): string =>
      merged
        ? finished
            .map(({ text }) => text.trim())
            .filter((text) => text !== '')
            .join('\n\n')
        : joinParts(finished.map(({ text }) => text));
    const step = (index: number): Step | undefined => (list.length > 1 ? { index, total: list.length } : undefined);
    // A run that broke on one file of several keeps the files before it, and can pick up at the broken one. A
    // single file picks up where its text got to, as after a stop: a failed request need not cost the whole file.
    const keepDone = (index: number): void => {
      if (list.length < 2) {
        setResumeAt(covered.current > 0 ? { index: 0, at: covered.current } : null);
        return;
      }
      if (done.length > 0) {
        setTranscript(textOf(done));
        setRan(true);
      }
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
        const result = await transcribeInPieces(engine === 'whisper', decoded.samples, language, {
          onProgress: (percent, reached) => {
            setJob({ kind: 'transcribing', percent, step: step(index) });
            covered.current = at + reached;
          },
          // Once a piece, not a token: every one is painted, so a stop or a failure leaves the text as far as
          // `covered` says it goes.
          onPartial: (text) => {
            setTranscript(textOf([...done, { text: kept + text }]));
            setRan(true);
          },
        });
        if (!result) return; // stopped, or the model went away — the stop and the status line already said so

        done.push({ text: kept + result.text, segments: at > 0 ? [] : result.segments, duration: decoded.duration });
        parts.current = [...done];
      }

      const whole = textOf(done);
      setTranscript(whole);
      setRan(true);
      const timed = merged ? mergeParts(done) : done.flatMap(({ segments }) => segments);
      setSegments(kept ? [] : timed);
      setSubtitles(kept ? '' : merged ? toSrt(timed) : `${joinParts(done.map(({ segments }) => toSrt(segments)))}\n`);
      setResumeAt(null);
      // eslint-disable-next-line react-hooks/purity -- see startedAt above
      setElapsed(Math.round((Date.now() - startedAt.current) / 1000));
      window.api.notify('MagScribe', s.toast.transcribed(s.words(countWords(whole))));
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
    if (files.length > 0 && keepHistory) remember(withRecent(history, files));
    setFresh(false);
    if (viaApi || device) {
      void startTranscription(from, viaApi ? 'api' : 'whisper');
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
    void startTranscription(pendingFrom.current, 'api');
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

  // Both stages run on the summary engine in main: a summary of the plain text, chapters of the timed lines.
  const runAi = async (task: 'summary' | 'chapters'): Promise<void> => {
    const stopped = beginJob();
    setJob({ kind: 'ai', task });
    try {
      const text =
        task === 'summary'
          ? await window.api.summarize(transcript, prompts.summary)
          : await window.api.chapters(toTimedText(segments), prompts.chapters);
      if (stopped()) return; // stopped while the engine was writing: the answer is not wanted any more
      if (task === 'summary') setSummary(text);
      else setChapters(text);
      setView(task);
    } catch (error) {
      if (stopped()) return; // our own kill, not a failure
      failWith(error);
    } finally {
      if (!stopped()) setJob(null);
    }
  };

  const original = unknownLang ? null : language; // the subtitles' own language, null when nobody knows it
  // The languages the button translates into; the subtitles' own is skipped.
  const targets = (translateMode === 'all' ? TRANSLATE_LANGS : translateMode === 'pick' ? translateLangs : []).filter(
    (code) => code !== original,
  );

  /**
   * Every language on its own, a few at a time, on the summary engine, `TRANSLATE_BATCH` cues per request. The
   * model gets only the numbered texts of the .srt as it stands in the panel, and the timings are put back by
   * number, so it cannot move them. The cues of several files run on across their rules, and the rules go back
   * where they stood.
   */
  const translate = async (codes: string[]): Promise<void> => {
    const cueParts = srtParts(subtitles);
    const cues = cueParts.flat();
    if (cues.length === 0 || codes.length === 0) return;
    // A long .srt in one request would outrun the model's output limit and come back cut short: a few hundred cues at
    // a time, each request numbered from 1 on its own.
    const batches = Array.from({ length: Math.ceil(cues.length / TRANSLATE_BATCH) }, (_, index) =>
      cues.slice(index * TRANSLATE_BATCH, (index + 1) * TRANSLATE_BATCH),
    );
    const queue = [...codes];
    let finished = 0;

    const stopped = beginJob();
    const queued: Record<string, Translation> = Object.fromEntries(codes.map((code) => [code, { state: 'queued' }]));
    setTranslations((current) => ({ ...current, ...queued }));
    setJob({ kind: 'ai', task: 'translate', done: 0, total: codes.length });

    const worker = async (): Promise<void> => {
      while (!stopped()) {
        const code = queue.shift();
        if (code === undefined) return;
        setTranslations((current) => ({ ...current, [code]: { state: 'running' } }));
        let result: Translation;
        try {
          const target = `Target language: ${languageName(code, 'en')} (${code})`;
          let texts: string[] | null = [];
          for (const batch of batches) {
            if (stopped()) return;
            const reply = await window.api.translate(`${target}\n\n${numberedLines(batch)}`, prompts.translate);
            const translated = fromNumbered(reply, batch.length);
            if (translated === null) {
              texts = null;
              break;
            }
            texts.push(...translated);
          }
          result =
            texts === null
              ? { state: 'failed', error: s.error.translationBroken }
              : { state: 'done', srt: withPartTexts(cueParts, texts) };
        } catch (error) {
          result = { state: 'failed', error: errorText(error) };
        }
        if (stopped()) return; // stopped while the engine was writing: the answer is not wanted any more
        setTranslations((current) => ({ ...current, [code]: result }));
        finished += 1;
        setJob((current) => (current?.kind === 'ai' ? { ...current, done: finished } : current));
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(TRANSLATE_AT_ONCE, codes.length) }, worker));
    } finally {
      if (!stopped()) setJob(null); // a stop has cleared the job and the unfinished languages itself
    }
  };

  // The speech language is the original's own: a translation into it, left from another choice, is not offered.
  const doneTranslations = Object.entries(translations).flatMap(([code, each]) =>
    each.state === 'done' && code !== original ? [{ code, srt: each.srt }] : [],
  );

  /** Every finished language into one folder, named the way YouTube expects a subtitle track: `video.de.srt`. */
  const saveTranslations = async (): Promise<void> => {
    try {
      // The original goes with them, so one click hands over the whole set; without a known language it has no code.
      const saved = await window.api.saveFiles([
        { name: original === null ? `${baseName}.srt` : `${baseName}.${original}.srt`, text: subtitles },
        ...doneTranslations.map(({ code, srt }) => ({ name: `${baseName}.${code}.srt`, text: srt })),
      ]);
      if (saved !== null) toast.success(s.toast.savedFiles(saved));
    } catch (error) {
      failWith(error);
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
      ? transcript || audio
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
  const screen: Screen = stage === 'text' ? view : stage;
  const done = transcript !== '' && !running; // the text can still be copied and saved while the engine thinks
  const onSubtitles = screen === 'subtitles'; // the text screen and the .srt screen share one set of buttons

  // Electron takes the window title from the document, so the taskbar can say which screen is open.
  // The page name leads the system title bar, the app name follows it, the way a browser tab reads.
  const screenTitle = job?.kind === 'exporting'
    ? s.screen.conversion
    : job?.kind === 'reading' || job?.kind === 'transcribing'
      ? s.screen.transcription
      : { pick: '', ...s.screen }[screen];

  useEffect(() => {
    document.title = screenTitle ? `${screenTitle} — MagScribe` : 'MagScribe';
  }, [screenTitle]);
  // Transcript, .srt, chapters and one translation are editable texts; only the source differs.
  const pickedEntry = picked === null ? undefined : translations[picked];
  const pickedSrt = pickedEntry?.state === 'done' ? pickedEntry.srt : '';
  const showList = screen === 'translations' && pickedEntry?.state !== 'done';
  const panelText =
    screen === 'subtitles'
      ? subtitles
      : screen === 'chapters'
        ? chapters
        : screen === 'translations'
          ? pickedSrt
          : transcript;
  const setPanelText = (text: string): void => {
    if (screen === 'subtitles') setSubtitles(text);
    else if (screen === 'chapters') setChapters(text);
    else if (screen === 'translations' && picked !== null) {
      setTranslations((current) => ({ ...current, [picked]: { state: 'done', srt: text } }));
    } else setTranscript(text);
  };

  // Every row the list shows: the languages the settings ask for, and any finished before the settings changed.
  const rows = [...new Set([...targets, ...Object.keys(translations)])].filter((code) => code !== original);

  /** Somewhere up the trail; a translation left open is closed on the way, so the list is what comes back. */
  const go = (to: View): void => {
    setPicked(null);
    setView(to);
  };

  // The way back, under the title: the screens this one was opened from, each a link.
  const textCrumb = { label: s.screen.transcript, onClick: () => go('transcript') };
  const subtitlesCrumb = { label: s.screen.subtitles, onClick: () => go('subtitles') };
  const trail =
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

  // The history steps aside while the list shows the picked files. With the history off, a run that stopped or
  // failed before any text keeps the list on screen: nothing else would show what «Транскрибувати» is about to take.
  const showCard = files.length > 0 && (fresh || (!keepHistory && stage === 'pick'));

  // The list scrolls once it runs out of window; the zone above it keeps its size.
  const dropZone: ReactNode = (
    <div className="flex min-h-0 w-120 max-w-full flex-col gap-3.5">
      <div
        className={cn(
          'flex shrink-0 flex-col items-center gap-4 rounded-2xl border border-dashed bg-background px-6 pt-10 pb-9',
          'text-center',
          'transition-colors',
          dragging && 'border-primary bg-primary/5',
        )}
      >
        <div className="flex size-10 items-center justify-center rounded-[10px] bg-muted text-muted-foreground">
          <UploadIcon className="size-5" strokeWidth={1.75} />
        </div>
        <div className="flex flex-col gap-1">
          <span className="font-medium">{s.ui.dropTitle}</span>
          <span className="text-[13px] text-muted-foreground">{s.ui.dropHint}</span>
        </div>
        <Button variant="outline" onClick={chooseFile}>
          {s.ui.dropPick}
        </Button>
      </div>

      {showCard && <FileList s={s} files={files} onChange={setFiles} />}
      {/* Its own section under the list: a gap about as tall as itself, the switch level with the first line. */}
      {showCard && batch && (
        <label className="mt-6 flex shrink-0 cursor-pointer items-start justify-between gap-4 px-3 text-[13px]">
          <span className="flex flex-col gap-0.5">
            <span>{s.ui.merge}</span>
            <span className="text-xs text-muted-foreground">{s.ui.mergeHint}</span>
          </span>
          <Switch.Root
            checked={merge}
            onCheckedChange={setMerge}
            className={cn(
              'inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-input p-0.5 transition-colors',
              'data-[checked]:bg-foreground',
            )}
          >
            <Switch.Thumb
              className={cn(
                'size-4 rounded-full bg-muted-foreground shadow-sm transition-transform',
                'data-[checked]:translate-x-4 data-[checked]:bg-background',
              )}
            />
          </Switch.Root>
        </label>
      )}
    </div>
  );

  // The files a run was asked for, in the space between the drop zone and the pill.
  // A run of several files is one row: the first name, how many came with it, and every path in the tooltip.
  const recent: ReactNode = history.length > 0 && !showCard && (
    <div className="my-auto flex flex-col gap-1 pt-7">
      <span className="px-3 text-[11.5px] text-muted-foreground/70">{s.ui.recent}</span>
      {history.map((entry) => (
        <div key={entryKey(entry)} className="group flex items-center rounded-lg transition-colors hover:bg-muted/60">
          <button
            type="button"
            title={entry.map(({ path }) => path).join('\n')}
            className={cn(
              'min-w-0 flex-1 truncate px-3 py-1.5 text-left text-[13px] group-hover:text-foreground',
              entryKey(entry) === entryKey(files) ? 'text-foreground' : 'text-muted-foreground',
            )}
            onClick={() => pickFiles(entry, true)}
          >
            {entry[0].name}
            {entry.length > 1 && <span className="text-muted-foreground">{s.ui.andMore(entry.length - 1)}</span>}
          </button>
          <HoverClose
            label={s.ui.forget}
            className="mr-1.5"
            onClick={() => remember(history.filter((each) => entryKey(each) !== entryKey(entry)))}
          />
        </div>
      ))}
    </div>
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

  // The lead button follows what is on screen: the text leads to a summary, the .srt leads to chapters.
  const summaryButton: ReactNode = summary ? (
    <PillButton lead icon={<SparklesIcon />} label={s.pill.summary} disabled={!done} onClick={() => setView('summary')} />
  ) : (
    <PillButton
      lead
      icon={<SparklesIcon />}
      label={s.pill.process}
      wide={job?.kind === 'ai' && job.task === 'summary' ? s.pill.processing : undefined}
      disabled={!done || job?.kind === 'ai'}
      onClick={() => runAi('summary')}
    />
  );

  const chaptersButton: ReactNode = chapters ? (
    <PillButton lead icon={<ListOrderedIcon />} label={s.pill.chapters} disabled={!done} onClick={() => setView('chapters')} />
  ) : (
    <PillButton
      lead
      icon={<ListOrderedIcon />}
      label={s.pill.chapters}
      wide={job?.kind === 'ai' && job.task === 'chapters' ? s.pill.chaptering : undefined}
      disabled={!done || segments.length === 0 || job?.kind === 'ai'}
      onClick={() => runAi('chapters')}
    />
  );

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

  return (
    // The whole window takes drops: the zone is what lights up, but dropping beside it must not navigate away.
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
        // a long file list may take everything in between. The history scrolls rather than slide under them.
        <div className={cn('absolute inset-0 flex flex-col items-center px-6 pt-14', bar ? 'pb-33' : 'pb-24')}>
          <div className="flex-1" />
          {dropZone}
          <div className="flex min-h-0 w-120 max-w-full flex-1 flex-col overflow-y-auto">{recent}</div>
        </div>
      ) : (
        // The text scrolls inside its own panel: the top bar, the pill and the progress block stay put.
        <div className={cn('absolute inset-0 flex flex-col px-6 pt-22', bar ? 'pb-33' : 'pb-24')}>
          <div className="mx-auto flex min-h-0 w-170 max-w-full flex-1 flex-col">
            <div className="mb-1.5 flex items-center justify-center gap-2">
              <h1 className="min-w-0 text-center text-[26px] leading-tight font-semibold tracking-[-0.02em] break-words">
                {baseName}
              </h1>
              {/* The export screen has its own save button; everywhere else the track hides behind this one. */}
              {stage !== 'audio' && hasTrack && (
                <TooltipProvider delay={350}>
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
                </TooltipProvider>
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
              {screen === 'summary'
                ? `${s.screen.summary} · ${s.words(countWords(summary))}`
                : screen === 'subtitles'
                  ? `${s.screen.subtitles} · SRT · ${s.cues(segments.length)}`
                  : screen === 'chapters'
                    ? `${s.screen.chapters} · ${s.chapters(countChapters(chapters))}`
                    : screen === 'translations'
                      ? showList || picked === null
                        ? `${s.screen.translations} · ${s.languages(rows.length + 1)}`
                        : `${languageName(picked, uiLang)} · SRT · ${s.cues(countCues(pickedSrt))}`
                      : audio
                      ? `OGG · Opus · ${formatSize(audio.size, s)}`
                      : batch
                        ? `${s.files(files.length)} · ${formatSize(files.reduce((sum, each) => sum + each.size, 0), s)}`
                        : file && `${formatSize(file.size, s)} · ${extension.toUpperCase()}`}
              {screen === 'transcript' &&
                elapsed !== null &&
                s.ui.transcribedIn(timecode(elapsed), s.words(countWords(transcript)))}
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
            ) : showList ? (
              // Like YouTube's own list of a video's languages: the original first, then one row per translation;
              // a finished one opens as its own .srt, the original goes back to the subtitles screen.
              <div className={cn(panelClass, 'px-3 py-3')}>
                {listRow({
                  name: original === null ? s.translation.original : languageName(original, uiLang),
                  status: `${s.translation.originalNote} · ${s.cues(countCues(subtitles))}`,
                  onClick: () => go('subtitles'),
                })}
                {rows.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 pt-8 text-[13.5px] text-muted-foreground">
                    <span>{s.translation.noLanguages}</span>
                    <StatusLink label={s.translation.pickLanguages} onClick={() => setDialog('settings')} />
                  </div>
                ) : (
                  rows.map((code) => {
                    const entry = translations[code];
                    return listRow({
                      key: code,
                      name: languageName(code, uiLang),
                      status:
                        entry === undefined
                          ? s.translation.none
                          : entry.state === 'done'
                            ? s.cues(countCues(entry.srt))
                            : entry.state === 'failed'
                              ? entry.error
                              : s.translation[entry.state],
                      failed: entry?.state === 'failed',
                      onClick: entry?.state === 'done' ? () => setPicked(code) : undefined,
                    });
                  })
                )}
              </div>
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
        className={cn(
          'fixed top-12 left-4 m-0 w-56 rounded-xl border bg-popover p-1.5 text-popover-foreground',
          'shadow-[0_18px_48px_-20px_rgb(0_0_0/0.55)]',
        )}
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
        <div className="absolute bottom-23 left-1/2 flex w-110 max-w-[calc(100%-3rem)] -translate-x-1/2 flex-col gap-2">
          <div className="flex items-center justify-between gap-4 text-[12.5px] text-muted-foreground">
            <span>{bar.label}</span>
            <div className="flex items-center gap-2.5">
              {bar.value !== undefined && (
                <b className="font-medium text-foreground tabular-nums">{Math.round(bar.value)} %</b>
              )}
              {(busy || downloadingModel) && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  title={busy ? s.ui.stop : s.ui.cancelDownload}
                  aria-label={busy ? s.ui.stop : s.ui.cancelDownload}
                  className="-my-1 size-5.5 rounded-[6px] text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                  // Only a run that is decoding has something to lose; reading the file, encoding a track or
                  // waiting on the summary stops without a word.
                  onClick={() => (job?.kind === 'transcribing' ? setConfirming(true) : busy ? stop() : cancelModel())}
                >
                  <XIcon className="size-3.5" />
                </Button>
              )}
            </div>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label={bar.label}
            {...(bar.value !== undefined && {
              'aria-valuenow': Math.round(bar.value),
              'aria-valuetext': `${Math.round(bar.value)} %`,
            })}
          >
            {bar.value === undefined ? (
              // No percentage to promise: a short bar crossing the track, instead of a full one that looks done.
              <div className="h-full w-2/5 animate-indeterminate rounded-full bg-foreground" />
            ) : (
              <div
                className={cn(
                  'relative h-full overflow-hidden rounded-full bg-foreground transition-[width]',
                  'after:absolute after:inset-0 after:animate-sheen after:bg-linear-to-r',
                  'after:from-transparent after:via-white/35 after:to-transparent',
                )}
                style={{ width: `${bar.value}%` }}
              />
            )}
          </div>
        </div>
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
          {/* The text and the .srt are the same run, so they share one row: copy, save, swap, and what is next. */}
          {(screen === 'transcript' || onSubtitles) && (
            <>
              {takeOut({
                text: onSubtitles ? subtitles : transcript,
                file: `${baseName}${onSubtitles ? '.srt' : '.txt'}`,
                label: onSubtitles ? s.pill.saveSrt : s.pill.saveTxt,
                disabled: !done,
              })}
              {resumeAt !== null && (
                <PillButton
                  icon={<PlayIcon />}
                  label={batch ? s.pill.resumeFile(resumeAt.index + 1) : s.pill.resumeFrom(timecode(resumeAt.at))}
                  disabled={cannotStart}
                  onClick={() => startOrWait(resumeAt)}
                />
              )}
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
              {aiOn && (onSubtitles ? !hasParts(subtitles) && chaptersButton : summaryButton)}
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
                {targets.some((code) => translations[code]?.state !== 'done') && (
                  <PillButton
                    icon={<LanguagesIcon />}
                    label={s.pill.translate}
                    wide={job?.kind === 'ai' && job.task === 'translate' ? s.pill.translating : undefined}
                    disabled={busy}
                    onClick={() => void translate(targets.filter((code) => translations[code]?.state !== 'done'))}
                  />
                )}
                <PillButton
                  lead
                  icon={<DownloadIcon />}
                  label={s.pill.saveAll}
                  disabled={doneTranslations.length === 0}
                  onClick={() => void saveTranslations()}
                />
              </>
            ) : (
              picked !== null &&
              takeOut({ text: pickedSrt, file: `${baseName}.${picked}.srt`, label: s.pill.saveSrt, lead: true })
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

        {/* Plain text, not a segmented control: it is set once per file and should not compete with the pill.
            Three bare words need to say what they are for, so each carries a tooltip. */}
        <TooltipProvider delay={350}>
          <div className="pointer-events-auto flex items-center gap-2.5 justify-self-end self-center text-xs">
            {speech.map(({ value, label, title }) => (
              <Tooltip key={label}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-pressed={language === value}
                      disabled={busy}
                      className={cn(
                        'text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none',
                        language === value && 'font-medium text-foreground',
                      )}
                      onClick={() => {
                        setLanguage(value);
                        setUnknownLang(false);
                      }}
                    >
                      {label}
                    </button>
                  }
                />
                <TooltipContent>{title}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        </TooltipProvider>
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
        keepHistory={keepHistory}
        onKeepHistory={switchHistory}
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
  );
}
