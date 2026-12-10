import { describe, expect, it } from 'vitest';
import { appendSnapshotCapped, createDataSnapshot } from './versions';
import type { Transaction } from '../types';

const tx = (overrides: Partial<Transaction> = {}): Transaction => ({
  id: 'tx-1',
  amount: 500,
  type: 'income',
  status: 'paid',
  description: 'Salário',
  categoryLabel: 'Salário',
  categoryIcon: '💰',
  date: '2026-12-01T12:00:00.000',
  ...overrides,
});

const baseState = () => ({
  transactions: [tx(), tx({ id: 'tx-2', type: 'expense', amount: 180, description: 'Mercado' })],
  cards: [{ id: 'c1', bankName: 'Nubank', dueDay: 10 }],
  goals: [{ id: 'g1', name: 'Reserva', target: 5000, current: 1000 }],
  budgets: { Mercado: 800 },
  investments: [],
  loans: [],
  importRules: [],
  userName: 'João',
  theme: 'light' as const,
});

describe('local version snapshots', () => {
  it('captures an immutable v5 backup snapshot with summary metrics', () => {
    const state = baseState();
    const snapshot = createDataSnapshot(state, 'Antes de importar fatura', 'manual');
    state.transactions.push(tx({ id: 'tx-3', amount: 999 }));

    expect(snapshot.label).toBe('Antes de importar fatura');
    expect(snapshot.origin).toBe('manual');
    expect(snapshot.data.version).toBe(5);
    expect(snapshot.data.app).toBe('meus-gastinhos');
    expect(snapshot.summary).toEqual({
      transactionsCount: 2,
      cardsCount: 1,
      goalsCount: 1,
      balance: 320,
    });
    expect(snapshot.data.transactions).toHaveLength(2);
  });

  it('keeps newest snapshots first and respects max cap', () => {
    const first = createDataSnapshot(baseState(), 'V1');
    const second = createDataSnapshot(baseState(), 'V2');
    const third = createDataSnapshot(baseState(), 'V3');
    const list = appendSnapshotCapped(appendSnapshotCapped([first], second, 2), third, 2);
    expect(list.map((item) => item.label)).toEqual(['V3', 'V2']);
  });
});
