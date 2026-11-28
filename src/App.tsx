import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  ArrowLeftIcon,
  AudioLinesIcon,
  CaptionsIcon,
  ChevronDownIcon,
  ClipboardCopyIcon,
  DownloadIcon,
  FileAudioIcon,
  FileTextIcon,
  FileVideoIcon,
  InfoIcon,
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
import Markdown from 'react-markdown';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Toaster } from '@/components/ui/sonner';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Textarea } from '@/components/ui/textarea';
import { formatSize, pickUiLang, setUiLang, STRINGS, UI_LANGS, type UiLang } from '@/i18n';
import { modelBytes, MODELS } from '@/models';
import type { ExportedAudio, SelectedFile, Theme } from '@/preload';
import type { AiTask, Prompts } from '@/prompts';
import {
  AboutDialog,
  ConfirmDialog,
  LANG_KEY,
  ModelPicker,
  SettingsDialog,
  SetupDialog,
  SETUP_KEY,
  readPrompts,
  readSetting,
  writePrompts,
  writeSetting,
} from '@/settings';
import { decodeInBrowser, SAMPLE_RATE } from '@/pcm';
import { timecode, toSrt, toTimedText, type Segment } from '@/subtitles';
import { connectionLabel, type AiSettings, type SpeechEngine } from '@/api';
import { useApiSpeech } from '@/useApiSpeech';
import { useWhisper } from '@/useWhisper';
import type { Language } from '@/worker';
import { cn } from 'cn';
import { errorText } from '@/lib/utils';

const countWords = (text: string): number => (text.trim() ? text.trim().split(/\s+/).length : 0);

// Only a line that starts with a timecode is a chapter: a preamble or an empty numbering from the model
// would otherwise be counted as one.
const countChapters = (text: string): number =>
  text.split('\n').filter((line) => /^\s*\d{1,2}:\d\d/.test(line)).length;

// A token at a time would re-render the whole window while the GPU is busy, and the later a long run gets, the
// more text each repaint lays out. Twice a second still reads as streaming, and `result` repaints the final
// text in full, so the frames dropped in between cost nothing.
const PAINT_EVERY_MS = 500;

const THEME_KEY = 'theme';

// The labels live in i18n, keyed by the same value — `s.theme[value]`.
const themes: { value: Theme; Icon: typeof SunIcon }[] = [
  { value: 'light', Icon: SunIcon },
  { value: 'system', Icon: MonitorIcon },
  { value: 'dark', Icon: MoonIcon },
];

const THEME_VALUES = themes.map(({ value }) => value);

// One run, four ways to read it. A finished run always lands on the transcript; the rest are a click away.
type View = 'transcript' | 'subtitles' | 'summary' | 'chapters';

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
  | { kind: 'reading' | 'exporting' | 'saving'; percent: number }
  // The worker. `merging` is its last phase: the chunks are decoded and the overlaps are being stitched.
  | { kind: 'transcribing'; percent: number; merging: boolean }
  | { kind: 'ai'; task: AiTask }; // the summary engine: work too, and minutes of it

// One block above the pill for every long wait; `value` is undefined for stages that have no percentage.
type Bar = { label: string; value?: number };

