import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Autocomplete } from '@base-ui/react/autocomplete';
import { Select } from '@base-ui/react/select';
import { CheckIcon, ChevronDownIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  AI_ENGINES,
  rolesInUse,
  type AiSettings,
  type AiSettingsUpdate,
  type ApiRole,
  type Connection,
  type SpeechEngine,
} from '@/api';
import { formatSize, LANG_NAMES, UI_LANGS, type Strings, type UiLang } from '@/i18n';
import { MODEL_IDS, MODELS, type ModelId, type ModelState } from '@/models';
import { kindOf } from '@/formats';
import type { LinkId } from '@/links';
import type { SelectedFile } from '@/preload';
import { DEFAULT_PROMPTS, PROMPT_FIELDS, type AiTask, type Prompts } from '@/prompts';
import { DEEPGRAM, LOCAL, SUMMARY_PROVIDERS, type Provider } from '@/providers';
import { cn } from 'cn';

// Read by the window and by the command line's hidden one, which shares the origin and so the person's choices.
export const LANG_KEY = 'lang';
export const MODEL_KEY = 'model';
export const SETUP_KEY = 'setup';

// localStorage is keyed per origin and survives restarts. It can still throw (blocked storage), and a setting
// that does not come back is not worth an error on screen.
export const readSetting = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const saved = localStorage.getItem(key);
    return allowed.some((value) => value === saved) ? (saved as T) : fallback;
  } catch {
    return fallback;
  }
};

export const writeSetting = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // see above: a setting that does not survive a restart is not an error
  }
};

/** Free text, unlike the settings above it, so there is no list of allowed values to check against. */
const readStored = (key: string, fallback: string): string => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};

export const readPrompts = (): Prompts =>
  Object.fromEntries(
    PROMPT_FIELDS.map(({ task, key }) => [task, readStored(key, DEFAULT_PROMPTS[task])]),
  ) as Prompts;

export const writePrompts = (prompts: Prompts): void => {
  for (const { task, key } of PROMPT_FIELDS) writeSetting(key, prompts[task]);
};

/**
 * What the subtitles can be translated into: the languages of a typical YouTube translation list, codes as YouTube
 * takes them for a subtitle track. More can be added here; a stored choice keeps working, since it is filtered by it.
 */
export const TRANSLATE_LANGS = [
  'en', 'uk', 'ru', 'es', 'pt', 'fr', 'de', 'it', 'pl', 'nl', 'sv', 'no', 'da', 'fi', 'is', 'cs', 'tr', 'ar', 'hi',
  'id', 'ja', 'ko', 'zh-Hans',
];

// Every language on the list, the ones ticked below it, or off. Every language is the default: the button is
// there to save a routine, so the fewest clicks give the fullest result.
export const TRANSLATE_MODES = ['all', 'pick', 'off'] as const;
export type TranslateMode = (typeof TRANSLATE_MODES)[number];
export const TRANSLATE_MODE_KEY = 'translate.mode';
const TRANSLATE_KEY = 'translate.langs';

/** The languages ticked for `pick`, in the list's own order; all of them until something was unticked. */
export const readTranslateLangs = (): string[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(TRANSLATE_KEY) ?? 'null');
    return Array.isArray(saved) ? TRANSLATE_LANGS.filter((code) => saved.includes(code)) : TRANSLATE_LANGS;
  } catch {
    return TRANSLATE_LANGS;
  }
};

export const writeTranslateLangs = (codes: string[]): void => writeSetting(TRANSLATE_KEY, JSON.stringify(codes));

const HISTORY_KEY = 'history';
export const HISTORY_MODES = ['on', 'off'] as const;
export const HISTORY_MODE_KEY = 'history.mode';
const HISTORY_SIZE = 5;

const isSelectedFile = (value: unknown): value is SelectedFile => {
  if (typeof value !== 'object' || value === null) return false;
  const { path, name, size } = value as Record<string, unknown>;
  return typeof path === 'string' && typeof name === 'string' && typeof size === 'number';
};

/** One entry of the history: the files of one run, in their order; a single file is a list of one. */
export type HistoryEntry = SelectedFile[];

/** What tells two entries apart: the same files in the same order are the same entry. */
export const entryKey = (files: SelectedFile[]): string => files.map(({ path }) => path).join('\n');

/** The runs «Транскрибувати» was pressed on, newest first. Only what was asked for, not what was dropped. */
export const readHistory = (): HistoryEntry[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    // A single file stored before batches were a thing is a run of one. A file from before the format check could
    // be anything; it would only be refused on a click.
    return saved
      .map((entry: unknown) => (Array.isArray(entry) ? entry : [entry]))
      .filter((files) => files.length > 0 && files.every((file) => isSelectedFile(file) && kindOf(file.name) !== null))
      .slice(0, HISTORY_SIZE);
  } catch {
    return [];
  }
};

/** The run on top of the history, once: the same files again move their entry up instead of adding a row. */
export const withRecent = (history: HistoryEntry[], files: SelectedFile[]): HistoryEntry[] =>
  [files, ...history.filter((entry) => entryKey(entry) !== entryKey(files))].slice(0, HISTORY_SIZE);

