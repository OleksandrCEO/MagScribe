/**
 * The presets in the settings window: an address and the models worth suggesting, the first one filled in. Any
 * other model can be typed by hand, and «Свій сервер» takes any address. Model ids and addresses checked against
 * each provider's documentation on 28.11.2026; they change, so this is the file to update. No prices here — they
 * would go stale in the interface.
 */

/** How the suggestion list labels a model: a cheaper or lighter one, or a smarter one. */
export type Tier = 'cheap' | 'light' | 'smart';

export type Provider = { name: string; baseUrl: string; models: { id: string; tier?: Tier }[] };

/** The one transcription preset. Deepgram has a format of its own, so picking it is the speech engine `deepgram`. */
export const DEEPGRAM: Provider = {
  name: 'Deepgram',
  baseUrl: 'https://api.deepgram.com/v1',
  models: [{ id: 'nova-3' }, { id: 'nova-2' }],
};

/** All of these answer the OpenAI-compatible `/chat/completions`. */
export const SUMMARY_PROVIDERS: Provider[] = [
  {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: [
      { id: 'gpt-6-luna', tier: 'cheap' },
      { id: 'gpt-6.1-terra', tier: 'cheap' },
      { id: 'gpt-6.2-sol', tier: 'smart' },
      { id: 'gpt-6.2-astra', tier: 'smart' },
    ],
  },
  {
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [
      { id: 'openai/gpt-6-luna', tier: 'cheap' },
      { id: 'anthropic/claude-haiku-5.5', tier: 'cheap' },
      { id: 'google/gemini-3.8-flash', tier: 'cheap' },
      { id: 'anthropic/claude-sonnet-5.5', tier: 'smart' },
      { id: 'anthropic/claude-opus-5.5', tier: 'smart' },
    ],
  },
  {
    // The OpenAI compatibility layer is in beta at Google.
    name: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: [
      { id: 'gemini-3.8-flash', tier: 'cheap' },
      { id: 'gemini-3.5-flash-lite', tier: 'cheap' },
      { id: 'gemini-4-hydrogen', tier: 'smart' },
      { id: 'gemini-4-neon', tier: 'smart' },
    ],
  },
  {
    // Hyphens here, dots at OpenRouter. Anthropic calls this layer one for testing, not long-term production.
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    models: [
      { id: 'claude-haiku-5-5', tier: 'cheap' },
      { id: 'claude-sonnet-5-5', tier: 'smart' },
      { id: 'claude-opus-5-5', tier: 'smart' },
    ],
  },
  {
    name: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    models: [
      { id: 'mistral-small-latest', tier: 'cheap' },
      { id: 'mistral-medium-latest', tier: 'smart' },
      { id: 'mistral-large-latest', tier: 'smart' },
    ],
  },
];

/**
 * «Свій сервер» for the summary starts from ollama: its address and one or two models of each popular family, the
 * one filled in first. Tags as ollama.com lists them on 28.11.2026; download sizes from ~7 GB (e4b) to ~23 GB.
 * Any other local server (LM Studio, llama.cpp, vLLM) is its own address typed in.
 */
export const LOCAL: Provider = {
  name: 'ollama',
  baseUrl: 'http://localhost:11434/v1',
  models: [
    { id: 'gemma4:26b' },
    { id: 'gemma4:e4b', tier: 'light' },
    { id: 'qwen3.6:35b-a3b' },
    { id: 'qwen3.6:27b' },
    { id: 'mistral-small3.2' },
    { id: 'glm-4.7-flash' },
    { id: 'gpt-oss:20b' },
  ],
};
