import { describe, expect, it } from 'vitest';
import {
  actionFromToolCall,
  buildFinancialSnapshot,
  checkScopeGuardrail,
  deriveContextualPrompts,
  deriveFinancialInsights,
  loanPlanFromAssistantAction,
  parseAssistantReply,
  transactionFromAssistantAction,
  transactionsFromAssistantAction,
  visualFromToolCall,
  type FinancialAssistantInput,
} from './financialAssistant';
import type { Transaction } from '../types';

const transaction = (changes: Partial<Transaction> = {}): Transaction => ({
  id: 'tx-1',
  amount: 120,
  type: 'expense',
  status: 'paid',
  description: 'Supermercado',
  categoryLabel: 'Mercado',
  categoryIcon: '🛒',
  date: '2026-09-10T12:00:00.000',
  ...changes,
});

const input = (changes: Partial<FinancialAssistantInput> = {}): FinancialAssistantInput => ({
  transactions: [transaction()],
  budgets: { Mercado: 500 },
  goals: [{ id: 'goal-1', name: 'Reserva', target: 1000, current: 200 }],
  cards: [{ id: 'card-1', bankName: 'Nubank', dueDay: 10, closingDay: 3, creditLimit: 3000 }],
  investments: [{ id: 'inv-1', name: 'Tesouro Selic', type: 'treasury', institution: 'Tesouro', investedAmount: 1000, currentValue: 1120, updatedAt: '2026-09-10' }],
  currentDate: new Date('2026-09-15T12:00:00'),
  userName: 'João',
  ...changes,
});

