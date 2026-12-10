import { describe, expect, it } from 'vitest';
import {
  buildGeminiInteractionPayload,
  parseGeminiInteractionResponse,
  resolveActiveProvider,
  toPuterTools,
  type ServerIqStatus,
} from './aiProvider';

const serverOnline: ServerIqStatus = { available: true, model: 'gemini-4-hydrogen', requireAuth: false, requirePro: false };
const serverOffline: ServerIqStatus = { available: false, model: 'gemini-4-hydrogen', requireAuth: false, requirePro: false };

describe('hybrid AI provider routing and Gemini v1 serialization', () => {
  it('prioritizes server -> local Gemini BYOK -> Puter fallback in auto mode', () => {
    expect(resolveActiveProvider(serverOnline, { preference: 'auto', geminiKey: 'AIzaTest', geminiModel: 'gemini-4-hydrogen' })).toBe('server');
    expect(resolveActiveProvider(serverOffline, { preference: 'auto', geminiKey: 'AIzaTest', geminiModel: 'gemini-4-hydrogen' })).toBe('byok-gemini');
    expect(resolveActiveProvider(serverOffline, { preference: 'auto', geminiKey: '', geminiModel: 'gemini-4-hydrogen' })).toBe('puter');
    expect(resolveActiveProvider(serverOnline, { preference: 'puter', geminiKey: 'AIzaTest', geminiModel: 'gemini-4-hydrogen' })).toBe('puter');
  });

  it('builds a privacy-first Gemini v1/interactions payload with store=false', () => {
    const payload = buildGeminiInteractionPayload({
      model: 'gemini-4-hydrogen',
      system: 'Copiloto financeiro',
      messages: [
        { role: 'assistant', content: 'Olá' },
        { role: 'user', content: 'Como estão meus gastos?' },
      ],
      tools: [{ name: 'set_budget', description: 'Define limite', parameters: { type: 'object', properties: {} } }],
      maxTokens: 1200,
    });

    expect(payload.store).toBe(false);
    expect(payload.model).toBe('gemini-4-hydrogen');
    expect(payload.system_instruction).toBe('Copiloto financeiro');
    expect(payload.generation_config).toEqual({ max_output_tokens: 1200 });
    expect(payload.input).toEqual([
      { type: 'model_output', content: [{ type: 'text', text: 'Olá' }] },
      { type: 'user_input', content: [{ type: 'text', text: 'Como estão meus gastos?' }] },
    ]);
    expect(payload.tools?.[0]).toMatchObject({ type: 'function', name: 'set_budget' });
  });

  it('parses Gemini steps response and formats Puter tool schemas', () => {
    const parsed = parseGeminiInteractionResponse({
      steps: [
        { type: 'thought', signature: 'opaque' },
        { type: 'model_output', content: [{ type: 'text', text: 'Análise concluída.' }] },
        { type: 'function_call', id: 'call-9', name: 'create_goal', arguments: '{"name":"Viagem","target":5000}' },
      ],
    });
    expect(parsed.text).toBe('Análise concluída.');
    expect(parsed.toolCalls).toEqual([{ id: 'call-9', name: 'create_goal', arguments: { name: 'Viagem', target: 5000 } }]);

    const puterTools = toPuterTools([{ name: 'create_goal', description: 'Cria meta', parameters: { type: 'object' } }]);
    expect(puterTools[0]).toEqual({
      type: 'function',
      function: { name: 'create_goal', description: 'Cria meta', parameters: { type: 'object' } },
    });
  });
});
