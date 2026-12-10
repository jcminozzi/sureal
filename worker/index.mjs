const COOKIE = '__Host-surreal-session';
const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const DEFAULT_MODEL = 'gemini-4-hydrogen';
const ALLOWED_MODELS = new Set(['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-4-argon', 'gemini-4-neon']);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const encoder = new TextEncoder();
const rateBuckets = new Map();
let globalBucket = { windowStart: Date.now(), count: 0 };

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...headers,
    },
  });

const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};

const publishableKey = (env) => env?.SUPABASE_PUBLISHABLE_KEY || env?.SUPABASE_ANON_KEY;
const secretKey = (env) => env?.SUPABASE_SECRET_KEY || env?.SUPABASE_SERVICE_ROLE_KEY;
const isLegacyJwtKey = (key) => typeof key === 'string' && key.startsWith('eyJ');
const accountsConfigured = (env) => Boolean(env?.SUPABASE_URL && publishableKey(env) && env?.APP_URL);
const billingReady = (env) =>
  Boolean(env?.BILLING_ENABLED === 'true' && env?.STRIPE_SECRET_KEY && env?.STRIPE_PRICE_ID && secretKey(env));

export function sessionCookie(token, seconds = 3600) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.min(3600, Math.max(0, seconds))}`;
}

export function allowedOrigin(request, env) {
  if (!env?.APP_URL) return false;
  try {
    return request.headers.get('origin') === new URL(env.APP_URL).origin;
  } catch {
    return false;
  }
}

export function resetWorkerRateLimitsForTests() {
  rateBuckets.clear();
  globalBucket = { windowStart: Date.now(), count: 0 };
}

function byteLength(text) {
  return encoder.encode(text).byteLength;
}

async function parseJsonBody(request, limit = 1_500_000) {
  if (!request.headers.get('content-type')?.includes('application/json')) fail(415, 'Envie dados em JSON.');
  const raw = await request.text();
  if (byteLength(raw) > limit) fail(413, 'Os dados excedem o limite permitido.');
  try {
    return JSON.parse(raw);
  } catch {
    fail(400, 'Dados inválidos.');
  }
}

async function upstreamJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(12_000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    fail(
      response.status === 429 ? 429 : 502,
      response.status === 429
        ? 'Muitas tentativas. Aguarde antes de tentar novamente.'
        : 'O serviço não concluiu a operação. Confira os dados e tente novamente.',
    );
  }
  return data;
}

function supabaseRequest(env, path, options = {}, token, admin = false) {
  const key = admin ? secretKey(env) : publishableKey(env);
  if (!env?.SUPABASE_URL || !key) fail(503, 'Autenticação indisponível no momento.');
  const authorization = token
    ? { Authorization: `Bearer ${token}` }
    : isLegacyJwtKey(key)
      ? { Authorization: `Bearer ${key}` }
      : {};
  return upstreamJson(`${env.SUPABASE_URL}${path}`, {
    ...options,
    headers: { apikey: key, ...authorization, 'Content-Type': 'application/json', ...options.headers },
  });
}

function extractSessionToken(request) {
  const cookie = (request.headers.get('cookie') || '')
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${COOKIE}=`));
  if (!cookie) return null;
  try {
    return decodeURIComponent(cookie.slice(COOKIE.length + 1));
  } catch {
    return null;
  }
}

async function requireIdentity(request, env) {
  const token = extractSessionToken(request);
  if (!token) fail(401, 'Entre na sua conta para continuar.');
  let user;
  try {
    user = await supabaseRequest(env, '/auth/v1/user', {}, token);
  } catch {
    fail(401, 'Sua sessão terminou. Entre novamente.');
  }
  if (!user?.id) fail(401, 'Sessão inválida.');
  return { user, token };
}

async function resolveOptionalUser(request, env) {
  const token = extractSessionToken(request);
  if (!token || !env?.SUPABASE_URL || !publishableKey(env)) return null;
  try {
    const user = await supabaseRequest(env, '/auth/v1/user', {}, token);
    return user?.id ? user : null;
  } catch {
    return null;
  }
}

