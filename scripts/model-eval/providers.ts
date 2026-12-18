/**
 * Two ways to reach a model:
 *   gemini:<model>        Google's Gemini API (what Maraki uses today). Needs GEMINI_API_KEY.
 *   openai:<baseUrl>#<model>   Any OpenAI-compatible server: llama.cpp `llama-server`,
 *                          Ollama, vLLM, LM Studio. This is how a local Gemma 4 is reached.
 *
 * Unlike src/api/gemini/callGeminiGenerateContents.ts, there is no fallback chain:
 * an eval must know exactly which model produced each answer.
 */

export interface Provider {
  label: string;
  generate(prompt: string, json: boolean): Promise<string>;
}

const TIMEOUT_MS = Number(process.env.EVAL_TIMEOUT_MS || 180_000);
// Longest expected answer (a lesson JSON) is ~600 tokens; the cap stops a runaway answer.
const MAX_TOKENS = Number(process.env.EVAL_MAX_TOKENS || 1500);

/** Collects the answer text from an OpenAI-style server-sent-events stream. */
export async function readSse(body: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  const handle = (line: string) => {
    const t = line.trim();
    if (!t.startsWith('data:')) return;
    const payload = t.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    const chunk = JSON.parse(payload);
    if (chunk.error) throw new Error(chunk.error.message || JSON.stringify(chunk.error));
    text += chunk.choices?.[0]?.delta?.content || '';
  };
  for await (const part of body as any as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(part, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      handle(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  }
  handle(buffer + decoder.decode());
  return text;
}

async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  if (!res.ok || data?.error) {
    throw new Error(`HTTP ${res.status}: ${data?.error?.message || JSON.stringify(data?.error || data).slice(0, 200)}`);
  }
  return data;
}

function geminiProvider(model: string): Provider {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').split(',')[0].trim();
  if (!apiKey) throw new Error(`gemini:${model} needs GEMINI_API_KEY in the environment or .env`);
  return {
    label: `gemini:${model}`,
    async generate(prompt, json) {
      const data = await postJson(
        `${(process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '')}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { 'x-goog-api-key': apiKey },
        {
          contents: [{ parts: [{ text: prompt }] }],
          ...(json ? { generationConfig: { responseMimeType: 'application/json' } } : {}),
        },
      );
      const parts = data?.candidates?.[0]?.content?.parts || [];
      // Skip "thought" parts if the model returns its reasoning separately.
      return parts.filter((p: any) => !p.thought).map((p: any) => p.text || '').join('').trim();
    },
  };
}

function openAiProvider(spec: string): Provider {
  const hash = spec.lastIndexOf('#');
  if (hash < 0) throw new Error(`openai spec needs "#<model>": openai:${spec}`);
  const baseUrl = spec.slice(0, hash).replace(/\/+$/, '');
  const model = spec.slice(hash + 1);
  const apiKey = process.env.LOCAL_LLM_API_KEY;
  return {
    label: `openai:${model}@${baseUrl}`,
    async generate(prompt, json) {
      // Streamed: a slow CPU server can take minutes, and Node's fetch gives up after
      // 300 s without response headers. Streaming sends headers at once.
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          stream: true,
          max_tokens: MAX_TOKENS,
          // Maraki uses a non-thinking Gemini model, so compare like with like. Gemma 4 26B
          // otherwise spends its whole token budget reasoning. EVAL_THINKING=1 keeps it on.
          ...(process.env.EVAL_THINKING === '1' ? {} : { chat_template_kwargs: { enable_thinking: false } }),
          ...(json ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      }
      const content = await readSse(res.body);
      // Some servers inline the reasoning of thinking models; keep only the answer.
      return content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    },
  };
}

export function makeProvider(spec: string): Provider {
  if (spec.startsWith('gemini:')) return geminiProvider(spec.slice('gemini:'.length));
  if (spec.startsWith('openai:')) return openAiProvider(spec.slice('openai:'.length));
  throw new Error(`Unknown model spec "${spec}". Use gemini:<model> or openai:<baseUrl>#<model>.`);
}