describe('financial assistant', () => {
  it('builds a bounded, structured snapshot with 6-month history, cards and wealth', () => {
    const many = Array.from({ length: 100 }, (_, index) => transaction({ id: `tx-${index}`, description: `Item ${index}` }));
    const snapshot = buildFinancialSnapshot(input({ transactions: many }));
    expect(snapshot.selectedMonth.paidExpenses).toBe(12000);
    expect(snapshot.recentTransactions).toHaveLength(80);
    expect(snapshot.historyLast6Months).toHaveLength(6);
    expect(snapshot.person).toBe('João');
    expect(snapshot.validCategories.some((item) => item.label === 'Mercado')).toBe(true);
  });

  it('normalizes single and installment card transactions strictly within surReal rules', () => {
    const singleAction = actionFromToolCall('add_transaction', {
      amount: 49.9,
      type: 'expense',
      status: 'paid',
      description: 'Padaria',
      categoryLabel: 'Alimentação',
      date: '2026-09-23',
    }, input());
    expect(singleAction?.type).toBe('add_transaction');
    if (!singleAction || singleAction.type !== 'add_transaction') throw new Error('Expected transaction action');
    const created = transactionFromAssistantAction(singleAction);
    expect(created.amount).toBe(49.9);
    expect(created.categoryLabel).toBe('Alimentação');
    expect(created.date).toContain('2026-09-23');

    const installmentAction = actionFromToolCall('add_transaction', {
      amount: 600,
      type: 'expense',
      status: 'pending',
      description: 'Monitor',
      categoryLabel: 'Compras',
      date: '2026-09-20',
      cardName: 'nubank',
      installments: 6,
    }, input());
    if (!installmentAction || installmentAction.type !== 'add_transaction') throw new Error('Expected installment action');
    const series = transactionsFromAssistantAction(installmentAction);
    expect(series).toHaveLength(6);
    expect(series[0].cardId).toBe('card-1');
    expect(series[5].installment).toBe('6/6');
  });

  it('validates multi-category budget plans, invoice payments, investments, loans and import rules', () => {
    const budgetPlan = actionFromToolCall('set_budget_plan', {
      items: [
        { categoryLabel: 'Mercado', amount: 1200 },
        { categoryLabel: 'Alimentação', amount: 600 },
        { categoryLabel: 'Categoria Fantasma', amount: 999 },
      ],
    }, input());
    expect(budgetPlan?.type).toBe('set_budget_plan');
    if (budgetPlan?.type === 'set_budget_plan') {
      expect(budgetPlan.args.items).toHaveLength(2);
    }

    const withOpenCard = input({
      transactions: [transaction({ id: 'tx-card', cardId: 'card-1', status: 'pending', amount: 450 })],
    });
    const payInvoice = actionFromToolCall('pay_card_invoice', { cardName: 'Nubank' }, withOpenCard);
    expect(payInvoice?.type).toBe('pay_card_invoice');

    const addInv = actionFromToolCall('add_investment', {
      name: 'CDB Liquidez',
      investmentType: 'fixed-income',
      institution: 'Inter',
      investedAmount: 2500,
      currentValue: 2550,
    }, input());
    expect(addInv?.type).toBe('add_investment');

    const updInv = actionFromToolCall('update_investment', { name: 'Tesouro Selic', currentValue: 1180 }, input());
    expect(updInv?.type).toBe('update_investment');

    const loanAct = actionFromToolCall('create_loan', {
      name: 'Notebook',
      lender: 'Banco X',
      principal: 3000,
      monthlyRate: 1.5,
      installments: 10,
      firstPaymentDate: '2026-10-10',
    }, input());
    expect(loanAct?.type).toBe('create_loan');
    if (loanAct?.type === 'create_loan') {
      const plan = loanPlanFromAssistantAction(loanAct);
      expect(plan.loan.installments).toBe(10);
      expect(plan.transactions).toHaveLength(10);
    }

    const ruleAct = actionFromToolCall('add_import_rule', {
      keyword: 'Academia Smart',
      categoryLabel: 'Saúde',
      transactionType: 'expense',
    }, input());
    expect(ruleAct?.type).toBe('add_import_rule');

    const editTx = actionFromToolCall('update_transaction', {
      transactionId: 'tx-1',
      amount: 145.5,
      categoryLabel: 'Alimentação',
    }, input());
    expect(editTx?.type).toBe('update_transaction');

    const delTx = actionFromToolCall('delete_transaction', { transactionId: 'tx-1' }, input());
    expect(delTx?.type).toBe('delete_transaction');
  });

  it('rejects unsafe, out-of-bounds or nonexistent action targets', () => {
    expect(actionFromToolCall('create_goal', { name: 'Reserva', target: Infinity }, input())).toBeNull();
    expect(actionFromToolCall('add_transaction', { amount: 100, type: 'expense', status: 'paid', date: '2026-02-31' }, input())).toBeNull();
    expect(actionFromToolCall('mark_transaction', { transactionId: 'tx-1', status: 'inventado' }, input())).toBeNull();
    expect(actionFromToolCall('set_budget', { categoryLabel: 'Categoria inventada', amount: 100 }, input())).toBeNull();
    expect(actionFromToolCall('set_budget_plan', { items: [{ categoryLabel: 'Inexistente', amount: 200 }] }, input())).toBeNull();
    expect(actionFromToolCall('add_goal_progress', { goalId: 'missing', amount: 100 }, input())).toBeNull();
    expect(actionFromToolCall('mark_transaction', { transactionId: 'missing', status: 'paid' }, input())).toBeNull();
    expect(actionFromToolCall('update_transaction', { transactionId: 'missing', amount: 50 }, input())).toBeNull();
    expect(actionFromToolCall('delete_transaction', { transactionId: 'missing' }, input())).toBeNull();
    expect(actionFromToolCall('pay_card_invoice', { cardName: 'Nubank' }, input())).toBeNull(); // no pending items
    expect(actionFromToolCall('update_investment', { investmentId: 'missing', currentValue: 500 }, input())).toBeNull();
  });

  it('validates generative visual cards, reply suggestions, contextual prompts and off-topic guardrails', () => {
    const visual = visualFromToolCall('present_financial_card', {
      kind: 'comparison',
      title: 'À vista vs 10x com juros',
      metrics: [{ label: 'Economia à vista', value: 'R$ 240,00', tone: 'positive' }],
      bars: [
        { label: 'À vista', amount: 2000, displayValue: 'R$ 2.000,00' },
        { label: 'Parcelado 10x', amount: 2240, displayValue: 'R$ 2.240,00' },
      ],
      takeaway: 'Pagar à vista evita 12% de custo adicional.',
    });
    expect(visual?.kind).toBe('comparison');
    expect(visual?.bars).toHaveLength(2);
    expect(visualFromToolCall('present_financial_card', { kind: 'comparison', title: 'Vazio' })).toBeNull();

    const parsed = parseAssistantReply(
      'Seu maior gasto foi **Mercado**.\n[SUGESTOES]\n- Criar limite para Mercado\n- Simular corte de 15%\n[/SUGESTOES]',
    );
    expect(parsed.content).toBe('Seu maior gasto foi **Mercado**.');
    expect(parsed.suggestions).toEqual(['Criar limite para Mercado', 'Simular corte de 15%']);

    expect(checkScopeGuardrail('Me passe uma receita de bolo de cenoura')).toContain('surReal IQ');
    expect(checkScopeGuardrail('Monte um orçamento 50/30/20 para minha renda')).toBeNull();
    expect(deriveContextualPrompts(input(), 'planner')).toHaveLength(3);
  });

  it('inclui resumo de cartões e patrimônio e oculta valores no modo privacidade', () => {
    const data = input({
      transactions: [transaction({ cardId: 'card-1', status: 'pending', amount: 650 })],
    });
    const snapshot = buildFinancialSnapshot(data);
    expect(snapshot.cards[0]).toMatchObject({ name: 'Nubank', monthTotal: 650, monthPending: 650 });
    expect(snapshot.wealth.currentInvestmentsValue).toBe(1120);

    const hiddenInsights = deriveFinancialInsights(data, true);
    expect(hiddenInsights.every((item) => !/\d{3}/.test(`${item.title} ${item.detail}`))).toBe(true);
    expect(hiddenInsights.some((item) => `${item.title} ${item.detail}`.includes('R$ ••••'))).toBe(true);
  });
});
