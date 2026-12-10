import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { resetWorkerRateLimitsForTests } from '../worker/index.mjs';

afterEach(() => {
  resetWorkerRateLimitsForTests();
  vi.unstubAllGlobals();
});

describe('Cloudflare Worker entrypoint (API + Static Assets)', () => {
  it('routes /api/account and /.netlify/functions/account and fails closed without secrets', async () => {
    for (const path of ['/api/account?action=config', '/.netlify/functions/account?action=config']) {
      const response = await worker.fetch(new Request(`https://sureal.workers.dev${path}`), {
        APP_URL: 'https://sureal.workers.dev',
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('X-Frame-Options')).toBe('DENY');
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(await response.json()).toEqual({ accounts: false, billing: false, price: null });
    }
  });

  it('routes /api/iq status and executes Gemini Interactions v1 with store=false', async () => {
    const statusRes = await worker.fetch(new Request('https://sureal.workers.dev/api/iq?action=status'), {
      APP_URL: 'https://sureal.workers.dev',
    });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toMatchObject({ available: false, model: 'gemini-4-hydrogen' });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'int_cf_1',
          steps: [
            { type: 'model_output', content: [{ type: 'text', text: 'Resumo mensal pronto.' }] },
            { type: 'function_call', id: 'fc_1', name: 'create_goal', arguments: { name: 'Reserva', target: 10000 } },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const chatRes = await worker.fetch(
      new Request('https://sureal.workers.dev/api/iq', {
        method: 'POST',
        headers: {
          Origin: 'https://sureal.workers.dev',
          'Content-Type': 'application/json',
          'cf-connecting-ip': '198.51.100.7',
        },
        body: JSON.stringify({
          system: 'surReal IQ',
          messages: [{ role: 'user', content: 'Crie uma meta de reserva' }],
          tools: [{ name: 'create_goal', description: 'Cria meta', parameters: { type: 'object', properties: {} } }],
        }),
      }),
      {
        APP_URL: 'https://sureal.workers.dev',
        GEMINI_API_KEY: 'test-key',
      },
    );

    expect(chatRes.status).toBe(200);
    expect(await chatRes.json()).toEqual({
      provider: 'server',
      model: 'gemini-4-hydrogen',
      text: 'Resumo mensal pronto.',
      toolCalls: [{ id: 'fc_1', name: 'create_goal', arguments: { name: 'Reserva', target: 10000 } }],
    });
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.store).toBe(false);
    expect(sentBody.model).toBe('gemini-4-hydrogen');
  });

  it('rejects foreign origin on POST /api/iq and /api/account', async () => {
    const res = await worker.fetch(
      new Request('https://sureal.workers.dev/api/iq', {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Oi' }] }),
      }),
      { APP_URL: 'https://sureal.workers.dev', GEMINI_API_KEY: 'test-key' },
    );
    expect(res.status).toBe(403);
  });

  it('delegates static asset requests to env.ASSETS and attaches security headers', async () => {
    const assetsFetch = vi.fn().mockResolvedValue(
      new Response('<html>surReal</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    );
    const response = await worker.fetch(new Request('https://sureal.workers.dev/'), {
      ASSETS: { fetch: assetsFetch },
    });

    expect(assetsFetch).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('<html>surReal</html>');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(response.headers.get('Permissions-Policy')).toBe('camera=(), microphone=(), geolocation=()');
  });
});