export const writeHistory = (entries: HistoryEntry[]): void => writeSetting(HISTORY_KEY, JSON.stringify(entries));

/** «Німецька», «German»: the language's name in the interface's language, from the browser's own data. */
export const languageName = (code: string, lang: UiLang): string => {
  const name = new Intl.DisplayNames([lang], { type: 'language' }).of(code) ?? code;
  return name.charAt(0).toLocaleUpperCase(lang) + name.slice(1);
};

/**
 * The two bits of markup a translated line may carry: `*emphasis*` and `` `code` ``. Keeping them inside the
 * string is what lets a whole sentence be one translatable unit — English and Ukrainian put the emphasis in
 * different places, and a sentence split into three JSX fragments cannot be reordered.
 */
export const rich = (line: string): ReactNode[] =>
  line.split(/(\*[^*]+\*|`[^`]+`)/).map((part, index) => {
    if (part.startsWith('*') && part.endsWith('*')) {
      return (
        <span key={index} className="font-medium text-foreground">
          {part.slice(1, -1)}
        </span>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>;
    return part;
  });

/** Paragraphs of a translated body, `rich` applied to each. */
const paragraphs = (body: string[]): ReactNode =>
  body.map((line) => (
    <p key={line}>{rich(line)}</p>
  ));

type ModalProps = { open: boolean; title: string; close: string; onClose: () => void; children: ReactNode };

// Where a dropdown's popup is rendered: inside the modal. A portal into <body> would sit under the <dialog>, which
// lives in the top layer, and the modal's inertness would keep it from being clicked.
const PopupHost = createContext<RefObject<HTMLDialogElement | null> | null>(null);

/** The shell both windows share: a native <dialog>, so the backdrop, Esc and the focus trap come from the platform. */
function Modal({ open, title, close, onClose, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      // React bubbles `close` up its own tree, so a dialog opened from inside this one would close it too.
      onClose={(event) => event.target === ref.current && onClose()}
      // A click that lands on the dialog element itself landed on the backdrop — the content sits in the div.
      onClick={(event) => event.target === ref.current && onClose()}
      className={cn(
        'm-auto w-136 max-w-[calc(100%-3rem)] rounded-2xl border bg-card p-0 text-foreground',
        'shadow-[0_24px_64px_-24px_rgb(0_0_0/0.5)] backdrop:bg-black/35',
      )}
    >
      <div className="flex max-h-[85vh] flex-col gap-5 overflow-y-auto p-6 scrollbar-inset">
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <Button
            variant="ghost"
            size="icon-sm"
            title={close}
            aria-label={close}
            className="-mt-1 -mr-1 text-muted-foreground"
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </div>
        <PopupHost value={ref}>{children}</PopupHost>
      </div>
    </dialog>
  );
}

type PickerProps = {
  s: Strings;
  value: ModelId;
  states: Record<ModelId, ModelState>;
  recommended: ModelId;
  busy: boolean; // a run is going on, so this is no moment to delete or swap the model
  // The question picks a row and downloads on its own button; the settings window switches on the click, and a
  // model that is not on disk starts downloading — which the row says on hover, so the click is not a surprise.
  onChange: (id: ModelId) => void;
  onDelete?: (id: ModelId) => void; // only the settings window offers it, and with it the per-row controls
  // The chosen model's download in flight, if any: its percentage stands where «Видалити» would, a cross on hover.
  download?: { percent: number; onCancel: () => void } | null;
};

/** The models, with what each would cost to download. Used by the settings window and by the first-run question. */
export function ModelPicker(props: PickerProps) {
  const { s, value, states, recommended, busy, onChange, onDelete, download } = props;
  return (
    <div className="flex flex-col gap-1.5">
      {MODEL_IDS.map((id) => {
        const fetching = download && id === value;
        const hint = onDelete && !fetching && states[id] !== 'ready'; // the click would download it
        return (
          <div
            key={id}
            className={cn(
              'flex items-center gap-2 rounded-[10px] border px-3 py-2 transition-colors',
              value === id ? 'border-foreground/40 bg-muted' : 'hover:bg-muted/40',
            )}
          >
            <button
              type="button"
              aria-pressed={value === id}
              disabled={busy}
              className="group flex min-w-0 flex-1 items-center gap-2 text-left disabled:opacity-60"
              onClick={() => onChange(id)}
            >
              {/* The tick, not the shading, is what says «this is the one in use» at a glance. */}
              <CheckIcon className={cn('size-4 shrink-0', value === id ? 'opacity-100' : 'opacity-0')} />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[13px] font-medium">
                  {MODELS[id].name}
                  {/* One note after the name: coming in right now, downloaded, part of a download that never
                      finished, or — for a model that is none of these — the one this machine should take. */}
                  <span className="ml-2 text-[11px] font-normal text-muted-foreground">
                    {fetching
                      ? s.model.downloading
                      : states[id] === 'ready'
                        ? s.model.downloaded
                        : states[id] === 'stale'
                          ? s.model.stale
                          : id === recommended
                            ? s.model.recommended
                            : ''}
                  </span>
                </span>
                <span className="text-[11.5px] text-muted-foreground">
                  {s.model[id]} · {formatSize(MODELS[id].bytes, s)}
                </span>
              </span>
              {hint && (
                <span
                  className={cn(
                    'ml-auto hidden shrink-0 px-2 text-xs font-medium text-muted-foreground',
                    'group-hover:inline group-focus-visible:inline group-disabled:hidden',
                  )}
                >
                  {s.settings.downloadModel}
                </span>
              )}
            </button>
            {/* A download in flight shows its percentage, a cross on hover; a model on disk can be deleted. */}
            {fetching ? (
              <Button
                variant="ghost"
                size="xs"
                title={s.ui.cancelDownload}
                aria-label={s.ui.cancelDownload}
                className="group w-12 shrink-0 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                onClick={download.onCancel}
              >
                <span className="tabular-nums group-hover:hidden group-focus-visible:hidden">
                  {Math.round(download.percent)} %
                </span>
                <XIcon className="hidden size-3.5 group-hover:block group-focus-visible:block" />
              </Button>
            ) : (
              onDelete &&
              states[id] === 'ready' && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="shrink-0 text-muted-foreground"
                  disabled={busy}
                  onClick={() => onDelete(id)}
                >
                  {s.settings.deleteModel}
                </Button>
              )
            )}
          </div>
        );
      })}
    </div>
  );
}

/** A row of plain words with one of them on: the interface language, an engine, a provider. Wraps when long. */
function Choice<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-0.5 self-start rounded-[10px] border bg-background p-[3px]">
      {options.map((option) => (
        <Button
          key={option.value}
          variant="ghost"
          size="xs"
          aria-pressed={value === option.value}
          className={cn(
            'rounded-[7px] px-2.5 text-muted-foreground',
            value === option.value && 'bg-muted text-foreground',
          )}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </Button>
      ))}
    </div>
  );
}

// The popup both dropdowns open: the app menu's look, positioned against the viewport so the modal's own scrolling
// cannot clip it.
const popupClass = cn(
  'max-h-[min(18rem,var(--available-height))] min-w-[var(--anchor-width)] overflow-y-auto rounded-xl border',
  'bg-popover p-1.5 text-popover-foreground shadow-[0_18px_48px_-20px_rgb(0_0_0/0.55)] outline-hidden',
  'scrollbar-inset',
);
const itemClass =
  'flex cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] outline-hidden select-none ' +
  'data-highlighted:bg-muted';

type DropdownGroup<T> = { label?: string; options: { value: T; label: string }[] };

/** One choice out of a list, as a dropdown: for a row with too many words to sit side by side. Groups are titled. */
function Dropdown<T extends string>({
  value,
  groups,
  onChange,
}: {
  value: T;
  groups: DropdownGroup<T>[];
  onChange: (value: T) => void;
}) {
  const host = useContext(PopupHost);
  return (
    <Select.Root
      items={groups.flatMap(({ options }) => options)}
      value={value}
      onValueChange={(next) => next !== null && onChange(next)}
    >
      <Select.Trigger
        className={cn(
          'flex h-8 min-w-36 items-center justify-between gap-3 rounded-[10px] border bg-background pr-2 pl-3',
          'text-[13px] outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50',
        )}
      >
        <Select.Value />
        <Select.Icon>
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal container={host}>
        <Select.Positioner sideOffset={4} positionMethod="fixed" alignItemWithTrigger={false}>
          <Select.Popup className={popupClass}>
            <Select.List>
              {groups.map(({ label, options }, index) => (
                <Select.Group key={label ?? index} className="not-first:mt-1.5">
                  {label ? (
                    <Select.GroupLabel className="px-2.5 pt-1 pb-0.5 text-[11.5px] text-muted-foreground">
                      {label}
                    </Select.GroupLabel>
                  ) : (
                    index > 0 && <Select.Separator className="mx-1 mb-1.5 h-px bg-border" />
                  )}
                  {options.map((option) => (
                    <Select.Item key={option.value} value={option.value} className={itemClass}>
                      <Select.ItemText>{option.label}</Select.ItemText>
                      <Select.ItemIndicator className="ml-auto">
                        <CheckIcon className="size-3.5" />
                      </Select.ItemIndicator>
                    </Select.Item>
                  ))}
                </Select.Group>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

/**
 * A model id: typed freely, or taken from the suggestions. A click opens the whole list — a plain datalist would
 * show only what matches the id already in the field, which looks like there is nothing else — and the list is
 * filtered only once something is typed.
 */
function ModelField({
  value,
  suggestions,
  s,
  onChange,
  onBlur,
}: {
  value: string;
  suggestions: { id: string; tier?: keyof Strings['settings']['tier'] }[];
  s: Strings;
  onChange: (value: string) => void;
  onBlur: () => void;
}) {
  const host = useContext(PopupHost);
  const [typed, setTyped] = useState(false); // something was typed since the list opened
  const tiers = new Map(suggestions.map(({ id, tier }) => [id, tier]));
  return (
    <Autocomplete.Root
      items={suggestions.map(({ id }) => id)}
      value={value}
      openOnInputClick
      filter={typed ? undefined : null}
      onOpenChange={(open) => open && setTyped(false)}
      onValueChange={(next, details) => {
        if (details.reason === 'input-change') setTyped(true);
        onChange(next);
      }}
    >
      <div className="relative">
        <Autocomplete.Input
          spellCheck={false}
          onBlur={onBlur}
          render={<Input className={cn(inputClass, 'pr-8')} />}
        />
        <Autocomplete.Trigger
          aria-label={s.settings.apiModel}
          className="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-muted-foreground"
        >
          <ChevronDownIcon className="size-3.5" />
        </Autocomplete.Trigger>
      </div>
      <Autocomplete.Portal container={host}>
        <Autocomplete.Positioner sideOffset={4} positionMethod="fixed">
          <Autocomplete.Popup className={cn(popupClass, 'data-empty:hidden')}>
            <Autocomplete.List>
              {(id: string) => {
                const tier = tiers.get(id);
                return (
                  <Autocomplete.Item key={id} value={id} className={itemClass}>
                    {id}
                    {tier && (
                      <span className="ml-auto text-[11.5px] text-muted-foreground">{s.settings.tier[tier]}</span>
                    )}
                  </Autocomplete.Item>
                );
              }}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}

const inputClass = 'text-[13px] md:text-[13px] dark:bg-background';

type Form = Pick<AiSettings, 'engine' | 'speech'> & { apis: Record<ApiRole, Connection> };

const formOf = ({ engine, speech, apis }: AiSettings): Form => ({
  engine,
  speech,
  apis: {
    speech: { baseUrl: apis.speech.baseUrl, model: apis.speech.model },
    summary: { baseUrl: apis.summary.baseUrl, model: apis.summary.model },
  },
});

/** A preset's address and its first model, or nothing at all. */
const fill = (preset: Provider | null): Connection =>
  preset ? { baseUrl: preset.baseUrl, model: preset.models[0]?.id ?? '' } : { baseUrl: '', model: '' };

/** Which API the transcription address is: Deepgram speaks a format of its own, anything else is OpenAI-compatible. */
const speechFor = (baseUrl: string): SpeechEngine => {
  try {
    return /(^|\.)deepgram\.com$/.test(new URL(baseUrl).hostname) ? 'deepgram' : 'api';
  } catch {
    return 'api'; // not an address yet; main refuses it on its own
  }
};

/** The form with the transcription on an API: the one set up before, or Deepgram when there is none. */
const withApiSpeech = (form: Form): Form => {
  const speech = form.apis.speech.baseUrl ? form.apis.speech : fill(DEEPGRAM);
  return { ...form, speech: speechFor(speech.baseUrl), apis: { ...form.apis, speech } };
};

type EnginesProps = {
  s: Strings;
  open: boolean;
  busy: boolean; // a run is going on: «Перевірити» would race its request for the one cancel handle in main
  // The first-run form: the two engines and a key for each API, no addresses, models or «Перевірити».
  // `modelSize` labels the model's button, `onDone` gets what was saved.
  setup?: { modelSize: string; onDone: (settings: AiSettings) => void };
  // The settings window's own parts, each shown only under the choice it belongs to: the model list with the
  // local engine, the instructions with a summary engine that is on.
  models?: ReactNode;
  prompts?: ReactNode;
};

// What the key field shows for a stored key. No key holds this character, so it is stripped from whatever is typed.
const KEY_MASK = '•'.repeat(16);

/**
 * The engines for the transcription and for «Опрацювати» with the chapters, each API with its own preset, address,
 * model and key. Their settings live in main, the keys with them, so the form is loaded on every open and stored as
 * it goes — a choice at once, a field when it is left; the key fields are write-only.
 */
function EnginesSection({ s, open, busy, setup, models, prompts }: EnginesProps) {
  const [saved, setSaved] = useState<AiSettings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [keys, setKeys] = useState<Record<ApiRole, string>>({ speech: '', summary: '' });
  const [error, setError] = useState<string | null>(null);
  // Each API's «Перевірити»: running, or what it answered — the error in words, or null for an answer.
  const [checks, setChecks] = useState<Partial<Record<ApiRole, 'running' | { error: string | null }>>>({});
  const [resetting, setResetting] = useState(false); // «Скинути» on the transcription API asks first

  const show = (settings: AiSettings): void => {
    setSaved(settings);
    setForm(formOf(settings));
    setKeys({ speech: '', summary: '' });
    setError(null);
    setChecks({});
  };

  useEffect(() => {
    if (open) void window.api.getAiSettings().then(show);
  }, [open]);

  const submit = async (update: AiSettingsUpdate): Promise<void> => {
    const answer = await window.api.setAiSettings(update);
    if ('error' in answer) setError(answer.error);
    else if (setup) setup.onDone(answer.settings);
    else show(answer.settings);
  };

  if (!saved || !form) return null;
  const dirty = keys.speech !== '' || keys.summary !== '' || JSON.stringify(form) !== JSON.stringify(formOf(saved));

  /** The form as an update: a typed key goes with the API it was typed for, if that API is in use. */
  const updateOf = (next: Form): AiSettingsUpdate => {
    const withKey = (role: ApiRole) => ({
      ...next.apis[role],
      ...(rolesInUse(next).includes(role) && keys[role] && { key: keys[role] }),
    });
    const speech = next.speech === 'whisper' ? 'whisper' : speechFor(next.apis.speech.baseUrl);
    return { ...next, speech, apis: { speech: withKey('speech'), summary: withKey('summary') } };
  };

  /**
   * Stores the form as it stands — on every choice, and when a field is left; the first-run form waits for its
   * «Готово» instead. An API still missing its address or model is not stored yet: it could not run, and the field
   * it lacks is right there on screen.
   */
  const persist = async (next: Form): Promise<void> => {
    if (setup) return;
    if (!rolesInUse(next).every((role) => next.apis[role].baseUrl.trim() && next.apis[role].model.trim())) return;
    await submit(updateOf(next));
  };

  /** A choice: shown and stored at once. */
  const change = (next: Form): void => {
    setForm(next);
    void persist(next);
  };

  /** A field left behind: stored if anything in the form changed. */
  const leave = (): void => {
    if (dirty) void persist(form);
  };

  // A field still in focus is stored first: what is checked is always what is stored.
  const runCheck = async (role: ApiRole): Promise<void> => {
    setChecks((current) => ({ ...current, [role]: 'running' }));
    if (dirty) await persist(form);
    const error = await window.api.checkApi(role);
    setChecks((current) => ({ ...current, [role]: { error } }));
  };

  // What is saved, not what is typed: forgetting a key must not store a half-edited form.
  const forget = (role: ApiRole): void => {
    const kept = formOf(saved);
    void submit({ ...kept, apis: { ...kept.apis, [role]: { ...kept.apis[role], key: '' } } });
  };

  // The summary engine and, for an API, its preset in one value: `claude`, `codex`, `off`, or `api:<preset name>`,
  // with an empty name for «Свій сервер».
  const summaryPreset = SUMMARY_PROVIDERS.find(({ baseUrl }) => baseUrl === form.apis.summary.baseUrl) ?? null;
  const summaryChoice = form.engine === 'api' ? `api:${summaryPreset?.name ?? ''}` : form.engine;

  /**
   * The summary engine picked from the list. An API preset brings its address and first model, unless the form
   * is already on that address; «Свій сервер» keeps an address of its own that is already there, and starts from
   * ollama otherwise.
   */
  const chooseSummary = (choice: string): void => {
    if (!choice.startsWith('api:')) {
      const engine = AI_ENGINES.find((value) => value !== 'api' && value === choice);
      if (engine) change({ ...form, engine });
      return;
    }
    const preset = SUMMARY_PROVIDERS.find(({ name }) => `api:${name}` === choice) ?? null;
    const current = form.apis.summary;
    const keep = preset ? current.baseUrl === preset.baseUrl : Boolean(current.baseUrl) && summaryPreset === null;
    change({ ...form, engine: 'api', apis: { ...form.apis, summary: keep ? current : fill(preset ?? LOCAL) } });
  };

  // The transcription API as Deepgram ships it: what «Скинути» brings back.
  const deepgram = fill(DEEPGRAM);
  const speechDefault = (): void => {
    setResetting(false);
    change({ ...form, apis: { ...form.apis, speech: deepgram } });
  };

  /**
   * One engine's API: the address, the model, the key. The summary has presets to pick from, each with suggested
   * models; the transcription has one address to start from, Deepgram, and the rest is typed.
   */
  const connection = (role: ApiRole): ReactNode => {
    const value = form.apis[role];
    const stored = saved.apis[role];
    const result = checks[role] === 'running' ? undefined : checks[role];
    const field = (name: string, label: string, input: ReactNode): ReactNode => (
      <label key={name} className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">{label}</span>
        {input}
      </label>
    );
    const text = (name: keyof Connection, placeholder?: string) => ({
      value: value[name],
      placeholder,
      spellCheck: false,
      className: inputClass,
      onBlur: leave,
      onChange: (event: ChangeEvent<HTMLInputElement>) => edit(name, event.target.value),
    });
    const edit = (name: keyof Connection, text: string): void =>
      setForm({ ...form, apis: { ...form.apis, [role]: { ...value, [name]: text } } });

    return (
      <div className="flex flex-col gap-2.5">
        {!setup && (
          <p className="text-xs leading-[1.55] text-muted-foreground">
            {rich(role === 'speech' ? s.settings.speechHint : s.settings.summaryHint)}
          </p>
        )}
        {!setup && field(
          'baseUrl',
          s.settings.baseUrl,
          <Input {...text('baseUrl', role === 'speech' ? deepgram.baseUrl : 'https://…/v1')} />,
        )}
        {!setup && field(
          'model',
          role === 'speech' ? s.settings.speechModel : s.settings.apiModel,
          role === 'speech' ? (
            <Input {...text('model', deepgram.model)} />
          ) : (
            // The preset's models as suggestions; any other id can still be typed.
            <ModelField
              s={s}
              value={value.model}
              suggestions={(summaryPreset ?? LOCAL).models}
              onChange={(model) => edit('model', model)}
              onBlur={leave}
            />
          ),
        )}
        {/* «Забути ключ» sits beside the label, not in it: a click on a label goes to its first button. */}
        <div className="relative">
          {field(
            'key',
            s.settings.apiKey,
            <Input
              type="password"
              autoComplete="off"
              // Main keeps a key per address, and this one is the stored address's: dots while nothing new is typed.
              // They are a constant, never the key, which does not leave main; whatever is typed over them replaces it.
              value={keys[role] || (stored.hasKey && value.baseUrl === stored.baseUrl ? KEY_MASK : '')}
              placeholder={setup ? s.setup.keyLater : s.settings.keyNone}
              className={inputClass}
              onFocus={(event) => event.target.select()}
              onBlur={leave}
              onChange={(event) => setKeys({ ...keys, [role]: event.target.value.replaceAll(KEY_MASK[0], '') })}
            />,
          )}
          {stored.hasKey && (
            <Button
              variant="ghost"
              size="xs"
              className="absolute -top-1 right-0 text-muted-foreground"
              onClick={() => forget(role)}
            >
              {s.settings.forgetKey}
            </Button>
          )}
        </div>
        {!setup && (
          <div className="flex items-center gap-x-1 gap-y-1.5 flex-wrap">
            <Button
              variant="outline"
              size="xs"
              disabled={busy || checks[role] === 'running'}
              onClick={() => void runCheck(role)}
            >
              {checks[role] === 'running' ? s.settings.checking : s.settings.check}
            </Button>
            {/* Only once there is something to bring back, like «Скинути» on the instructions. */}
            {role === 'speech' && JSON.stringify(value) !== JSON.stringify(deepgram) && (
              <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setResetting(true)}>
                {s.settings.reset}
              </Button>
            )}
            <p
              className={cn(
                'ml-2 text-xs leading-[1.55]',
                result?.error ? 'basis-full ml-0 text-destructive' : 'text-muted-foreground',
              )}
              aria-live="polite"
            >
              {result && (result.error ?? s.settings.checkOk)}
            </p>
          </div>
        )}
      </div>
    );
  };

  // Each engine with what it brings along is a section of its own; the sections stand further apart than the rows
  // inside them, so the eye can tell where one ends.
  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[13px] font-medium">{s.settings.speechEngine}</span>
          <Choice
            value={form.speech === 'whisper' ? 'whisper' : 'api'}
            options={[
              { value: 'whisper', label: setup ? s.setup.model(setup.modelSize) : s.settings.speechEngines.whisper },
              // With nothing set up yet, the API is Deepgram (withApiSpeech), so the first run names it.
              { value: 'api', label: setup ? DEEPGRAM.name : s.settings.speechEngines.api },
            ]}
            onChange={(value) => change(value === 'whisper' ? { ...form, speech: 'whisper' } : withApiSpeech(form))}
          />
        </div>
        {form.speech === 'whisper' ? models : connection('speech')}
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[13px] font-medium">{s.settings.aiEngine}</span>
          <Dropdown
            value={summaryChoice}
            groups={[
              {
                label: s.settings.engineGroups.cli,
                options: [
                  { value: 'claude', label: s.settings.engines.claude },
                  { value: 'codex', label: s.settings.engines.codex },
                ],
              },
              {
                label: s.settings.engineGroups.api,
                options: [
                  ...SUMMARY_PROVIDERS.map(({ name }) => ({ value: `api:${name}`, label: name })),
                  { value: 'api:', label: s.settings.custom },
                ],
              },
              { options: [{ value: 'off', label: s.settings.engines.off }] },
            ]}
            onChange={chooseSummary}
          />
        </div>
        {form.engine === 'api' && connection('summary')}
      </div>

      {(error || setup) && (
        <div className="flex flex-col gap-2.5">
          {error && <p className="text-xs leading-[1.55] text-destructive">{error}</p>}
          {setup && (
            <Button size="sm" className="self-end px-3" onClick={() => void submit(updateOf(form))}>
              {s.setup.done}
            </Button>
          )}
        </div>
      )}

      {form.engine !== 'off' && prompts}

      <ConfirmDialog
        open={resetting}
        title={s.speechReset.title}
        cancel={s.speechReset.cancel}
        confirm={s.speechReset.confirm}
        close={s.ui.close}
        body={s.speechReset.body(deepgram.baseUrl, deepgram.model)}
        tone="default"
        onConfirm={speechDefault}
        onClose={() => setResetting(false)}
      />
    </div>
  );
}

type SettingsProps = {
  open: boolean;
  s: Strings;
  lang: UiLang;
  onLang: (lang: UiLang) => void;
  model: ModelId;
  states: Record<ModelId, ModelState>; // what is on disk for each
  recommended: ModelId;
  busy: boolean; // any run, the model's or the API's
  onModel: (id: ModelId) => void;
  onDeleteModel: (id: ModelId) => void;
  download: PickerProps['download'];
  prompts: Prompts;
  onPrompts: (prompts: Prompts) => void;
  translateMode: TranslateMode;
  onTranslateMode: (mode: TranslateMode) => void;
  translateLangs: string[];
  onTranslateLangs: (codes: string[]) => void;
  keepHistory: boolean;
  onKeepHistory: (keep: boolean) => void;
  onClose: () => void;
};

export function SettingsDialog({
  open,
  s,
  lang,
  onLang,
  model,
  states,
  recommended,
  busy,
  onModel,
  onDeleteModel,
  download,
  prompts,
  onPrompts,
  translateMode,
  onTranslateMode,
  translateLangs,
  onTranslateLangs,
  keepHistory,
  onKeepHistory,
  onClose,
}: SettingsProps) {
  // Sorted by the name the reader sees, which is a different order in each interface language.
  const languages = TRANSLATE_LANGS.map((code) => ({ code, name: languageName(code, lang) })).sort((a, b) =>
    a.name.localeCompare(b.name, lang),
  );
  // One instruction to edit; the translation's comes last, under its own section, and only while it is on.
  const promptField = (task: AiTask): ReactNode => (
    <div key={task} className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-medium">{s.settings.prompt[task]}</span>
        {/* Nothing to reset while the text is still ours, so the button only shows up once it is not. */}
        {prompts[task] !== DEFAULT_PROMPTS[task] && (
          <Button
            variant="ghost"
            size="xs"
            className="-my-1 text-muted-foreground"
            onClick={() => onPrompts({ ...prompts, [task]: DEFAULT_PROMPTS[task] })}
          >
            {s.settings.reset}
          </Button>
        )}
      </div>
      <Textarea
        value={prompts[task]}
        spellCheck={false}
        onChange={(event) => onPrompts({ ...prompts, [task]: event.target.value })}
        className={cn(
          // Grows with the text (`field-sizing: content`) up to 20 lines, then scrolls with no bar drawn.
          'max-h-[calc(20lh+1rem+2px)] resize-none text-[12.5px] leading-[1.5]',
          'md:text-[12.5px]',
          'scrollbar-inset dark:bg-background',
        )}
      />
    </div>
  );

  const toggle = (code: string): void =>
    onTranslateLangs(TRANSLATE_LANGS.filter((each) => (each === code) !== translateLangs.includes(each)));

  return (
    <Modal open={open} title={s.ui.settings} close={s.ui.close} onClose={onClose}>
      <div className="flex flex-col gap-7">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[13px] font-medium">{s.settings.language}</span>
          {/* Two languages, so a pair of buttons says it all; the first one picked is the system's own. */}
          <Choice
            value={lang}
            options={UI_LANGS.map((value) => ({ value, label: LANG_NAMES[value] }))}
            onChange={onLang}
          />
        </div>

        <EnginesSection
          s={s}
          open={open}
          busy={busy}
          models={
            <ModelPicker
              s={s}
              value={model}
              states={states}
              recommended={recommended}
              busy={busy}
              onChange={onModel}
              onDelete={onDeleteModel}
              download={download}
            />
          }
          prompts={
            // Two sections: the instructions, then the translation with its own instruction last.
            <div className="flex flex-col gap-7">
              <div className="flex flex-col gap-4">
                <p className="text-xs leading-[1.55] text-muted-foreground">{s.settings.promptsHint}</p>

                {PROMPT_FIELDS.filter(({ task }) => task !== 'translate').map(({ task }) => promptField(task))}
              </div>

              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-[13px] font-medium">{s.settings.translate}</span>
                    <Choice
                      value={translateMode}
                      options={TRANSLATE_MODES.map((value) => ({ value, label: s.settings.translateModes[value] }))}
                      onChange={onTranslateMode}
                    />
                  </div>
                  <p className="text-xs leading-[1.55] text-muted-foreground">{s.settings.translateHint}</p>
                  {translateMode === 'pick' && (
                    <>
                      {/* Every chip keeps its size: a ticked one is filled, an unticked one only outlined and dimmed,
                          so nothing shifts in the rows when a language is switched. */}
                      <div className="flex flex-wrap gap-1">
                        {languages.map(({ code, name }) => (
                          <Button
                            key={code}
                            variant="ghost"
                            size="xs"
                            aria-pressed={translateLangs.includes(code)}
                            className={cn(
                              'rounded-[7px] border px-2.5',
                              translateLangs.includes(code)
                                ? 'border-transparent bg-muted text-foreground hover:bg-muted/70'
                                : 'border-dashed text-muted-foreground/70 hover:text-foreground',
                            )}
                            onClick={() => toggle(code)}
                          >
                            {name}
                          </Button>
                        ))}
                      </div>
                      <div className="flex gap-1 self-end">
                        <Button
                          variant="ghost"
                          size="xs"
                          className="text-muted-foreground"
                          onClick={() => onTranslateLangs(TRANSLATE_LANGS)}
                        >
                          {s.settings.pickAll}
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          className="text-muted-foreground"
                          onClick={() => onTranslateLangs([])}
                        >
                          {s.settings.pickNone}
                        </Button>
                      </div>
                    </>
                  )}
                </div>

                {translateMode !== 'off' && promptField('translate')}
              </div>
            </div>
          }
        />

        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[13px] font-medium">{s.settings.recent}</span>
            <Choice
              value={keepHistory ? 'on' : 'off'}
              options={HISTORY_MODES.map((value) => ({ value, label: s.settings.recentModes[value] }))}
              onChange={(value) => onKeepHistory(value === 'on')}
            />
          </div>
          <p className="text-xs leading-[1.55] text-muted-foreground">{s.settings.recentHint}</p>
        </div>
      </div>
    </Modal>
  );
}

type SetupProps = {
  s: Strings;
  open: boolean;
  modelSize: string;
  onDone: (settings: AiSettings) => void;
  onClose: () => void;
};

/**
 * The first run, in place of «download the model?»: how to transcribe, what writes the summary, and a key for
 * whichever of them goes to an API. Everything else waits in the settings window.
 */
export function SetupDialog({ s, open, modelSize, onDone, onClose }: SetupProps) {
  return (
    <Modal open={open} title={s.ui.settings} close={s.ui.close} onClose={onClose}>
      <EnginesSection s={s} open={open} busy={false} setup={{ modelSize, onDone }} />
    </Modal>
  );
}

type ConfirmProps = {
  open: boolean;
  title: string;
  cancel: string;
  confirm: string;
  close: string;
  body: string[];
  children?: ReactNode; // what the question needs besides words — the model picker, so far
  tone?: 'destructive' | 'default'; // destructive by default: most of these questions cost something
  onConfirm: () => void;
  onClose: () => void;
};

/** The one question the app asks before something it cannot take back. Esc and the backdrop mean «no». */
export function ConfirmDialog({
  open,
  title,
  cancel,
  confirm,
  close,
  body,
  children,
  tone = 'destructive',
  onConfirm,
  onClose,
}: ConfirmProps) {
  return (
    <Modal open={open} title={title} close={close} onClose={onClose}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2.5 text-[13px] leading-[1.6] text-muted-foreground">
          {paragraphs(body)}
        </div>
        {children}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="lg" className="px-4" onClick={onClose}>
            {cancel}
          </Button>
          <Button variant={tone} size="lg" className="px-4" onClick={onConfirm}>
            {confirm}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** `engine` is the adapter line the status bar shows, or null while the model is still loading. */
/** What the About window credits, in that order; the names are links (links.ts), the roles are translated. */
const CREDITS = [
  { id: 'transcribeCpp', name: 'transcribe.cpp', licence: 'MIT' },
  { id: 'whisper', name: 'Whisper', licence: 'MIT' },
  { id: 'parakeet', name: 'Parakeet Ultra', licence: 'CC-BY-4.0' },
  { id: 'ffmpeg', name: 'ffmpeg', licence: null }, // the system's own copy: nothing of it ships with the app
  { id: 'electron', name: 'Electron', licence: 'MIT' },
] as const satisfies readonly { id: LinkId & keyof Strings['about']['roles']; name: string; licence: string | null }[];

/** A page opened in the browser; the address stays in main. */
const ExternalLink = ({ id, children }: { id: LinkId; children: ReactNode }) => (
  <button
    type="button"
    className="font-medium text-foreground underline-offset-4 hover:underline"
    onClick={() => window.api.openLink(id)}
  >
    {children}
  </button>
);

export function AboutDialog({
  open,
  s,
  model,
  engine,
  onClose,
}: {
  open: boolean;
  s: Strings;
  model: string; // the name of the model this window works with, or the API
  engine: string | null; // what it runs on: the device, or the API's host and model
  onClose: () => void;
}) {
  const { about } = s;
  return (
    <Modal open={open} title={s.ui.about} close={s.ui.close} onClose={onClose}>
      <div className="flex flex-col gap-6 text-[13px] leading-[1.6] text-muted-foreground">
        <div className="flex flex-col gap-1">
          <p className="text-foreground">{about.tagline}</p>
          <p className="text-xs">{about.version(__APP_VERSION__)}</p>
        </div>

        <section className="flex flex-col gap-1">
          <h3 className="text-xs">{about.now}</h3>
          <p className="text-foreground">
            {model}
            {engine && <span className="text-muted-foreground"> · {engine}</span>}
          </p>
        </section>

        <section className="flex flex-col gap-1.5">
          <h3 className="text-xs">{about.credits}</h3>
          <ul className="flex flex-col gap-1">
            {CREDITS.map(({ id, name, licence }) => (
              <li key={id}>
                <ExternalLink id={id}>{name}</ExternalLink> — {about.roles[id]}
                {licence && ` · ${licence}`}
              </li>
            ))}
          </ul>
        </section>

        <div className="flex flex-wrap gap-x-5 gap-y-1 border-t pt-4 text-xs">
          <ExternalLink id="repo">{about.repo}</ExternalLink>
          <ExternalLink id="thirdParty">{about.thirdParty}</ExternalLink>
          <ExternalLink id="license">{about.license}</ExternalLink>
        </div>
      </div>
    </Modal>
  );
}