export default function App() {
  const [file, setFile] = useState<SelectedFile | null>(null);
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
  const [view, setView] = useState<View>('transcript'); // each result has its own screen over the transcript
  const [audio, setAudio] = useState<ExportedAudio | null>(null);
  const [pending, setPending] = useState(false); // asked to transcribe before the model finished loading
  const [resumeAt, setResumeAt] = useState<number | null>(null); // where a stopped run can pick up, in seconds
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
    device,
    fp16,
    recommended,
    started,
    download,
    model,
    modelError,
    fallback,
    modelStage,
    askModel,
    setAskModel,
    transcribe,
    restart,
    cancelDownload,
    switchModel,
    allowModel,
    forgetModel,
  } = useWhisper(s, uiLang, engines?.speech === 'whisper');
  const apiSpeech = useApiSpeech();

  // The language of the recording, not of the interface: three bare words, each with a tooltip of its own.
  const speech: { value: Language; label: string; title: string }[] = [
    { value: null, label: s.speech.auto, title: s.speech.autoHint },
    { value: 'uk', label: 'UK', title: s.speech.ukHint },
    { value: 'en', label: 'EN', title: s.speech.enHint },
  ];

  // dragenter/dragleave also fire for children, so count the nesting instead of toggling on every event.
  const dragDepth = useRef(0);
  const startedAt = useRef(0);
  const stopped = useRef(false); // a cancelled ffmpeg rejects like a broken one; this tells the two apart
  const aiStopped = useRef(false); // same for a stopped summary: its rejection is not a failure to report
  const speechEngine = useRef<SpeechEngine>('whisper'); // which engine the current transcription runs on
  const covered = useRef(0); // seconds of audio the text already reaches, counted from the start of the file
  const pendingFrom = useRef<number | undefined>(undefined); // what the click asked for while the model loaded
  const painted = useRef(0); // when the streaming text was last written into the panel, see PAINT_EVERY_MS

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

  // ffmpeg or the worker holding the file: this is what freezes the text and what the stop button can stop.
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
    }
    setSegments([]);
    setSubtitles('');
    setSummary('');
    setChapters('');
    setView('transcript');
  };

  const pickFile = (picked: SelectedFile): void => {
    setFile(picked);
    clearResults();
  };

  const startOver = (): void => {
    setFile(null);
    clearResults();
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    stopDragging();

    // A drop mid-run would wipe the result the worker is still streaming into.
    const dropped = event.dataTransfer.files[0];
    if (!dropped || busy) return;
    pickFile({ path: window.api.getPathForFile(dropped), name: dropped.name, size: dropped.size });
  };

  const chooseFile = async (): Promise<void> => {
    const chosen = await window.api.selectFile();
    if (chosen) pickFile(chosen);
  };

  const failWith = (error: unknown): void => {
    toast.error(errorText(error));
  };

  /** Stops whatever is running and keeps whatever it has already produced. */
  const stop = (): void => {
    setConfirming(false);
    // A summary run has nothing to resume and no worker to replace: cancel it and drop its answer.
    if (job?.kind === 'ai') {
      aiStopped.current = true;
      window.api.cancelAi();
      setJob(null);
      return;
    }
    stopped.current = true;
    window.api.cancelAudio(); // kills ffmpeg if we are still converting
    // Either way the run in flight resolves with nothing. The worker is the only way out of a Whisper run, so a
    // fresh one loads the model again; the API run just drops its request.
    if (speechEngine.current === 'api') apiSpeech.stop();
    else restart();

    // Where the text got to: the run can pick up there instead of starting the file over.
    const reached = covered.current;
    setResumeAt(reached > 0 ? reached : null);
    setJob(null);
    toast.info(reached > 0 ? s.toast.stoppedAt(timecode(reached)) : s.toast.stopped);
  };

  const baseName = file ? file.name.replace(/\.[^.]+$/, '') : '';
  const extension = file?.name.split('.').pop() ?? '';

  /** `from` resumes a stopped run at that second of the file, keeping the text it already produced. */
  /**
   * Samples for the worker. ffmpeg does it when the machine has one — it streams, reports a percentage and
   * reads anything. Without it the browser's own decoder stands in: it holds the whole file in memory and only
   * knows the containers Chromium can demux, which is enough for the short clips this case is about.
   */
  const readSamples = async (path: string, from?: number): Promise<Float32Array> => {
    if (ffmpegReady) return window.api.extractAudio(path, from);

    const samples = await decodeInBrowser(await window.api.readBytes(path));
    // ffmpeg seeks before decoding; here the whole file is already decoded, so a resumed run just skips ahead.
    return from ? samples.subarray(Math.floor(from * SAMPLE_RATE)) : samples;
  };

  const startTranscription = async (from?: number, engine: SpeechEngine = 'whisper'): Promise<void> => {
    if (!file) return;
    speechEngine.current = engine;

    const resuming = from !== undefined && from > 0;
    clearResults(resuming);
    const kept = resuming ? `${transcript.trimEnd()} ` : ''; // the text a resumed run appends to
    const offset = from ?? 0; // a resumed run counts its seconds from its own zero
    covered.current = offset;

    stopped.current = false;
    setPending(false);
    setJob({ kind: 'reading', percent: 0 });
    startedAt.current = Date.now();
    let samples: Float32Array;
    try {
      samples = await readSamples(file.path, from);
    } catch (error) {
      // A killed ffmpeg rejects like a broken one. With no ffmpeg at all, a failure here means the browser
      // could not read this particular file, and the answer to that is the same window as a missing binary.
      if (!stopped.current) {
        if (ffmpegReady) failWith(error);
        else setNoFfmpeg(s.ffmpegDialog.cannotRead);
      }
      setJob((current) => (current?.kind === 'reading' ? null : current));
      return;
    }
    if (stopped.current) return; // the stop caught up while ffmpeg was finishing: the worker is a new one

    setJob({ kind: 'transcribing', percent: 0, merging: false });
    try {
      const result = await (engine === 'api' ? apiSpeech.transcribe : transcribe)(samples, language, {
        onProgress: (percent, reached) => {
          setJob({ kind: 'transcribing', percent, merging: false });
          covered.current = offset + reached;
        },
        onMerging: () =>
          setJob((current) => (current?.kind === 'transcribing' ? { ...current, merging: true } : current)),
        onPartial: (text) => {
          // More text is still coming, so the «stitching» the estimate announced a moment ago has not started.
          setJob((current) =>
            current?.kind === 'transcribing' && current.merging ? { ...current, merging: false } : current,
          );
          if (Date.now() - painted.current < PAINT_EVERY_MS) return;
          painted.current = Date.now();
          setTranscript(kept + text);
          setRan(true);
        },
      });
      if (!result) return; // stopped, or the model went away — the stop and the status line already said so

      const whole = kept + result.text;
      setTranscript(whole);
      setRan(true);
      // A resumed run only has timestamps for the part it did, and half an .srt is worse than none.
      setSegments(resuming ? [] : result.segments);
      setSubtitles(resuming ? '' : toSrt(result.segments));
      setResumeAt(null);
      setElapsed(Math.round((Date.now() - startedAt.current) / 1000));
      window.api.notify('MagScribe', s.toast.transcribed(s.words(countWords(whole))));
    } catch (error) {
      failWith(error);
    } finally {
      setJob((current) => (current?.kind === 'transcribing' ? null : current));
    }
  };

  /** Starts the run, or arranges for it: the model may still be loading, or not be downloaded at all yet. */
  const startOrWait = (from?: number): void => {
    pendingFrom.current = from;
    if (viaApi || model) {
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
    stopped.current = false;
    setJob({ kind: 'exporting', percent: 0 });
    try {
      const track = await window.api.exportAudio(file.path);
      if (stopped.current) return; // stopped mid-encode: do not throw the window onto the audio screen
      setAudio(track);
    } catch (error) {
      if (!stopped.current) failWith(error);
    } finally {
      setJob((current) => (current?.kind === 'exporting' ? null : current));
    }
  };

  /**
   * Hands over the audio track from a result screen. Nothing kept it: the transcription decodes the file into
   * samples, gives them to the worker and lets them go, so the track is encoded now — and deliberately without
   * touching `audio`, which would send the window to the export screen and take the results off it.
   */
  const saveTrack = async (): Promise<void> => {
    if (!file) return;
    if (!ffmpegReady) {
      setNoFfmpeg(s.ffmpegDialog.forTrack);
      return;
    }

    stopped.current = false;
    setJob({ kind: 'saving', percent: 0 });
    try {
      const track = audio ?? (await window.api.exportAudio(file.path));
      if (stopped.current) return; // stopped mid-encode: a save dialog nobody asked for is worse than nothing
      await save(window.api.saveAudio(track.path, `${baseName}.ogg`));
    } catch (error) {
      if (!stopped.current) failWith(error);
    } finally {
      setJob((current) => (current?.kind === 'saving' ? null : current));
    }
  };

  const copy = async (text: string): Promise<void> => {
    if (await window.api.copyText(text)) toast.success(s.toast.copied);
    else toast.error(s.toast.clipboardRefused);
  };

  const save = async (saved: Promise<boolean>): Promise<void> => {
    try {
      if (await saved) toast.success(s.toast.saved);
    } catch (error) {
      failWith(error);
    }
  };

  // Both stages run on the summary engine in main: a summary of the plain text, chapters of the timed lines.
  const runAi = async (task: AiTask): Promise<void> => {
    aiStopped.current = false;
    setJob({ kind: 'ai', task });
    try {
      const text =
        task === 'summary'
          ? await window.api.summarize(transcript, prompts.summary)
          : await window.api.chapters(toTimedText(segments), prompts.chapters);
      if (aiStopped.current) return; // stopped while the engine was writing: the answer is not wanted any more
      if (task === 'summary') setSummary(text);
      else setChapters(text);
      setView(task);
    } catch (error) {
      if (aiStopped.current) return; // our own kill, not a failure
      failWith(error);
    } finally {
      setJob((current) => (current?.kind === 'ai' ? null : current));
    }
  };

  // Main keeps the machine awake while this is true, and asks before closing the window.
  useEffect(() => {
    window.api.setWorking(busy);
  }, [busy]);

  // Loading the model takes a few seconds on every start — let the click wait for it instead of the person.
  useEffect(() => {
    if (!pending || model === null || busy) return;
    // The wait is over, and clearing the flag is what keeps this effect from firing again.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPending(false);
    void startTranscription(pendingFrom.current);
    // startTranscription is a new function on every render; the flag above, not its identity, decides when
    // this runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, model, busy]);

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
        return { label: s.job.readingAudio, value: ffmpegReady ? current.percent : undefined };
      case 'exporting':
      case 'saving':
        return { label: s.job.audioFile, value: current.percent };
      case 'transcribing':
        return current.merging
          ? { label: s.job.merging }
          : { label: s.job.transcribing, value: current.percent };
      case 'ai':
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
    : viaApi || model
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
    : model && `${model.adapter} · ${model.encoder}`;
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
  // Transcript, .srt and chapters are three editable texts; only the source differs.
  const panelText = screen === 'subtitles' ? subtitles : screen === 'chapters' ? chapters : transcript;
  const setPanelText = screen === 'subtitles' ? setSubtitles : screen === 'chapters' ? setChapters : setTranscript;

  const dropZone: ReactNode = (
    <div className="flex w-120 max-w-full flex-col gap-3.5">
      <div
        className={cn(
          'flex flex-col items-center gap-4 rounded-2xl border border-dashed bg-background px-6 pt-10 pb-9 text-center',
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

      {file && stage === 'pick' && (
        <div className="flex items-center gap-3 rounded-[10px] border bg-background px-3 py-2.5" title={file.path}>
          <FileVideoIcon className="size-4.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-[13.5px] font-medium">{file.name}</span>
            <span className="text-xs text-muted-foreground">{formatSize(file.size, s)}</span>
          </div>
        </div>
      )}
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
        <div className="absolute inset-0 flex items-center justify-center pb-15">{dropZone}</div>
      ) : (
        // The text scrolls inside its own panel: the top bar, the pill and the progress block stay put.
        <div className={cn('absolute inset-0 flex flex-col px-6 pt-22', bar ? 'pb-33' : 'pb-24')}>
          <div className="mx-auto flex min-h-0 w-170 max-w-full flex-1 flex-col">
            <div className="mb-1.5 flex items-center justify-center gap-2">
              <h1 className="min-w-0 text-center text-[26px] leading-tight font-semibold tracking-[-0.02em] break-words">
                {baseName}
              </h1>
              {/* The export screen has its own save button; everywhere else the track hides behind this one. */}
              {stage !== 'audio' && (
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
              {screen === 'summary'
                ? `${s.screen.summary} · ${s.words(countWords(summary))}`
                : screen === 'subtitles'
                  ? `${s.screen.subtitles} · SRT · ${s.cues(segments.length)}`
                  : screen === 'chapters'
                    ? `${s.screen.chapters} · ${s.chapters(countChapters(chapters))}`
                    : audio
                      ? `OGG · Opus · ${formatSize(audio.size, s)}`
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
            ) : (
              // All three are editable in place — misheard names, subtitle wording before YouTube, clumsy
              // chapter titles. The worker still streams into the transcript while it runs, so that one waits.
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
          title={(!viaApi && fallback) || undefined}
          aria-live="polite"
        >
          <span>{shownError ?? status}</span>
          {shownError ? (
            <StatusLink
              label={s.ui.retry}
              onClick={restart}
            />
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
                disabled={!file}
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
                  label={s.pill.resumeFrom(timecode(resumeAt))}
                  disabled={cannotStart}
                  onClick={() => startOrWait(resumeAt)}
                />
              )}
              {segments.length > 0 && (
                <PillButton
                  icon={onSubtitles ? <FileTextIcon /> : <CaptionsIcon />}
                  label={onSubtitles ? s.pill.toText : s.pill.toSubtitles}
                  wide={onSubtitles ? s.pill.text : s.pill.subtitles}
                  disabled={!done}
                  onClick={() => setView(onSubtitles ? 'transcript' : 'subtitles')}
                />
              )}
              {engines?.engine !== 'off' && (onSubtitles ? chaptersButton : summaryButton)}
            </>
          )}
          {screen === 'chapters' && (
            <>
              <PillButton icon={<ArrowLeftIcon />} label={s.pill.toSubtitles} onClick={() => setView('subtitles')} />
              {takeOut({ text: chapters, file: s.file.chapters(baseName), label: s.pill.saveTxt, lead: true })}
            </>
          )}
          {screen === 'summary' && (
            <>
              <PillButton icon={<ArrowLeftIcon />} label={s.pill.toTranscript} onClick={() => setView('transcript')} />
              {takeOut({ text: summary, file: s.file.summary(baseName), label: s.pill.saveTxt, lead: true })}
            </>
          )}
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
                      onClick={() => setLanguage(value)}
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
        modelSize={formatSize(modelBytes(askModel ?? recommended, device, fp16), s)}
        onDone={finishSetup}
        onClose={declineModel}
      />
      <ConfirmDialog
        open={askModel !== null && setupDone}
        title={s.modelDialog.title}
        cancel={s.modelDialog.cancel}
        confirm={s.modelDialog.confirm(formatSize(modelBytes(askModel ?? recommended, device, fp16), s))}
        close={s.ui.close}
        body={s.modelDialog.body(MODELS[recommended].name, device === 'webgpu')}
        tone="default"
        onConfirm={allowModel}
        onClose={declineModel}
      >
        <ModelPicker
          s={s}
          value={askModel ?? recommended}
          states={models}
          recommended={recommended}
          device={device}
          fp16={fp16}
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
          window.api.openFfmpegDownload();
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
        device={device}
        fp16={fp16}
        busy={busy}
        onModel={switchModel}
        onDeleteModel={(id) => void forgetModel(id).then(() => toast.success(s.toast.modelDeleted), failWith)}
        download={modelStage === 'downloading' ? { percent: download, onCancel: cancelModel } : null}
        prompts={prompts}
        onPrompts={setPrompts}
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
