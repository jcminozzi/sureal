const COOKIE = '__Host-surreal-session';
const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const DEFAULT_MODEL = 'gemini-4-hydrogen';
const ALLOWED_MODELS = new Set(['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-4-argon', 'gemini-4-neon']);

const rateBuckets = new Map();
let globalBucket = { windowStart: Date.now(), count: 0 };

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });

const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};

const publishableKey = () => process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
const secretKey = () => process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const isLegacyJwtKey = (key) => typeof key === 'string' && key.startsWith('eyJ');

export function allowedOrigin(request) {
  if (!process.env.APP_URL) return false;
  try {
    return request.headers.get('origin') === new URL(process.env.APP_URL).origin;
  } catch {
    return false;
  }
}

export function resetRateLimitsForTests() {
  rateBuckets.clear();
  globalBucket = { windowStart: Date.now(), count: 0 };
}

function enforceRateLimit(actorKey) {
  const now = Date.now();
  const windowMs = 3_600_000;
  const perActorLimit = Math.max(1, Number(process.env.IQ_HOURLY_LIMIT || 30));
  const globalLimit = Math.max(perActorLimit, Number(process.env.IQ_GLOBAL_HOURLY_LIMIT || 400));

  if (now - globalBucket.windowStart >= windowMs) {
    globalBucket = { windowStart: now, count: 0 };
  }
  if (globalBucket.count >= globalLimit) {
    fail(429, 'O limite global de consultas da IA foi atingido nesta hora. Tente novamente mais tarde.');
  }

  if (rateBuckets.size > 5000) {
    for (const [key, entry] of rateBuckets) {
      if (now - entry.windowStart >= windowMs) rateBuckets.delete(key);
    }
  }

  const current = rateBuckets.get(actorKey);
  if (!current || now - current.windowStart >= windowMs) {
    rateBuckets.set(actorKey, { windowStart: now, count: 1 });
  } else if (current.count >= perActorLimit) {
    fail(429, 'Você atingiu o limite de mensagens por hora. Aguarde um pouco ou configure uma chave própria.');
  } else {
    current.count += 1;
  }
  globalBucket.count += 1;
}

async function supabase(path, token, admin = false) {
  const key = admin ? secretKey() : publishableKey();
  if (!process.env.SUPABASE_URL || !key) fail(503, 'Autenticação indisponível no momento.');
  const authorization = token ? { Authorization: `Bearer ${token}` } : isLegacyJwtKey(key) ? { Authorization: `Bearer ${key}` } : {};
  const response = await fetch(`${process.env.SUPABASE_URL}${path}`, {
    headers: { apikey: key, ...authorization, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) fail(401, 'Sua sessão expirou. Entre novamente em Minha conta.');
  return data;
}

async function resolveSessionUser(request) {
  const cookie = (request.headers.get('cookie') || '')
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${COOKIE}=`));
  if (!cookie) return null;
  const token = decodeURIComponent(cookie.slice(COOKIE.length + 1));
  if (!token || !process.env.SUPABASE_URL || !publishableKey()) return null;
  try {
    const user = await supabase('/auth/v1/user', token);
    return user?.id ? user : null;
  } catch {
    return null;
  }
}

async function hasActiveProSubscription(user) {
  if (!secretKey() || !process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_PRICE_ID) return false;
  const rows = await supabase(`/rest/v1/billing_customers?user_id=eq.${encodeURIComponent(user.id)}&select=customer_id`, undefined, true);
  const customerId = rows?.[0]?.customer_id;
  if (!customerId) return false;
  const response = await fetch(`https://api.stripe.com/v1/subscriptions?customer=${encodeURIComponent(customerId)}&status=all&limit=20`, {
    headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return false;
  const result = await response.json().catch(() => ({}));
  return Boolean(
    result.data?.some(
      (sub) => ['active', 'trialing'].includes(sub.status) && sub.items?.data?.some((line) => line.price?.id === process.env.STRIPE_PRICE_ID),
    ),
  );
}

async function parseJsonBody(request, limit = 250_000) {
  if (!request.headers.get('content-type')?.includes('application/json')) fail(415, 'Envie os dados em JSON.');
  const raw = await request.text();
  if (Buffer.byteLength(raw) > limit) fail(413, 'A solicitação excede o tamanho permitido.');
  try {
    return JSON.parse(raw);
  } catch {
    fail(400, 'Solicitação inválida.');
  }
}

function sanitizeSteps(messages) {
  if (!Array.isArray(messages) || messages.length === 0) fail(400, 'Informe ao menos uma mensagem.');
  return messages.slice(-12).map((item) => {
    const role = item?.role === 'assistant' ? 'model_output' : 'user_input';
    const text = String(item?.content ?? '').trim().slice(0, 16_000);
    if (!text) fail(400, 'Mensagem vazia não é permitida.');
    return {
      type: role,
      content: [{ type: 'text', text }],
    };
  });
}

function sanitizeTools(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return undefined;
  return tools.slice(0, 20).flatMap((tool) => {
    const name = typeof tool?.name === 'string' ? tool.name.trim() : '';
    const description = typeof tool?.description === 'string' ? tool.description.trim() : '';
    if (!name || !/^[a-z_][a-z0-9_]{1,63}$/i.test(name)) return [];
    const parameters = tool?.parameters && typeof tool.parameters === 'object' ? tool.parameters : { type: 'object', properties: {} };
    return [{ type: 'function', name, description, parameters }];
  });
}

function extractInteractionOutput(interaction) {
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  const textParts = [];
  const toolCalls = [];

  for (const step of steps) {
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
          textParts.push(part.text.trim());
        }
      }
    } else if (step?.type === 'function_call' && typeof step.name === 'string') {
      toolCalls.push({
        id: typeof step.id === 'string' ? step.id : `fc-${toolCalls.length + 1}`,
        name: step.name,
        arguments: step.arguments ?? {},
      });
    }
  }

  return {
    text: textParts.join('\n\n').trim(),
    toolCalls,
  };
}

