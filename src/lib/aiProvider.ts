export type AiProviderKind = 'server' | 'byok-gemini' | 'puter';
export type AiProviderPreference = 'auto' | AiProviderKind;
export type GeminiClientModel = 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';

export interface AiToolDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AiTurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface NormalizedToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export interface NormalizedAiResult {
  provider: AiProviderKind;
  model?: string;
  text: string;
  toolCalls: NormalizedToolCall[];
}

export interface ServerIqStatus {
  available: boolean;
  model: string;
  requireAuth: boolean;
  requirePro: boolean;
}

export interface LocalAiConfig {
  preference: AiProviderPreference;
  geminiKey: string;
  geminiModel: GeminiClientModel;
}

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const PREF_STORAGE_KEY = 'surreal-iq-provider-pref';
const GEMINI_KEY_STORAGE_KEY = 'surreal-iq-local-gemini-key';
const GEMINI_MODEL_STORAGE_KEY = 'surreal-iq-local-gemini-model';

export function loadLocalAiConfig(): LocalAiConfig {
  try {
    const rawPref = window.localStorage.getItem(PREF_STORAGE_KEY);
    const preference: AiProviderPreference =
      rawPref === 'server' || rawPref === 'byok-gemini' || rawPref === 'puter' ? rawPref : 'auto';
    const geminiKey = (window.localStorage.getItem(GEMINI_KEY_STORAGE_KEY) ?? '').trim();
    const rawModel = window.localStorage.getItem(GEMINI_MODEL_STORAGE_KEY);
    const geminiModel: GeminiClientModel =
      rawModel === 'gemini-3.5-flash-lite' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';
    return { preference, geminiKey, geminiModel };
  } catch {
    return { preference: 'auto', geminiKey: '', geminiModel: 'gemini-4-hydrogen' };
  }
}

export function saveLocalAiConfig(next: Partial<LocalAiConfig>): LocalAiConfig {
  const current = loadLocalAiConfig();
  const merged: LocalAiConfig = {
    preference: next.preference ?? current.preference,
    geminiKey: next.geminiKey !== undefined ? next.geminiKey.trim() : current.geminiKey,
    geminiModel: next.geminiModel ?? current.geminiModel,
  };
  try {
    window.localStorage.setItem(PREF_STORAGE_KEY, merged.preference);
    if (merged.geminiKey) window.localStorage.setItem(GEMINI_KEY_STORAGE_KEY, merged.geminiKey);
    else window.localStorage.removeItem(GEMINI_KEY_STORAGE_KEY);
    window.localStorage.setItem(GEMINI_MODEL_STORAGE_KEY, merged.geminiModel);
  } catch {
    // Ignore storage quota errors safely
  }
  return merged;
}

export function resolveActiveProvider(server: ServerIqStatus | null, local: LocalAiConfig): AiProviderKind {
  if (local.preference === 'server' && server?.available) return 'server';
  if (local.preference === 'byok-gemini' && local.geminiKey) return 'byok-gemini';
  if (local.preference === 'puter') return 'puter';

  if (server?.available) return 'server';
  if (local.geminiKey) return 'byok-gemini';
  return 'puter';
}

export async function probeServerIqStatus(): Promise<ServerIqStatus> {
  try {
    const response = await fetch('/.netlify/functions/iq?action=status', {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) return { available: false, model: 'gemini-4-hydrogen', requireAuth: false, requirePro: false };
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      return { available: false, model: 'gemini-4-hydrogen', requireAuth: false, requirePro: false };
    }
    const data = (await response.json()) as Partial<ServerIqStatus>;
    return {
      available: Boolean(data.available),
      model: typeof data.model === 'string' ? data.model : 'gemini-4-hydrogen',
      requireAuth: Boolean(data.requireAuth),
      requirePro: Boolean(data.requirePro),
    };
  } catch {
    return { available: false, model: 'gemini-4-hydrogen', requireAuth: false, requirePro: false };
  }
}

export function buildGeminiInteractionPayload(options: {
  model: string;
  system: string;
  messages: AiTurnMessage[];
  tools?: AiToolDeclaration[];
  maxTokens?: number;
}) {
  const input = options.messages.slice(-12).map((msg) => ({
    type: msg.role === 'assistant' ? ('model_output' as const) : ('user_input' as const),
    content: [{ type: 'text' as const, text: msg.content }],
  }));

  const tools = options.tools?.length
    ? options.tools.map((tool) => ({
        type: 'function' as const,
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      }))
    : undefined;

  return {
    model: options.model,
    store: false,
    ...(options.system ? { system_instruction: options.system } : {}),
    input,
    ...(tools ? { tools } : {}),
    generation_config: {
      max_output_tokens: options.maxTokens ?? 1600,
    },
  };
}

