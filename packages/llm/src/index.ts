import OpenAI from 'openai';
import { z } from 'zod';

/**
 * Camada de LLM unificada: OpenAI, DeepSeek e OpenRouter.
 *
 * Variáveis:
 *   LLM_PROVIDER      openai | deepseek | openrouter   (padrão: openai)
 *   LLM_API_KEY       chave do provedor
 *   LLM_MODEL         modelo de chat (vazio = padrão do provedor)
 *   LLM_BASE_URL      sobrescreve a URL base
 *   OPENROUTER_REFERER / OPENROUTER_TITLE  opcionais (OpenRouter)
 *
 * Embeddings (RAG) usam configuração separada, pois a DeepSeek não oferece embeddings:
 *   EMBEDDINGS_BASE_URL / EMBEDDINGS_API_KEY / EMBEDDINGS_MODEL / EMBEDDINGS_DIMENSION
 */

export type Provider = 'openai' | 'deepseek' | 'openrouter';

const PROVIDERS: Record<Provider, { baseURL?: string; defaultModel: string }> = {
  openai: { baseURL: undefined, defaultModel: 'gpt-4o-mini' },
  deepseek: { baseURL: 'https://api.deepseek.com', defaultModel: 'deepseek-chat' },
  openrouter: { baseURL: 'https://openrouter.ai/api/v1', defaultModel: 'openai/gpt-4o-mini' },
};

function resolveProvider(): Provider {
  const raw = (process.env.LLM_PROVIDER ?? 'openai').toLowerCase();
  return raw === 'deepseek' || raw === 'openrouter' ? raw : 'openai';
}

const provider = resolveProvider();
const providerConfig = PROVIDERS[provider];

function pick(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    if (value !== undefined && value.trim() !== '') return value.trim();
  }
  return undefined;
}

const apiKey = pick(process.env.LLM_API_KEY, process.env.OPENAI_API_KEY) ?? 'missing';
const baseURL = pick(process.env.LLM_BASE_URL, process.env.OPENAI_BASE_URL) ?? providerConfig.baseURL;

const defaultHeaders: Record<string, string> = {};
if (provider === 'openrouter') {
  if (process.env.OPENROUTER_REFERER) defaultHeaders['HTTP-Referer'] = process.env.OPENROUTER_REFERER;
  if (process.env.OPENROUTER_TITLE) defaultHeaders['X-Title'] = process.env.OPENROUTER_TITLE;
}

const clientOptions = {
  apiKey,
  baseURL,
  defaultHeaders: Object.keys(defaultHeaders).length ? defaultHeaders : undefined,
};

export const llm = new OpenAI(clientOptions);

export const LLM_MODEL =
  pick(process.env.LLM_MODEL, process.env.OPENAI_MODEL) ?? providerConfig.defaultModel;

export const LLM_CONFIG = { provider, baseURL, model: LLM_MODEL };

// ── Embeddings ────────────────────────────────────────────────
const embeddingsBaseURL = pick(process.env.EMBEDDINGS_BASE_URL) ?? baseURL;
const embeddingsApiKey = pick(process.env.EMBEDDINGS_API_KEY) ?? apiKey;
export const EMBEDDINGS_MODEL = pick(process.env.EMBEDDINGS_MODEL) ?? 'text-embedding-3-small';
export const EMBEDDINGS_DIMENSION = Number(process.env.EMBEDDINGS_DIMENSION ?? 1536);

/** Só há embeddings se um provedor próprio foi configurado (OpenRouter não oferece). */
export const EMBEDDINGS_AVAILABLE = Boolean(
  pick(process.env.EMBEDDINGS_BASE_URL) || pick(process.env.EMBEDDINGS_API_KEY),
);

export const embedder = new OpenAI({
  apiKey: embeddingsApiKey,
  baseURL: embeddingsBaseURL,
  defaultHeaders: Object.keys(defaultHeaders).length ? defaultHeaders : undefined,
});