export default async function handler(request) {
  try {
    const url = new URL(request.url);
    const action = url.searchParams.get('action') || 'chat';
    const configuredModel = ALLOWED_MODELS.has(process.env.GEMINI_MODEL) ? process.env.GEMINI_MODEL : DEFAULT_MODEL;
    const available = Boolean(process.env.GEMINI_API_KEY && process.env.APP_URL);
    const requirePro = process.env.IQ_REQUIRE_PRO === 'true';
    const requireAuth = requirePro || process.env.IQ_REQUIRE_AUTH === 'true';

    if (action === 'status' && request.method === 'GET') {
      return json({ available, model: configuredModel, requireAuth, requirePro });
    }

    if (request.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);
    if (!allowedOrigin(request)) return json({ error: 'Origem não permitida.' }, 403);
    if (!available) {
      return json({ error: 'O motor de IA no servidor ainda não está configurado neste ambiente.' }, 503);
    }

    const user = await resolveSessionUser(request);
    if (requireAuth && !user) {
      fail(401, 'Entre na sua conta do surReal para usar o copiloto no servidor.');
    }
    if (requirePro && user) {
      const active = await hasActiveProSubscription(user);
      if (!active) fail(403, 'O surReal IQ no servidor faz parte do plano surReal Pro.');
    }

    const clientIp = (request.headers.get('x-nf-client-connection-ip') || request.headers.get('x-forwarded-for') || 'anon').split(',')[0].trim();
    enforceRateLimit(user ? `user:${user.id}` : `ip:${clientIp}`);

    const body = await parseJsonBody(request);
    const systemInstruction = typeof body?.system === 'string' ? body.system.trim().slice(0, 60_000) : '';
    const input = sanitizeSteps(body?.messages);
    const tools = sanitizeTools(body?.tools);
    const maxOutputTokens = Math.min(2400, Math.max(256, Number(body?.maxTokens) || 1600));

    const geminiPayload = {
      model: configuredModel,
      store: false,
      ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
      input,
      ...(tools ? { tools } : {}),
      generation_config: {
        max_output_tokens: maxOutputTokens,
      },
    };

    const upstream = await fetch(GEMINI_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'x-goog-api-key': process.env.GEMINI_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(geminiPayload),
      signal: AbortSignal.timeout(25_000),
    });

    const result = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const status = upstream.status === 429 ? 429 : 502;
      fail(
        status,
        status === 429
          ? 'O provedor de IA atingiu o limite momentâneo de requisições. Tente em alguns segundos.'
          : 'O motor de IA não conseguiu processar a pergunta agora. Tente novamente.',
      );
    }

    const extracted = extractInteractionOutput(result);
    return json({
      provider: 'server',
      model: configuredModel,
      text: extracted.text,
      toolCalls: extracted.toolCalls,
    });
  } catch (error) {
    return json(
      { error: error.status ? error.message : 'Serviço de IA indisponível no momento.' },
      error.status || 503,
    );
  }
}