function stripeRequest(env, path, fields, idempotencyKey) {
  return upstreamJson(`https://api.stripe.com/v1/${path}`, {
    method: fields ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      ...(fields ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    ...(fields ? { body: new URLSearchParams(fields).toString() } : {}),
  });
}

async function customerFor(env, user, create = false) {
  const rows = await supabaseRequest(
    env,
    `/rest/v1/billing_customers?user_id=eq.${encodeURIComponent(user.id)}&select=customer_id`,
    {},
    undefined,
    true,
  );
  if (rows[0]?.customer_id) return rows[0].customer_id;
  if (!create) return null;
  const customer = await stripeRequest(
    env,
    'customers',
    { email: user.email, 'metadata[user_id]': user.id },
    `surreal-customer-${user.id}`,
  );
  await supabaseRequest(
    env,
    '/rest/v1/billing_customers?on_conflict=user_id',
    {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates' },
      body: JSON.stringify({ user_id: user.id, customer_id: customer.id }),
    },
    undefined,
    true,
  );
  const saved = await customerFor(env, user);
  if (!saved) fail(502, 'Não foi possível preparar sua assinatura.');
  return saved;
}

async function subscriptionFor(env, user) {
  if (!secretKey(env)) return { active: false, customer: null, subscription: null, hasOpenSubscription: false };
  const customer = await customerFor(env, user);
  if (!customer) return { active: false, customer: null, subscription: null, hasOpenSubscription: false };
  if (!env?.STRIPE_SECRET_KEY || !env?.STRIPE_PRICE_ID) {
    fail(503, 'Não foi possível verificar sua assinatura. Tente novamente mais tarde.');
  }
  const result = await stripeRequest(env, `subscriptions?customer=${encodeURIComponent(customer)}&status=all&limit=100`);
  const subscription = result.data?.find(
    (item) =>
      ['active', 'trialing'].includes(item.status) &&
      item.items?.data?.some((line) => line.price.id === env.STRIPE_PRICE_ID),
  );
  const hasOpenSubscription = result.data?.some((item) => !['canceled', 'incomplete_expired'].includes(item.status));
  return { active: Boolean(subscription), customer, subscription, hasOpenSubscription };
}

export async function handleAccount(request, env = {}) {
  try {
    const action = new URL(request.url).searchParams.get('action') || 'session';
    if (!['GET', 'POST'].includes(request.method)) return json({ error: 'Método não permitido.' }, 405);
    if (request.method === 'POST' && !allowedOrigin(request, env)) return json({ error: 'Origem não permitida.' }, 403);

    if (action === 'config' && request.method === 'GET') {
      let price = null;
      if (billingReady(env)) {
        const configuredPrice = await stripeRequest(env, `prices/${encodeURIComponent(env.STRIPE_PRICE_ID)}`);
        if (configuredPrice.active && configuredPrice.recurring && configuredPrice.unit_amount !== null) {
          price = {
            amount: configuredPrice.unit_amount / 100,
            currency: configuredPrice.currency,
            interval: configuredPrice.recurring.interval,
            intervalCount: configuredPrice.recurring.interval_count,
          };
        }
      }
      return json({ accounts: accountsConfigured(env), billing: billingReady(env) && Boolean(price), price });
    }

    if (!accountsConfigured(env)) {
      return json({ error: 'Contas online ainda não estão disponíveis. Seus dados locais continuam acessíveis.' }, 503);
    }

    if (action === 'logout' && request.method === 'POST') {
      return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
    }

    if (action === 'send-link' && request.method === 'POST') {
      const body = await parseJsonBody(request, 2048);
      if (typeof body.email !== 'string' || body.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
        fail(400, 'Informe um e-mail válido.');
      }
      const redirectTo = `${new URL(env.APP_URL).origin}/?account=1`;
      await supabaseRequest(env, '/auth/v1/otp', {
        method: 'POST',
        body: JSON.stringify({ email: body.email, create_user: true, email_redirect_to: redirectTo }),
      });
      return json({ ok: true });
    }

    if (action === 'adopt-session' && request.method === 'POST') {
      const body = await parseJsonBody(request, 8192);
      if (typeof body.accessToken !== 'string' || body.accessToken.length < 40 || body.accessToken.length > 8000) {
        fail(400, 'Link de acesso inválido.');
      }
      const user = await supabaseRequest(env, '/auth/v1/user', {}, body.accessToken);
      if (!user?.id || !user.email) fail(401, 'O link de acesso expirou ou já foi usado.');
      return json({ email: user.email }, 200, { 'Set-Cookie': sessionCookie(body.accessToken, 3600) });
    }

    const { user, token } = await requireIdentity(request, env);

    if (action === 'session' && request.method === 'GET') {
      const membership = await subscriptionFor(env, user);
      return json({
        email: user.email,
        active: membership.active,
        hasBillingAccount: Boolean(membership.customer),
        cancelAtPeriodEnd: Boolean(membership.subscription?.cancel_at_period_end),
      });
    }

    if (['checkout', 'portal'].includes(action) && request.method === 'POST') {
      if (action === 'checkout' && !billingReady(env)) fail(503, 'As assinaturas ainda não estão abertas.');
      const membership = await subscriptionFor(env, user);
      if (action === 'portal' && !membership.customer) fail(404, 'Sua conta ainda não possui um perfil de cobrança.');
      const customer = membership.customer || (await customerFor(env, user, true));
      const origin = new URL(env.APP_URL).origin;
      if (action === 'portal' || membership.hasOpenSubscription) {
        const portal = await stripeRequest(env, 'billing_portal/sessions', { customer, return_url: `${origin}/?account=1` });
        return json({ url: portal.url });
      }
      const checkout = await stripeRequest(
        env,
        'checkout/sessions',
        {
          mode: 'subscription',
          customer,
          'line_items[0][price]': env.STRIPE_PRICE_ID,
          'line_items[0][quantity]': '1',
          client_reference_id: user.id,
          'subscription_data[metadata][user_id]': user.id,
          success_url: `${origin}/?account=1`,
          cancel_url: `${origin}/?account=1`,
          locale: 'pt-BR',
          expires_at: String((Math.floor(Date.now() / 1000 / 1800) + 2) * 1800),
        },
        `surreal-checkout-${user.id}-${Math.floor(Date.now() / 1800000)}`,
      );
      return json({ url: checkout.url });
    }

    if (action === 'cloud' && request.method === 'GET') {
      const rows = await supabaseRequest(env, '/rest/v1/financial_backups?select=payload,updated_at', {}, token);
      return json({ backup: rows[0] ?? null });
    }

    if (action === 'cloud' && request.method === 'POST') {
      const membership = await subscriptionFor(env, user);
      if (!membership.active) fail(403, 'O backup na nuvem requer uma assinatura ativa.');
      const body = await parseJsonBody(request);
      if (body?.app !== 'meus-gastinhos' || body.version !== 5 || !Array.isArray(body.transactions) || !Array.isArray(body.cards)) {
        fail(400, 'Backup inválido.');
      }
      const updatedAt = new Date().toISOString();
      await supabaseRequest(
        env,
        '/rest/v1/financial_backups?on_conflict=user_id',
        {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify({ user_id: user.id, payload: body, updated_at: updatedAt }),
        },
        undefined,
        true,
      );
      return json({ updatedAt });
    }

    if (action === 'delete-cloud' && request.method === 'POST') {
      await supabaseRequest(env, '/rest/v1/financial_backups', { method: 'DELETE' }, token);
      return json({ ok: true });
    }

    if (action === 'delete-account' && request.method === 'POST') {
      if (!secretKey(env)) fail(503, 'A exclusão de conta está temporariamente indisponível.');
      const membership = await subscriptionFor(env, user);
      if (membership.customer) {
        const subscriptions = await stripeRequest(
          env,
          `subscriptions?customer=${encodeURIComponent(membership.customer)}&status=all&limit=100`,
        );
        if (subscriptions.data?.some((item) => !['canceled', 'incomplete_expired'].includes(item.status))) {
          fail(409, 'Encerre sua assinatura no portal antes de excluir a conta.');
        }
      }
      await supabaseRequest(env, `/auth/v1/admin/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' }, undefined, true);
      return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
    }

    return json({ error: 'Operação não encontrada.' }, 404);
  } catch (error) {
    return json(
      { error: error.status ? error.message : 'Serviço indisponível. Tente novamente mais tarde.' },
      error.status || 503,
    );
  }
}

function enforceRateLimit(actorKey, env) {
  const now = Date.now();
  const windowMs = 3_600_000;
  const perActorLimit = Math.max(1, Number(env?.IQ_HOURLY_LIMIT || 30));
  const globalLimit = Math.max(perActorLimit, Number(env?.IQ_GLOBAL_HOURLY_LIMIT || 400));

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
    const parameters =
      tool?.parameters && typeof tool.parameters === 'object'
        ? tool.parameters
        : { type: 'object', properties: {} };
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

export async function handleIq(request, env = {}) {
  try {
    const url = new URL(request.url);
    const action = url.searchParams.get('action') || 'chat';
    const configuredModel = ALLOWED_MODELS.has(env?.GEMINI_MODEL) ? env.GEMINI_MODEL : DEFAULT_MODEL;
    const available = Boolean(env?.GEMINI_API_KEY && env?.APP_URL);
    const requirePro = env?.IQ_REQUIRE_PRO === 'true';
    const requireAuth = requirePro || env?.IQ_REQUIRE_AUTH === 'true';

    if (action === 'status' && request.method === 'GET') {
      return json({ available, model: configuredModel, requireAuth, requirePro });
    }

    if (request.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);
    if (!allowedOrigin(request, env)) return json({ error: 'Origem não permitida.' }, 403);
    if (!available) {
      return json({ error: 'O motor de IA no servidor ainda não está configurado neste ambiente.' }, 503);
    }

    const user = await resolveOptionalUser(request, env);
    if (requireAuth && !user) {
      fail(401, 'Entre na sua conta do surReal para usar o copiloto no servidor.');
    }
    if (requirePro && user) {
      const membership = await subscriptionFor(env, user);
      if (!membership.active) fail(403, 'O surReal IQ no servidor faz parte do plano surReal Pro.');
    }

    const clientIp = (
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-nf-client-connection-ip') ||
      request.headers.get('x-forwarded-for') ||
      'anon'
    )
      .split(',')[0]
      .trim();
    enforceRateLimit(user ? `user:${user.id}` : `ip:${clientIp}`, env);

    const body = await parseJsonBody(request, 250_000);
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
        'x-goog-api-key': env.GEMINI_API_KEY,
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

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env = {}) {
    const { pathname } = new URL(request.url);

    if (pathname === '/api/account' || pathname === '/.netlify/functions/account') {
      return handleAccount(request, env);
    }

    if (pathname === '/api/iq' || pathname === '/.netlify/functions/iq') {
      return handleIq(request, env);
    }

    if (env?.ASSETS && typeof env.ASSETS.fetch === 'function') {
      const assetResponse = await env.ASSETS.fetch(request);
      return withSecurityHeaders(assetResponse);
    }

    return json({ error: 'Recurso não encontrado.' }, 404);
  },
};
