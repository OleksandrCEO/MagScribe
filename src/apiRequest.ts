/**
 * One POST to an engine's API from the settings — the summary, the transcription and «Перевірити» all go through
 * here, so the key, the timeout, the redirect fence and the error wording live in one place. Main only.
 */
import { net } from 'electron';
import { aiKey, aiSettings } from './aiSettings';
import { errorDetail, type ApiRole } from './api';
import { t } from './i18n';

// A transcription uploads ten minutes of audio; the summary engine reads a whole transcript and, when it translates,
// writes as much as it reads — an hour and a half of subtitles is many minutes at a model's pace. The cap only
// catches a run that hangs, and the stop button is there for one the user gives up on.
export const TIMEOUT_MS: Record<ApiRole, number> = { speech: 300_000, summary: 1_200_000 };
// A summary is a few kilobytes and a verbose_json for ten minutes a few hundred; anything near this is broken.
const MAX_REPLY = 8 * 1024 * 1024;

// The window runs one task at a time, but a translation is several requests at once (one per language).
const requests = new Set<AbortController>();

/** Drops every request in flight, if any; their callers reject and the window ignores that. */
export const cancelApi = (): void => {
  for (const request of requests) request.abort();
  requests.clear();
};

/**
 * Posts `body` to `{baseUrl}{path}` of the `role`'s API with its stored key and answers with the parsed JSON (null
 * when the body is not JSON). A string goes as JSON, a FormData as multipart, a Blob as its own type. Anything that
 * goes wrong is a readable message.
 */
export const postApi = async (role: ApiRole, path: string, body: string | FormData | Blob): Promise<unknown> => {
  const settings = aiSettings();
  const { baseUrl } = settings.apis[role];
  if (!baseUrl) throw new Error(t().error.apiIncomplete); // engines.json edited by hand, or half-written
  // Deepgram takes the key as `Token`; everything OpenAI-compatible as `Bearer`.
  const scheme = role === 'speech' && settings.speech === 'deepgram' ? 'Token' : 'Bearer';
  const cancel = new AbortController();
  requests.add(cancel); // before the key is read, so a stop in the meantime still aborts the request below
  const key = await aiKey(role);
  const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(TIMEOUT_MS[role])]);

  try {
    let response: Response;
    try {
      // net.fetch, not Node's fetch: Chromium's stack, so the system proxy settings apply.
      response = await net.fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          ...(typeof body === 'string' && { 'content-type': 'application/json' }),
          ...(body instanceof Blob && { 'content-type': body.type }),
          ...(key !== null && { authorization: `${scheme} ${key}` }),
        },
        body,
        // An API does not redirect a POST; a server that tries is not getting the key and the content elsewhere.
        redirect: 'error',
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error; // the timeout or the stop, told apart below
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(t().error.apiUnreachable(new URL(baseUrl).host, reason), { cause: error });
    }

    if (Number(response.headers.get('content-length')) > MAX_REPLY) throw new Error(t().error.replyTooBig);
    const text = await response.text();
    if (text.length > MAX_REPLY) throw new Error(t().error.replyTooBig);
    const detail = errorDetail(text);
    if (response.status === 401 || response.status === 403) throw new Error(t().error.apiKeyRejected(detail));
    if (!response.ok) throw new Error(t().error.apiFailed(response.status, detail));

    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null; // the callers' readers turn a body that is not JSON into the same «no text» as an empty one
    }
  } catch (error) {
    // A stop rejects too, and the window drops that one unread; only the timeout needs words.
    if (signal.aborted && !cancel.signal.aborted) {
      throw new Error(t().error.apiTimeout(TIMEOUT_MS[role] / 1000), { cause: error });
    }
    throw error;
  } finally {
    requests.delete(cancel);
  }
};
