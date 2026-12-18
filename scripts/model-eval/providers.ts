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
      const data = await postJson(
        `${baseUrl}/chat/completions`,
        apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
        {
          model,
          messages: [{ role: 'user', content: prompt }],
          ...(json ? { response_format: { type: 'json_object' } } : {}),
        },
      );
      const content: string = data?.choices?.[0]?.message?.content || '';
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
