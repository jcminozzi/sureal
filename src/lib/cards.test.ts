import { describe, expect, it } from 'vitest';
import { suggestCardInvoiceDate, summarizeCardInvoices } from './cards';
import type { Card, Transaction } from '../types';

const makeCard = (overrides: Partial<Card> = {}): Card => ({
  id: 'card-1',
  bankName: 'Nubank',
  closingDay: 3,
  dueDay: 10,
  creditLimit: 5000,
  ...overrides,
});

const makeTx = (overrides: Partial<Transaction> = {}): Transaction => ({
  id: 'tx-1',
  amount: 200,
  type: 'expense',
  status: 'pending',
  description: 'Compra cartão',
  categoryLabel: 'Compras',
  categoryIcon: '🛍️',
  date: '2026-09-10T12:00:00.000',
  cardId: 'card-1',
  ...overrides,
});

describe('suggestCardInvoiceDate', () => {
  it('calcula vencimento no mesmo mês antes do fechamento e no mês seguinte após o fechamento', () => {
    const card = makeCard({ closingDay: 3, dueDay: 10 });
    expect(suggestCardInvoiceDate('2026-09-02', card)).toBe('2026-09-10');
    expect(suggestCardInvoiceDate('2026-09-03', card)).toBe('2026-10-10');
  });

  it('lida com ciclos em que o fechamento ocorre no fim do mês e o vencimento no início do mês seguinte', () => {
    const card = makeCard({ closingDay: 25, dueDay: 5 });
    expect(suggestCardInvoiceDate('2026-09-20', card)).toBe('2026-10-05');
    expect(suggestCardInvoiceDate('2026-09-25', card)).toBe('2026-11-05');
  });

  it('ajusta o dia de vencimento para o último dia útil válido em fevereiro', () => {
    const card = makeCard({ closingDay: 20, dueDay: 31 });
    expect(suggestCardInvoiceDate('2026-01-25', card)).toBe('2026-02-28');
  });
});

describe('summarizeCardInvoices', () => {
  it('consolida total do mês, estornos, limite comprometido e status da fatura', () => {
    const card = makeCard({ creditLimit: 2000, dueDay: 10 });
    const transactions: Transaction[] = [
      makeTx({ id: 'tx-1', amount: 600, status: 'pending', date: '2026-09-10T12:00:00.000' }),
      makeTx({ id: 'tx-2', amount: 100, type: 'income', status: 'pending', description: 'Estorno', date: '2026-09-10T12:00:00.000' }),
      makeTx({ id: 'tx-3', amount: 500, status: 'pending', date: '2026-10-10T12:00:00.000' }),
    ];

    const [openSummary] = summarizeCardInvoices([card], transactions, new Date(2026, 8, 1), new Date(2026, 8, 5));
    expect(openSummary.total).toBe(500);
    expect(openSummary.pendingTotal).toBe(500);
    expect(openSummary.committedTotal).toBe(1000);
    expect(openSummary.limitUsagePercent).toBe(50);
    expect(openSummary.availableLimit).toBe(1000);
    expect(openSummary.status).toBe('open');
    expect(openSummary.pendingExpenseIds).toEqual(['tx-1']);

    const [overdueSummary] = summarizeCardInvoices([card], transactions, new Date(2026, 8, 1), new Date(2026, 8, 15));
    expect(overdueSummary.status).toBe('overdue');
  });
});