export function parseGeminiInteractionResponse(raw: unknown): { text: string; toolCalls: NormalizedToolCall[] } {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const steps = Array.isArray(obj.steps) ? obj.steps : [];
  const textParts: string[] = [];
  const toolCalls: NormalizedToolCall[] = [];

  for (const rawStep of steps) {
    if (!rawStep || typeof rawStep !== 'object') continue;
    const step = rawStep as Record<string, unknown>;
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const rawPart of step.content) {
        if (!rawPart || typeof rawPart !== 'object') continue;
        const part = rawPart as Record<string, unknown>;
        if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
          textParts.push(part.text.trim());
        }
      }
    } else if (step.type === 'function_call' && typeof step.name === 'string') {
      let parsedArgs: unknown = step.arguments ?? {};
      if (typeof parsedArgs === 'string') {
        try { parsedArgs = JSON.parse(parsedArgs); } catch { parsedArgs = {}; }
      }
      toolCalls.push({
        id: typeof step.id === 'string' ? step.id : `fc-${toolCalls.length + 1}`,
        name: step.name,
        arguments: parsedArgs,
      });
    }
  }

  return {
    text: textParts.join('\n\n').trim(),
    toolCalls,
  };
}

export function toPuterTools(tools: AiToolDeclaration[]) {
  return tools.map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

let puterLoadPromise: Promise<void> | null = null;

function ensurePuterLoaded(): Promise<void> {
  if (window.puter?.ai?.chat) return Promise.resolve();
  if (puterLoadPromise) return puterLoadPromise;

  puterLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = window.setTimeout(() => {
      script.remove();
      puterLoadPromise = null;
      reject(new Error('Tempo esgotado ao carregar o motor Puter.'));
    }, 15_000);

    script.src = 'https://js.puter.com/v2/';
    script.async = true;
    script.dataset.surrealIq = 'puter';
    script.onload = () => {
      window.clearTimeout(timeout);
      if (window.puter?.ai?.chat) resolve();
      else {
        puterLoadPromise = null;
        reject(new Error('O motor Puter não ficou disponível neste navegador.'));
      }
    };
    script.onerror = () => {
      window.clearTimeout(timeout);
      script.remove();
      puterLoadPromise = null;
      reject(new Error('Não foi possível conectar ao Puter. Verifique sua internet ou use uma chave Gemini.'));
    };
    document.head.appendChild(script);
  });

  return puterLoadPromise;
}

function extractPuterText(response: PuterChatResponse): string {
  if (typeof response.text === 'string') return response.text.trim();
  const content = response.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) return content.map((part) => part.text ?? '').join('\n').trim();
  const fallback = String(response);
  return fallback === '[object Object]' ? '' : fallback.trim();
}

export async function executeAiChat(params: {
  provider: AiProviderKind;
  system: string;
  messages: AiTurnMessage[];
  tools?: AiToolDeclaration[];
  temperature?: number;
  maxTokens?: number;
  localConfig: LocalAiConfig;
}): Promise<NormalizedAiResult> {
  if (params.provider === 'server') {
    const response = await fetch('/.netlify/functions/iq', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system: params.system,
        messages: params.messages,
        tools: params.tools,
        maxTokens: params.maxTokens ?? 1600,
      }),
    });
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
      model?: string;
      text?: string;
      toolCalls?: NormalizedToolCall[];
    };
    if (!response.ok || data.error) {
      throw new Error(data.error || 'O servidor do surReal IQ não conseguiu concluir agora.');
    }
    return {
      provider: 'server',
      model: data.model,
      text: typeof data.text === 'string' ? data.text : '',
      toolCalls: Array.isArray(data.toolCalls) ? data.toolCalls : [],
    };
  }

  if (params.provider === 'byok-gemini') {
    if (!params.localConfig.geminiKey) {
      throw new Error('Adicione sua chave da API Gemini nas opções do motor ao lado para usar o modo direto.');
    }
    const payload = buildGeminiInteractionPayload({
      model: params.localConfig.geminiModel,
      system: params.system,
      messages: params.messages,
      tools: params.tools,
      maxTokens: params.maxTokens ?? 1600,
    });
    const response = await fetch(GEMINI_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'x-goog-api-key': params.localConfig.geminiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const raw = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        throw new Error('Chave Gemini inválida ou sem permissão. Confira sua chave do Google AI Studio.');
      }
      if (response.status === 429) {
        throw new Error('Limite de requisições da sua chave Gemini atingido no momento. Aguarde alguns segundos.');
      }
      throw new Error('A API do Gemini não respondeu agora. Tente novamente em instantes.');
    }
    const parsed = parseGeminiInteractionResponse(raw);
    return {
      provider: 'byok-gemini',
      model: params.localConfig.geminiModel,
      text: parsed.text,
      toolCalls: parsed.toolCalls,
    };
  }

  await ensurePuterLoaded();
  const puter = window.puter;
  if (!puter) throw new Error('Motor Puter indisponível.');
  const response = await puter.ai.chat(
    [
      { role: 'system', content: params.system },
      ...params.messages.slice(-10).map((msg) => ({ role: msg.role, content: msg.content })),
    ],
    {
      ...(params.tools?.length ? { tools: toPuterTools(params.tools) } : {}),
      temperature: params.temperature ?? 0.45,
      max_tokens: params.maxTokens ?? 1600,
      normalize: true,
    },
  );
  const rawCalls = response.message?.tool_calls ?? [];
  const toolCalls: NormalizedToolCall[] = rawCalls.flatMap((call) => {
    try {
      return [{ id: call.id, name: call.function.name, arguments: JSON.parse(call.function.arguments) }];
    } catch {
      return [];
    }
  });
  return {
    provider: 'puter',
    text: extractPuterText(response),
    toolCalls,
  };
}
