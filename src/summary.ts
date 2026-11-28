import { execFile, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { aiSettings } from './aiSettings';
import { chatRequest, readReply } from './api';
import { cancelApi, postApi, TIMEOUT_MS } from './apiRequest';
import { findOnPath, invocation, stopTree } from './executables';
import { t } from './i18n';
import { CHAPTERS_PROMPT, SUMMARY_PROMPT, TRANSLATE_PROMPT, type AiTask } from './prompts';

// The transcript is whatever was in the recording, so it is untrusted text that ends up inside a prompt for an
// agent that owns tools. Two cheap fences, neither of which costs the user anything:
//
// - cwd in an empty folder of our own. `claude -p` loads the hooks from the working directory's
//   .claude/settings.json and connects its .mcp.json servers, with no trust dialog, and reads CLAUDE.md there and
//   in every folder above — so neither a real project folder nor the shared /tmp, where anyone can put them, will
//   do. Under userData, 0700: only the user writes there. (On Windows an npm shim also looks for node.exe in the cwd
//   first.)
// - no tools at all: a summary only writes. `--tools=` is `--tools ""` (none) in the one spelling a Windows .cmd
//   lets through (see `invocation`); `--strict-mcp-config` with no `--mcp-config` connects no MCP server, the
//   user's own included; `--disable-slash-commands` drops the skills. The denylist stays as a second fence, the
//   file readers in it: Read would otherwise reach ~/.aws as easily as the cwd. `--safe-mode` leaves out the
//   user's plugins, hooks, agents and CLAUDE.md: they are made for coding sessions, and what a hook adds to the
//   context would land next to the transcript. (--bare does the same, but it also stops reading the OAuth login
//   and demands an API key — no option for a subscription; --safe-mode keeps the login.)
const FENCED_OFF = 'Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch,Task,Agent,Skill,Read,Glob,Grep';
const CLAUDE_FENCE = [
  '--safe-mode',
  '--tools=',
  '--strict-mcp-config',
  '--disable-slash-commands',
  '--disallowed-tools',
  FENCED_OFF,
];

// The window runs one task at a time, but a translation is several runs of it at once (one per language).
const children = new Set<ChildProcess>();

/** Drops every run the window gave up on — a summary, a translation or an API transcription. Safe with none. */
export const cancelAi = (): void => {
  for (const child of children) stopTree(child);
  children.clear();
  cancelApi();
};

// Constant arguments only, and the instruction travels on stdin ahead of the transcript: npm installs both CLIs
// on Windows as a .cmd, which takes nothing from the outside on its command line (see `invocation`).
// codex runs in its read-only sandbox, keeps no session on disk and does not insist on a git repository, which
// its folder is not; its `-` reads the prompt from stdin.
type Cli = 'claude' | 'codex';
const CLI_ARGS: Record<Cli, string[]> = {
  claude: ['-p', ...CLAUDE_FENCE],
  codex: ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '-'],
};

/** The cwd both CLIs run in, see FENCED_OFF. Created on the first run. */
const cliHome = (): string => {
  const home = path.join(app.getPath('userData'), 'cli');
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  return home;
};

/** Runs the `claude` or `codex` CLI over a transcript. Anything that goes wrong comes back as a readable message. */
const runCli = (cli: Cli, prompt: string, input: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const found = findOnPath(cli);
    if (found === null) {
      reject(new Error(t().error.cliMissing[cli]));
      return;
    }
    const { file, args, verbatim } = invocation(found, CLI_ARGS[cli]);
    // Our own timer rather than execFile's: that one kills only the direct child, which on Windows is cmd.exe.
    let timedOut = false;
    const run = execFile(
      file,
      args,
      { cwd: cliHome(), maxBuffer: 8 * 1024 * 1024, windowsVerbatimArguments: verbatim },
      (error, stdout, stderr) => {
        clearTimeout(timer);
        children.delete(run);
        if (!error) {
          resolve(stdout.trim());
          return;
        }
        const { code } = error as NodeJS.ErrnoException;
        if (code === 'ENOENT') {
          reject(new Error(t().error.cliMissing[cli]));
          return;
        }
        // Node kills the child on an oversized stdout too, so this is checked before the timeout.
        if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          reject(new Error(t().error.replyTooBig));
          return;
        }
        if (timedOut) {
          reject(new Error(t().error.cliTimeout(cli, TIMEOUT_MS.summary / 1000)));
          return;
        }
        reject(new Error(stderr.trim() || error.message));
      },
    );
    const timer = setTimeout(() => {
      timedOut = true;
      stopTree(run);
    }, TIMEOUT_MS.summary);

    children.add(run);
    // A CLI that exits before reading it all (not logged in, stopped) breaks the pipe; the callback says why.
    run.stdin?.on('error', () => undefined);
    run.stdin?.end(`${prompt}\n\n${input}`);
  });

/** Sends the transcript to the OpenAI-compatible API from the settings. The key never leaves main. */
export const runApi = async (prompt: string, input: string): Promise<string> => {
  const { model } = aiSettings().apis.summary;
  if (!model) throw new Error(t().error.apiIncomplete);
  const body = JSON.stringify(chatRequest(model, prompt, input));
  const reply = readReply(await postApi('summary', '/chat/completions', body));
  if (reply === null) throw new Error(t().error.apiEmpty);
  return reply;
};

/** Whichever engine the settings window chose, read on every run so a change applies to the next click. */
const runAi = (prompt: string, input: string): Promise<string> => {
  const { engine } = aiSettings();
  if (engine === 'off') return Promise.reject(new Error(t().error.summaryOff));
  return engine === 'api' ? runApi(prompt, input) : runCli(engine, prompt, input);
};

/** The three things the model does for us. `prompt` is the one edited in the settings window, if there is one. */
export const AI_TASKS: Record<AiTask, (transcript: string, prompt?: string) => Promise<string>> = {
  summary: (transcript, prompt) => runAi(prompt ?? SUMMARY_PROMPT, transcript),
  chapters: (timedTranscript, prompt) => runAi(prompt ?? CHAPTERS_PROMPT, timedTranscript),
  translate: (numberedLines, prompt) => runAi(prompt ?? TRANSLATE_PROMPT, numberedLines),
};