export async function embed(text: string): Promise<number[]> {
  const { data } = await embedder.embeddings.create({
    model: EMBEDDINGS_MODEL,
    input: text,
  });
  return data[0].embedding;
}

// ── Chat ──────────────────────────────────────────────────────
export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMResult<T> {
  data: T;
  tokens: number;
  costUsd: number;
  model: string;
}

const PRICING: Record<string, { input: number; output: number }> = {
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'openai/gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10 },
  'deepseek-chat': { input: 0.27, output: 1.1 },
  'deepseek-reasoner': { input: 0.27, output: 1.1 },
  'openai/gpt-6-luna': { input: 0.1, output: 0.5 },
  'openai/gpt-6-luna-pro': { input: 0.1, output: 0.5 },
  'openai/gpt-6.1-terra': { input: 1, output: 5 },
  'openai/gpt-6.1-sol': { input: 2, output: 10 },
};

function calcCost(model: string, inputTokens: number, outputTokens: number): number {
  const price = PRICING[model] ?? { input: 0, output: 0 };
  return (inputTokens / 1_000_000) * price.input + (outputTokens / 1_000_000) * price.output;
}

function parseJsonLoose(raw: string): unknown {
  const text = raw.trim();
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(text.slice(start, end + 1));
    }
    throw new Error('Resposta do LLM não contém JSON válido.');
  }
}

async function createChat(
  model: string,
  messages: LLMMessage[],
  temperature?: number,
  maxTokens?: number,
) {
  try {
    return await llm.chat.completions.create({
      model,
      messages,
      response_format: { type: 'json_object' },
      temperature: temperature ?? 0.3,
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
    });
  } catch {
    // Provedores que não suportam response_format
    return llm.chat.completions.create({
      model,
      messages,
      temperature: temperature ?? 0.3,
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
    });
  }
}

function schemaKeys(schema: z.ZodTypeAny): string[] {
  return schema instanceof z.ZodObject ? Object.keys(schema.shape) : [];
}

function contentOf(res: any): string {
  return res?.choices?.[0]?.message?.content ?? '';
}

export async function chatJSON<T>(options: {
  messages: LLMMessage[];
  schema: z.ZodType<T, any, any>;
  model?: string;
  temperature?: number;
  maxTokens?: number;
}): Promise<LLMResult<T>> {
  const model = options.model ?? LLM_MODEL;
  const messages: LLMMessage[] = [...options.messages];

  const build = (res: any, data: T): LLMResult<T> => {
    const tokens = (res.usage?.prompt_tokens ?? 0) + (res.usage?.completion_tokens ?? 0);
    const costUsd = calcCost(
      res.model,
      res.usage?.prompt_tokens ?? 0,
      res.usage?.completion_tokens ?? 0,
    );
    return { data, tokens, costUsd, model: res.model };
  };

  let res = await createChat(model, messages, options.temperature, options.maxTokens);
  let raw = contentOf(res);

  try {
    return build(res, options.schema.parse(parseJsonLoose(raw)));
  } catch (err) {
    if (process.env.LLM_DEBUG) {
      console.error('[llm] resposta inesperada do modelo:\n' + raw);
    }

    // Segunda tentativa: devolve o erro e as chaves exigidas para o modelo corrigir.
    const keys = schemaKeys(options.schema);
    messages.push({ role: 'assistant', content: raw.slice(0, 4000) });
    messages.push({
      role: 'user',
      content:
        'A resposta não atende ao formato exigido. Retorne APENAS um JSON válido, sem texto adicional' +
        (keys.length ? `, com exatamente estas chaves: ${keys.join(', ')}.` : '.') +
        ` Erro: ${(err as Error).message}`,
    });

    res = await createChat(model, messages, options.temperature, options.maxTokens);
    raw = contentOf(res);

    try {
      return build(res, options.schema.parse(parseJsonLoose(raw)));
    } catch {
      throw new Error(`LLM não retornou JSON válido. Resposta: ${raw.slice(0, 400)}`);
    }
  }
}
