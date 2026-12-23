/**
 * What crosses the bridge between main and the window: the shapes the channels answer with, written once for main,
 * the preload and the window alike. Types and constants only — no electron, node or React imports.
 */
import type { AiSettings } from './api';
import type { ModelId, ModelState } from './models';
import type { Segment } from './subtitles';

export type SelectedFile = { path: string; name: string; size: number };
export type ExportedAudio = { path: string; size: number }; // an OGG/Opus file in the temp folder, see audio.ts
// A file's sound for the engine, and how long the file itself runs, in seconds — what a merged run shifts by.
export type Decoded = { samples: Float32Array; duration: number };

// How main tells the preload the language a first run opens in: the window alone sees only the system's first one.
export const SYSTEM_LANG_ARG = '--system-ui-lang=';

export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];

/** What one piece through either engine hands back, and what a whole run adds up to. */
export type Transcription = { text: string; segments: Segment[] };

/** The local engine as main finds it: what is on disk for each model, and whether there is a graphics card. */
export type LocalInfo = { states: Record<ModelId, ModelState>; gpu: boolean };

/** A settings save: what the window may now see, or why it was refused, in words to show next to the form. */
export type SettingsAnswer = { settings: AiSettings } | { error: string };
