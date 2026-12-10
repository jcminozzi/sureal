import { afterEach, describe, expect, it, vi } from 'vitest';
import handler, { resetRateLimitsForTests } from '../netlify/functions/iq.mjs';

afterEach(() => {
  resetRateLimitsForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('surReal IQ server function (Gemini Interactions v1)', () => {
  it('reports unavailable when GEMINI_API_KEY is not configured', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('APP_URL', 'https://surreal.example');
    const response = await handler(new Request('https://surreal.example/.netlify/functions/iq?action=status'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ available: false, model: 'gemini-4-hydrogen' });
  });

  it('rejects foreign origins on POST mutations', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    vi.stubEnv('APP_URL', 'https://surreal.example');
    const response = await handler(
      new Request('https://surreal.example/.netlify/functions/iq', {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Oi' }] }),
      }),
    );
    expect(response.status).toBe(403);
  });

  it('calls Gemini v1/interactions with store=false and parses model_output + function_call steps', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    vi.stubEnv('APP_URL', 'https://surreal.example');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'int_123',
          status: 'requires_action',
          steps: [
            { type: 'thought', signature: 'sig_1' },
            { type: 'model_output', content: [{ type: 'text', text: 'Preparei seu limite mensal para Mercado.' }] },
            { type: 'function_call', id: 'fc_1', name: 'set_budget', arguments: { categoryLabel: 'Mercado', amount: 1200 } },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await handler(
      new Request('https://surreal.example/.netlify/functions/iq', {
        method: 'POST',
        headers: { Origin: 'https://surreal.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system: 'Sistema surReal IQ',
          messages: [{ role: 'user', content: 'Defina limite de 1200 para Mercado' }],
          tools: [{ name: 'set_budget', description: 'Define limite', parameters: { type: 'object', properties: {} } }],
        }),
      }),
    );

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data).toEqual({
      provider: 'server',
      model: 'gemini-4-hydrogen',
      text: 'Preparei seu limite mensal para Mercado.',
      toolCalls: [{ id: 'fc_1', name: 'set_budget', arguments: { categoryLabel: 'Mercado', amount: 1200 } }],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe('https://generativelanguage.googleapis.com/v1/interactions');
    expect(calledInit.headers['x-goog-api-key']).toBe('test-gemini-key');
    const sentPayload = JSON.parse(calledInit.body);
    expect(sentPayload.store).toBe(false);
    expect(sentPayload.model).toBe('gemini-4-hydrogen');
    expect(sentPayload.tools[0]).toMatchObject({ type: 'function', name: 'set_budget' });
    expect(sentPayload.input[0]).toEqual({
      type: 'user_input',
      content: [{ type: 'text', text: 'Defina limite de 1200 para Mercado' }],
    });
  });

  it('enforces hourly per-actor rate limits', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    vi.stubEnv('APP_URL', 'https://surreal.example');
    vi.stubEnv('IQ_HOURLY_LIMIT', '1');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'int_1', status: 'completed', steps: [] }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const makeReq = () =>
      new Request('https://surreal.example/.netlify/functions/iq', {
        method: 'POST',
        headers: {
          Origin: 'https://surreal.example',
          'Content-Type': 'application/json',
          'x-nf-client-connection-ip': '203.0.113.10',
        },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Teste' }] }),
      });

    expect((await handler(makeReq())).status).toBe(200);
    expect((await handler(makeReq())).status).toBe(429);
  });

  it('enforces authentication when IQ_REQUIRE_AUTH=true', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    vi.stubEnv('APP_URL', 'https://surreal.example');
    vi.stubEnv('IQ_REQUIRE_AUTH', 'true');

    const response = await handler(
      new Request('https://surreal.example/.netlify/functions/iq', {
        method: 'POST',
        headers: { Origin: 'https://surreal.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Oi' }] }),
      }),
    );
    expect(response.status).toBe(401);
  });
});
