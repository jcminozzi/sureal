import { endOfMonth, format, isBefore, isValid, parseISO, startOfDay, startOfMonth } from 'date-fns';
import { CATEGORIES, EXPENSE_CATEGORIES } from '../constants/categories';
import { monthlyHistory } from './analytics';
import { summarizeCardInvoices } from './cards';
import {
  calculateFixedInstallment,
  calculateSummary,
  createLoanPlan,
  createTransactionSeries,
  formatCurrency,
  getCategorySpending,
  isTransactionInMonth,
  toLocalIso,
} from './finance';
import type {
  Budgets,
  Card,
  Goal,
  ImportRule,
  Investment,
  InvestmentType,
  Loan,
  LoanDraft,
  LoanType,
  Transaction,
  TransactionStatus,
  TransactionType,
} from '../types';

export type AssistantMode = 'copilot' | 'planner' | 'xray';

export type AssistantAction =
  | {
      id: string;
      type: 'add_transaction';
      title: string;
      description: string;
      args: {
        amount: number;
        transactionType: TransactionType;
        status: TransactionStatus;
        description: string;
        categoryLabel: string;
        date: string;
        cardId?: string;
        installments?: number;
        interestRateMonthly?: number;
        recurringMonths?: number;
      };
    }
  | {
      id: string;
      type: 'update_transaction';
      title: string;
      description: string;
      args: {
        transactionId: string;
        updates: Partial<Pick<Transaction, 'amount' | 'description' | 'categoryLabel' | 'categoryIcon' | 'date' | 'status' | 'cardId'>>;
      };
    }
  | {
      id: string;
      type: 'delete_transaction';
      title: string;
      description: string;
      args: { transactionId: string; deletePendingSeries?: boolean };
    }
  | {
      id: string;
      type: 'mark_transaction';
      title: string;
      description: string;
      args: { transactionId: string; status: TransactionStatus };
    }
  | {
      id: string;
      type: 'pay_card_invoice';
      title: string;
      description: string;
      args: { cardId: string; cardName: string; transactionIds: string[]; totalAmount: number };
    }
  | {
      id: string;
      type: 'set_budget';
      title: string;
      description: string;
      args: { categoryLabel: string; amount: number };
    }
  | {
      id: string;
      type: 'set_budget_plan';
      title: string;
      description: string;
      args: { items: Array<{ categoryLabel: string; amount: number }> };
    }
  | {
      id: string;
      type: 'create_goal';
      title: string;
      description: string;
      args: { name: string; target: number; initialCurrent?: number };
    }
  | {
      id: string;
      type: 'add_goal_progress';
      title: string;
      description: string;
      args: { goalId: string; amount: number };
    }
  | {
      id: string;
      type: 'update_goal';
      title: string;
      description: string;
      args: { goalId: string; deltaAmount?: number; newTarget?: number };
    }
  | {
      id: string;
      type: 'add_investment';
      title: string;
      description: string;
      args: { name: string; investmentType: InvestmentType; institution: string; investedAmount: number; currentValue: number };
    }
  | {
      id: string;
      type: 'update_investment';
      title: string;
      description: string;
      args: { investmentId: string; currentValue: number };
    }
  | {
      id: string;
      type: 'create_loan';
      title: string;
      description: string;
      args: LoanDraft;
    }
  | {
      id: string;
      type: 'add_import_rule';
      title: string;
      description: string;
      args: { keyword: string; categoryLabel: string; categoryIcon: string; transactionType: TransactionType };
    };

export interface AssistantVisualCard {
  id: string;
  kind: 'comparison' | 'breakdown' | 'roadmap';
  title: string;
  subtitle?: string;
  metrics: Array<{ label: string; value: string; tone: 'positive' | 'attention' | 'neutral' }>;
  bars: Array<{ label: string; amount: number; displayValue: string }>;
  takeaway?: string;
}

export interface FinancialAssistantInput {
  transactions: Transaction[];
  budgets: Budgets;
  goals: Goal[];
  cards?: Card[];
  investments?: Investment[];
  loans?: Loan[];
  importRules?: ImportRule[];
  currentDate: Date;
  userName: string;
}

export interface FinancialInsight {
  tone: 'attention' | 'positive' | 'neutral';
  title: string;
  detail: string;
}

const VALID_INVESTMENT_TYPES: InvestmentType[] = [
  'fixed-income', 'treasury', 'fund', 'stock', 'etf', 'fii', 'crypto', 'savings', 'other',
];
const VALID_LOAN_TYPES: LoanType[] = [
  'personal', 'financing', 'credit-line', 'invoice-installment', 'consortium', 'other',
];

const money = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value || 0);
const safeDate = (value: string) => {
  try { return format(parseISO(value), 'yyyy-MM-dd'); } catch { return value.slice(0, 10); }
};
const id = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const positiveAmount = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1_000_000_000
    ? Math.round(value * 100) / 100
    : 0;
const nonNegativeAmount = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1_000_000_000
    ? Math.round(value * 100) / 100
    : null;
const text = (value: unknown) => String(value ?? '').trim();

export function buildFinancialSnapshot(input: FinancialAssistantInput) {
  const selected = input.transactions.filter((item) => isTransactionInMonth(item, input.currentDate));
  const summary = calculateSummary(selected);
  const categorySpending = getCategorySpending(selected);
  const monthStart = startOfMonth(input.currentDate);
  const monthEnd = endOfMonth(input.currentDate);
  const today = startOfDay(new Date());

  const overdue = input.transactions.filter((item) => {
    if (item.status !== 'pending') return false;
    try { return isBefore(parseISO(item.date), today); } catch { return false; }
  });
  const upcoming = input.transactions.filter((item) => {
    if (item.status !== 'pending') return false;
    try {
      const date = parseISO(item.date);
      return !isBefore(date, today) && isBefore(date, new Date(today.getTime() + 31 * 86400000));
    } catch { return false; }
  });

  const history6m = monthlyHistory(input.transactions, input.currentDate).map((entry) => ({
    month: entry.key,
    income: Math.round(entry.income * 100) / 100,
    expenses: Math.round(entry.expenses * 100) / 100,
    payable: Math.round(entry.payable * 100) / 100,
    netBalance: Math.round(entry.balance * 100) / 100,
  }));

  const recent = [...input.transactions]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 80)
    .map((item) => ({
      id: item.id,
      date: safeDate(item.date),
      description: item.description,
      category: item.categoryLabel,
      amount: Number(item.amount.toFixed(2)),
      type: item.type,
      status: item.status,
      cardId: item.cardId,
      installment: item.installment,
    }));

  const cardsSummary = summarizeCardInvoices(input.cards ?? [], input.transactions, input.currentDate, today).map((invoice) => ({
    id: invoice.card.id,
    name: invoice.card.bankName,
    closingDay: invoice.card.closingDay,
    dueDay: invoice.card.dueDay,
    creditLimit: invoice.card.creditLimit ?? null,
    monthTotal: invoice.total,
    monthPending: invoice.pendingTotal,
    totalCommitted: invoice.committedTotal,
    status: invoice.status,
  }));

  const investments = input.investments ?? [];
  const loans = input.loans ?? [];
  const txById = new Map(input.transactions.map((item) => [item.id, item]));
  const loanItems = loans.map((loan) => {
    const remaining = loan.paymentTransactionIds.reduce((sum, txId) => {
      const tx = txById.get(txId);
      return tx && tx.status === 'pending' ? sum + tx.amount : sum;
    }, 0);
    return {
      id: loan.id,
      name: loan.name,
      lender: loan.lender,
      installmentValue: loan.installmentValue,
      monthlyRate: loan.monthlyRate,
      outstanding: Math.round(remaining * 100) / 100,
    };
  });
  const outstandingDebt = loanItems.reduce((sum, item) => sum + item.outstanding, 0);

  return {
    generatedAt: new Date().toISOString(),
    person: input.userName || 'pessoa usuária',
    selectedPeriod: { start: format(monthStart, 'yyyy-MM-dd'), end: format(monthEnd, 'yyyy-MM-dd') },
    selectedMonth: {
      receivedIncome: summary.income,
      paidExpenses: summary.expenses,
      receivable: summary.receivable,
      payable: summary.payable,
      confirmedBalance: summary.balance,
      projectedBalance: summary.projectedBalance,
      expensesByCategory: categorySpending,
    },
    historyLast6Months: history6m,
    cards: cardsSummary,
    wealth: {
      investmentsCount: investments.length,
      investedTotal: Math.round(investments.reduce((sum, item) => sum + item.investedAmount, 0) * 100) / 100,
      currentInvestmentsValue: Math.round(investments.reduce((sum, item) => sum + item.currentValue, 0) * 100) / 100,
      investments: investments.slice(0, 30).map((inv) => ({
        id: inv.id,
        name: inv.name,
        type: inv.type,
        institution: inv.institution,
        investedAmount: inv.investedAmount,
        currentValue: inv.currentValue,
      })),
      loansCount: loans.length,
      outstandingLoanBalance: Math.round(outstandingDebt * 100) / 100,
      loans: loanItems.slice(0, 20),
    },
    budgets: input.budgets,
    goals: input.goals.map((goal) => ({ id: goal.id, name: goal.name, target: goal.target, current: goal.current })),
    importRules: (input.importRules ?? []).slice(0, 30).map((rule) => ({ keyword: rule.keyword, category: rule.categoryLabel, type: rule.transactionType })),
    overdue: overdue.slice(0, 25).map((item) => ({ id: item.id, date: safeDate(item.date), description: item.description, amount: item.amount, type: item.type })),
    next30Days: upcoming.slice(0, 25).map((item) => ({ id: item.id, date: safeDate(item.date), description: item.description, amount: item.amount, type: item.type })),
    recentTransactions: recent,
    validCategories: CATEGORIES.map((category) => ({ label: category.label, type: category.type })),
  };
}

export function deriveFinancialInsights(input: FinancialAssistantInput, hidden = false): FinancialInsight[] {
  const fmt = (value: number) => formatCurrency(value, hidden);
  const selected = input.transactions.filter((item) => isTransactionInMonth(item, input.currentDate));
  const summary = calculateSummary(selected);
  const spending = getCategorySpending(selected);
  const insights: FinancialInsight[] = [];
  const overdueCount = input.transactions.filter((item) => {
    if (item.status !== 'pending') return false;
    try { return isBefore(parseISO(item.date), startOfDay(new Date())); } catch { return false; }
  }).length;

  if (overdueCount > 0) insights.push({
    tone: 'attention',
    title: `${overdueCount} ${overdueCount === 1 ? 'pendência atrasada' : 'pendências atrasadas'}`,
    detail: 'Vale resolver ou reagendar antes de assumir novos compromissos.',
  });

  const exceeded = Object.entries(input.budgets)
    .map(([category, limit]) => ({ category, limit, spent: spending[category] ?? 0 }))
    .filter((item) => item.limit > 0 && item.spent > item.limit)
    .sort((a, b) => (b.spent - b.limit) - (a.spent - a.limit))[0];
  if (exceeded) insights.push({
    tone: 'attention',
    title: `${exceeded.category} passou do limite`,
    detail: `${fmt(exceeded.spent - exceeded.limit)} acima do planejado neste mês.`,
  });

  const topCategory = Object.entries(spending).sort((a, b) => b[1] - a[1])[0];
  if (topCategory) insights.push({
    tone: 'neutral',
    title: `${topCategory[0]} lidera seus gastos`,
    detail: `${fmt(topCategory[1])} comprometidos no mês selecionado.`,
  });

  if (selected.length > 0 && summary.projectedBalance >= 0) insights.push({
    tone: 'positive',
    title: `Projeção positiva de ${fmt(summary.projectedBalance)}`,
    detail: 'O cálculo considera entradas e saídas pendentes deste mês.',
  });
  if (selected.length > 0 && summary.projectedBalance < 0) insights.push({
    tone: 'attention',
    title: `Projeção negativa de ${fmt(Math.abs(summary.projectedBalance))}`,
    detail: 'A IA pode ajudar a montar um plano para reduzir esse desvio.',
  });

  if (insights.length === 0) insights.push({
    tone: 'neutral',
    title: 'Ainda preciso de movimentações',
    detail: 'Importe um extrato ou registre alguns lançamentos para receber análises úteis.',
  });
  return insights.slice(0, 3);
}

/**
 * Generates dynamic, situation-aware starter prompts strictly mapped to real surReal capabilities.
 */
export function deriveContextualPrompts(input: FinancialAssistantInput, mode: AssistantMode = 'copilot'): string[] {
  const selected = input.transactions.filter((item) => isTransactionInMonth(item, input.currentDate));
  const hasBudgets = Object.keys(input.budgets).length > 0;
  const openInvoices = summarizeCardInvoices(input.cards ?? [], input.transactions, input.currentDate).filter((inv) => inv.pendingTotal > 0);
  const hasGoals = input.goals.length > 0;

  if (mode === 'planner') {
    const prompts: string[] = [];
    if (!hasBudgets) prompts.push('Monte um plano completo de orçamento mensal por categoria');
    else prompts.push('Revise meus limites atuais e sugira ajustes realistas');
    if (!hasGoals) prompts.push('Crie metas para reserva de emergência e objetivos do ano');
    else prompts.push('Simule quanto guardar por mês para bater minhas metas mais rápido');
    prompts.push('Simule comprar algo de R$ 2.400 à vista vs parcelado com juros');
    return prompts.slice(0, 3);
  }

  if (mode === 'xray') {
    return [
      'Faça um raio-X completo comparando meus últimos 6 meses',
      openInvoices.length > 0 ? 'Analise o peso das minhas faturas e parcelas futuras' : 'Quais categorias mais pressionam meu orçamento este mês?',
      'Avalie o equilíbrio entre meu caixa mensal, investimentos e dívidas',
    ];
  }

  const prompts: string[] = [];
  if (selected.length === 0) {
    return [
      'Monte um orçamento inicial sugerido para começar a organizar meu mês',
      'Crie uma meta de reserva de emergência para eu começar',
      'O que você consegue fazer por mim aqui no surReal?',
    ];
  }
  prompts.push('Faça um diagnóstico visual do meu mês e onde posso economizar');
  if (!hasBudgets) prompts.push('Crie limites mensais inteligentes com base nos meus gastos');
  else if (openInvoices.length > 0) prompts.push(`Analise a fatura do cartão ${openInvoices[0].card.bankName} neste mês`);
  else prompts.push('O que vence nos próximos 30 dias e exige atenção?');
  prompts.push('Simule um cenário "e se eu reduzir 20% dos meus 2 maiores gastos?"');
  return prompts.slice(0, 3);
}

const OFF_TOPIC_PATTERNS = [
  /\b(receita culinaria|receita de bolo|como cozinhar|poema sobre|escreva um conto|piada engraçada|horoscopo|signo de)\b/i,
  /\b(escreva um codigo em python|script em javascript|resolva esta equacao de fisica|traduzir este texto literario)\b/i,
  /\b(quem ganhou o jogo|escalacao do time|eleicoes presidenciais|partido politico)\b/i,
];

/**
 * Local fast-path guardrail for blatantly off-topic prompts outside personal finance & surReal features.
 */
export function checkScopeGuardrail(question: string): string | null {
  const normalized = question.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (OFF_TOPIC_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return 'Sou o **surReal IQ**, focado exclusivamente na sua organização financeira dentro do surReal. Não atuo com assuntos gerais fora de finanças, mas posso simular cenários de compra, montar seu orçamento completo por categoria, organizar faturas, metas, investimentos ou analisar seus gastos!';
  }
  return null;
}

export function parseAssistantReply(rawText: string): { content: string; suggestions: string[] } {
  const blockRegex = /\[SUGESTOES\]([\s\S]*?)\[\/SUGESTOES\]/i;
  const match = rawText.match(blockRegex);
  const cleanedContent = rawText.replace(blockRegex, '').trim();
  if (!match) {
    return { content: cleanedContent, suggestions: [] };
  }
  const suggestions = match[1]
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((line) => line.length >= 6 && line.length <= 85)
    .slice(0, 3);
  return { content: cleanedContent, suggestions };
}

export function buildAssistantSystemPrompt(snapshot: ReturnType<typeof buildFinancialSnapshot>, mode: AssistantMode): string {
  const modeDirective = mode === 'planner'
    ? 'MODO ATUAL — PLANEJADOR CRIATIVO: Seja proativo, estruturado e propositivo. Monte planos completos (ex.: distribuição 50/30/20 adaptada à realidade dos dados, cronogramas de metas, simulações "e se" com números concretos) e, quando o usuário pedir para estruturar/criar, prepare o pacote de ações correspondente.'
    : mode === 'xray'
      ? 'MODO ATUAL — RAIO-X ANALÍTICO: Aprofunde nos dados de 6 meses, tendências de alta/queda, peso de faturas, concentração por categoria, relação patrimônio vs dívidas e riscos de fluxo de caixa. Use tabelas curtas ou o cartão visual `present_financial_card` quando enriquecer a leitura.'
      : 'MODO ATUAL — COPILOTO EQUILIBRADO: Seja conversacional, claro, generativo e prático. Combine explicações ricas em Markdown (listas, destaques em negrito, tabelas curtas quando útil) com cartões visuais (`present_financial_card`) para comparações/simulações e ferramentas de ação quando o usuário pedir mudanças.';

  return [
    'Você é o surReal IQ, o copiloto financeiro generativo oficial do aplicativo brasileiro surReal.',
    'Responda sempre em português do Brasil, com tom humano, inteligente, encorajador e sem julgamento moral.',
    modeDirective,
    '',
    '=== ESCOPO RÍGIDO E TRAVAS DE SEGURANÇA (OBRIGATÓRIO) ===',
    '1. DOMÍNIO EXCLUSIVO: Você só atua em finanças pessoais, planejamento do dinheiro do usuário e operação das funcionalidades reais do surReal. Se pedirem algo fora desse universo (programação, culinária, política, redação geral, etc.) ou algo que o surReal não faz, recuse com simpatia em 1-2 frases e mostre o que pode fazer no app.',
    '2. CAPACIDADES REAIS DO SURREAL (você pode analisar e preparar ações para):',
    '   - Lançamentos: entradas e despesas à vista, em cartão cadastrado, parceladas em até 48x (com ou sem juros mensais) ou fixas/recorrentes por até 24 meses (`add_transaction`), além de editar (`update_transaction`), alterar status (`mark_transaction`) ou excluir (`delete_transaction`).',
    '   - Faturas de cartão: analisar gastos/limites por cartão e preparar pagamento da fatura mensal aberta (`pay_card_invoice`).',
    '   - Orçamento mensal: criar limite individual (`set_budget`) ou gerar um plano completo de múltiplas categorias de uma só vez (`set_budget_plan`). Use apenas categorias oficiais do surReal.',
    '   - Metas: criar metas (`create_goal`), somar/retirar valores ou ajustar o alvo (`add_goal_progress` / `update_goal`).',
    '   - Patrimônio e dívidas: registrar ou atualizar investimentos manuais (`add_investment`, `update_investment`) e simular/criar cronogramas de empréstimos (`create_loan`).',
    '   - Regras de importação: criar regras automáticas por palavra-chave (`add_import_rule`).',
    '   - Visualização generativa: usar `present_financial_card` para exibir simulações (ex.: à vista vs parcelado, corte de gastos, raio-X, plano 50/30/20) em formato visual dentro do chat.',
    '3. O QUE O SURREAL NÃO FAZ (NUNCA PROMETA NEM INVENTE):',
    '   - Não faz Pix, TED, boletos bancários reais nem sincronização automática via Open Finance.',
    '   - Não consulta cotações da bolsa/cripto em tempo real, não recomenda tickers específicos de compra/venda e não promete rentabilidade.',
    '   - Não inventa saldos, transações ou IDs inexistentes nos dados fornecidos. Diferencie claramente FATOS dos dados locais vs SIMULAÇÕES/SUGESTÕES.',
    '   - NUNCA afirme que uma alteração já foi salva: toda ferramenta de alteração gera um cartão que aguarda a confirmação do usuário. Explique sempre o raciocínio e os números do plano que você preparou!',
    '',
    '=== ESTILO GENERATIVO ===',
    '- Formate respostas com Markdown limpo (parágrafos curtos, **valores em negrito**, listas objetivas ou tabela Markdown quando comparar opções).',
    '- Quando preparar ações com ferramentas, escreva também uma breve explicação personalizada do porquê daqueles valores.',
    '- Ao final da resposta, sugira de 2 a 3 próximos passos curtos e acionáveis no surReal dentro das tags:',
    '[SUGESTOES]',
    '- Primeira sugestão curta',
    '- Segunda sugestão curta',
    '[/SUGESTOES]',
    '',
    `Data atual: ${new Date().toISOString()}`,
    `Recorte financeiro local autorizado pelo usuário: ${JSON.stringify(snapshot)}`,
  ].join('\n');
}

export function buildActionPlanFallbackText(actions: AssistantAction[]): string {
  if (actions.length === 1) {
    return `Preparei **1 ação** com base no seu pedido (**${actions[0].title}**). Confira os detalhes no cartão abaixo e clique em **Confirmar** se estiver tudo certo.`;
  }
  const summaryLines = actions.slice(0, 6).map((act) => `- **${act.title}:** ${act.description}`);
  return [
    `Estruturei um plano com **${actions.length} ações coordenadas** para o seu surReal:`,
    '',
    ...summaryLines,
    '',
    'Revise cada item abaixo — você pode confirmar individualmente ou aplicar o plano completo de uma vez.',
  ].join('\n');
}

const findCard = (rawCardIdOrName: unknown, cards: Card[] = []): Card | undefined => {
  const needle = text(rawCardIdOrName);
  if (!needle) return undefined;
  return (
    cards.find((card) => card.id === needle) ??
    cards.find((card) => card.bankName.toLocaleLowerCase('pt-BR') === needle.toLocaleLowerCase('pt-BR'))
  );
};

export function visualFromToolCall(name: string, rawArgs: unknown): AssistantVisualCard | null {
  if (name !== 'present_financial_card') return null;
  const args = asObject(rawArgs);
  const title = text(args.title).slice(0, 90);
  if (!title) return null;
  const rawKind = text(args.kind);
  const kind: AssistantVisualCard['kind'] =
    rawKind === 'comparison' || rawKind === 'roadmap' ? rawKind : 'breakdown';
  const subtitle = text(args.subtitle).slice(0, 140) || undefined;
  const takeaway = text(args.takeaway).slice(0, 220) || undefined;

  const rawMetrics = Array.isArray(args.metrics) ? args.metrics : [];
  const metrics = rawMetrics
    .slice(0, 4)
    .flatMap((entry): AssistantVisualCard['metrics'] => {
      const item = asObject(entry);
      const label = text(item.label).slice(0, 40);
      const value = text(item.value).slice(0, 40);
      if (!label || !value) return [];
      const tone: 'positive' | 'attention' | 'neutral' =
        item.tone === 'positive' || item.tone === 'attention' ? item.tone : 'neutral';
      return [{ label, value, tone }];
    });

  const rawBars = Array.isArray(args.bars) ? args.bars : [];
  const bars = rawBars
    .slice(0, 6)
    .flatMap((entry): AssistantVisualCard['bars'] => {
      const item = asObject(entry);
      const label = text(item.label).slice(0, 48);
      const num = typeof item.amount === 'number' && Number.isFinite(item.amount) && item.amount >= 0 ? item.amount : null;
      if (!label || num === null) return [];
      const displayValue = text(item.displayValue).slice(0, 36) || money(num);
      return [{ label, amount: num, displayValue }];
    });

  if (metrics.length === 0 && bars.length === 0) return null;
  return { id: id(), kind, title, subtitle, metrics, bars, takeaway };
}

export function actionFromToolCall(name: string, rawArgs: unknown, input: FinancialAssistantInput): AssistantAction | null {
  const args = asObject(rawArgs);

  if (name === 'add_transaction') {
    if (!['income', 'expense'].includes(text(args.type)) || !['paid', 'pending'].includes(text(args.status))) return null;
    const transactionType: TransactionType = args.type === 'income' ? 'income' : 'expense';
    const valid = CATEGORIES.filter((category) => category.type === transactionType);
    const requested = text(args.categoryLabel);
    const category = valid.find((item) => item.label.toLocaleLowerCase('pt-BR') === requested.toLocaleLowerCase('pt-BR')) ?? valid[valid.length - 1];
    const value = positiveAmount(args.amount);
    if (!category || value <= 0) return null;
    const date = text(args.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isValid(parseISO(date))) return null;
    const description = text(args.description).slice(0, 80) || category.label;
    const matchedCard = transactionType === 'expense' ? findCard(args.cardId ?? args.cardName, input.cards) : undefined;
    const installments = transactionType === 'expense' && typeof args.installments === 'number' && Number.isFinite(args.installments)
      ? Math.max(1, Math.min(48, Math.floor(args.installments)))
      : 1;
    const interestRateMonthly = installments > 1 && typeof args.interestRateMonthly === 'number' && Number.isFinite(args.interestRateMonthly) && args.interestRateMonthly > 0 && args.interestRateMonthly <= 40
      ? Math.round(args.interestRateMonthly * 100) / 100
      : 0;
    const recurringMonths = installments === 1 && typeof args.recurringMonths === 'number' && Number.isFinite(args.recurringMonths)
      ? Math.max(1, Math.min(24, Math.floor(args.recurringMonths)))
      : 1;
    const status: TransactionStatus = installments > 1 || matchedCard ? 'pending' : (args.status === 'pending' ? 'pending' : 'paid');

    const financing = installments > 1 ? calculateFixedInstallment(value, interestRateMonthly, installments) : null;
    const extraParts: string[] = [];
    if (matchedCard) extraParts.push(matchedCard.bankName);
    if (installments > 1 && financing) extraParts.push(`${installments}× de ${money(financing.installmentValue)}${interestRateMonthly > 0 ? ` (${interestRateMonthly}% a.m.)` : ''}`);
    else if (recurringMonths > 1) extraParts.push(`Repetir por ${recurringMonths} meses`);

    return {
      id: id(),
      type: 'add_transaction',
      title: installments > 1 ? 'Registrar parcelamento' : recurringMonths > 1 ? 'Registrar recorrência' : transactionType === 'income' ? 'Adicionar entrada' : 'Adicionar despesa',
      description: `${description} · ${money(value)} · ${category.label} · ${format(parseISO(date), 'dd/MM/yyyy')}${extraParts.length ? ` · ${extraParts.join(' · ')}` : ''} · ${status === 'paid' ? 'Confirmado' : 'Pendente'}`,
      args: {
        amount: value,
        transactionType,
        status,
        description,
        categoryLabel: category.label,
        date,
        cardId: matchedCard?.id,
        installments: installments > 1 ? installments : undefined,
        interestRateMonthly: interestRateMonthly > 0 ? interestRateMonthly : undefined,
        recurringMonths: recurringMonths > 1 ? recurringMonths : undefined,
      },
    };
  }

  if (name === 'update_transaction') {
    const transaction = input.transactions.find((item) => item.id === text(args.transactionId));
    if (!transaction) return null;
    const updates: Extract<AssistantAction, { type: 'update_transaction' }>['args']['updates'] = {};
    const changedLabels: string[] = [];

    if (args.amount !== undefined) {
      const nextAmount = positiveAmount(args.amount);
      if (nextAmount <= 0) return null;
      updates.amount = nextAmount;
      changedLabels.push(money(nextAmount));
    }
    if (args.description !== undefined) {
      const nextDesc = text(args.description).slice(0, 80);
      if (!nextDesc) return null;
      updates.description = nextDesc;
      changedLabels.push(`“${nextDesc}”`);
    }
    if (args.categoryLabel !== undefined) {
      const valid = CATEGORIES.filter((cat) => cat.type === transaction.type);
      const nextCat = valid.find((cat) => cat.label.toLocaleLowerCase('pt-BR') === text(args.categoryLabel).toLocaleLowerCase('pt-BR'));
      if (!nextCat) return null;
      updates.categoryLabel = nextCat.label;
      updates.categoryIcon = nextCat.icon;
      changedLabels.push(nextCat.label);
    }
    if (args.date !== undefined) {
      const nextDate = text(args.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate) || !isValid(parseISO(nextDate))) return null;
      updates.date = toLocalIso(nextDate);
      changedLabels.push(format(parseISO(nextDate), 'dd/MM/yyyy'));
    }
    if (args.status !== undefined) {
      if (!['paid', 'pending'].includes(text(args.status))) return null;
      updates.status = args.status === 'pending' ? 'pending' : 'paid';
      changedLabels.push(updates.status === 'paid' ? 'Confirmado' : 'Pendente');
    }
    if (changedLabels.length === 0) return null;
    return {
      id: id(),
      type: 'update_transaction',
      title: 'Editar lançamento',
      description: `${transaction.description} → ${changedLabels.join(' · ')}`,
      args: { transactionId: transaction.id, updates },
    };
  }

  if (name === 'delete_transaction') {
    const transaction = input.transactions.find((item) => item.id === text(args.transactionId));
    if (!transaction) return null;
    const deletePendingSeries = Boolean(args.deletePendingSeries);
    return {
      id: id(),
      type: 'delete_transaction',
      title: deletePendingSeries ? 'Excluir série pendente' : 'Excluir lançamento',
      description: `${transaction.description} · ${money(transaction.amount)} (${safeDate(transaction.date)})`,
      args: { transactionId: transaction.id, deletePendingSeries },
    };
  }

  if (name === 'mark_transaction') {
    if (!['paid', 'pending'].includes(text(args.status))) return null;
    const transaction = input.transactions.find((item) => item.id === text(args.transactionId));
    if (!transaction) return null;
    const status: TransactionStatus = args.status === 'pending' ? 'pending' : 'paid';
    return {
      id: id(),
      type: 'mark_transaction',
      title: status === 'paid' ? 'Confirmar pagamento' : 'Marcar como pendente',
      description: `${transaction.description} · ${money(transaction.amount)}`,
      args: { transactionId: transaction.id, status },
    };
  }

  if (name === 'pay_card_invoice') {
    const card = findCard(args.cardId ?? args.cardName, input.cards);
    if (!card) return null;
    const [invoice] = summarizeCardInvoices([card], input.transactions, input.currentDate);
    if (!invoice || invoice.pendingExpenseIds.length === 0) return null;
    return {
      id: id(),
      type: 'pay_card_invoice',
      title: `Pagar fatura ${card.bankName}`,
      description: `${invoice.pendingExpenseIds.length} ${invoice.pendingExpenseIds.length === 1 ? 'item pendente' : 'itens pendentes'} no mês · ${money(invoice.pendingTotal)}`,
      args: {
        cardId: card.id,
        cardName: card.bankName,
        transactionIds: invoice.pendingExpenseIds,
        totalAmount: invoice.pendingTotal,
      },
    };
  }

  if (name === 'set_budget') {
    const category = EXPENSE_CATEGORIES.find(
      (item) => item.label.toLocaleLowerCase('pt-BR') === text(args.categoryLabel).toLocaleLowerCase('pt-BR'),
    );
    const value = nonNegativeAmount(args.amount);
    if (!category || value === null || value <= 0) return null;
    return {
      id: id(),
      type: 'set_budget',
      title: 'Definir limite mensal',
      description: `${category.label} · ${money(value)}`,
      args: { categoryLabel: category.label, amount: value },
    };
  }

  if (name === 'set_budget_plan') {
    const rawItems = Array.isArray(args.items) ? args.items : [];
    const seen = new Set<string>();
    const validItems: Array<{ categoryLabel: string; amount: number }> = [];
    for (const rawItem of rawItems.slice(0, 12)) {
      const obj = asObject(rawItem);
      const category = EXPENSE_CATEGORIES.find(
        (item) => item.label.toLocaleLowerCase('pt-BR') === text(obj.categoryLabel).toLocaleLowerCase('pt-BR'),
      );
      const val = positiveAmount(obj.amount);
      if (category && val > 0 && !seen.has(category.label)) {
        seen.add(category.label);
        validItems.push({ categoryLabel: category.label, amount: val });
      }
    }
    if (validItems.length === 0) return null;
    if (validItems.length === 1) {
      return {
        id: id(),
        type: 'set_budget',
        title: 'Definir limite mensal',
        description: `${validItems[0].categoryLabel} · ${money(validItems[0].amount)}`,
        args: validItems[0],
      };
    }
    const totalPlanned = validItems.reduce((sum, item) => sum + item.amount, 0);
    return {
      id: id(),
      type: 'set_budget_plan',
      title: `Plano de orçamento (${validItems.length} categorias)`,
      description: `Total planejado de ${money(totalPlanned)}/mês: ${validItems.map((it) => `${it.categoryLabel} (${money(it.amount)})`).join(', ')}`,
      args: { items: validItems },
    };
  }

  if (name === 'create_goal') {
    const nameValue = text(args.name).slice(0, 80);
    const target = positiveAmount(args.target);
    const initialCurrent = args.initialCurrent !== undefined ? (nonNegativeAmount(args.initialCurrent) ?? 0) : 0;
    if (!nameValue || target <= 0) return null;
    return {
      id: id(),
      type: 'create_goal',
      title: 'Criar meta',
      description: `${nameValue} · alvo ${money(target)}${initialCurrent > 0 ? ` (início ${money(initialCurrent)})` : ''}`,
      args: { name: nameValue, target, initialCurrent: initialCurrent > 0 ? initialCurrent : undefined },
    };
  }

  if (name === 'add_goal_progress') {
    const goal = input.goals.find((item) => item.id === text(args.goalId))
      ?? input.goals.find((item) => item.name.toLocaleLowerCase('pt-BR') === text(args.goalName).toLocaleLowerCase('pt-BR'));
    const value = positiveAmount(args.amount);
    if (!goal || value <= 0) return null;
    return {
      id: id(),
      type: 'add_goal_progress',
      title: 'Atualizar meta',
      description: `${goal.name} · +${money(value)}`,
      args: { goalId: goal.id, amount: value },
    };
  }

  if (name === 'update_goal') {
    const goal = input.goals.find((item) => item.id === text(args.goalId))
      ?? input.goals.find((item) => item.name.toLocaleLowerCase('pt-BR') === text(args.goalName).toLocaleLowerCase('pt-BR'));
    if (!goal) return null;
    const rawDelta = typeof args.deltaAmount === 'number' && Number.isFinite(args.deltaAmount) && Math.abs(args.deltaAmount) <= 1_000_000_000
      ? Math.round(args.deltaAmount * 100) / 100
      : 0;
    const newTarget = args.newTarget !== undefined ? positiveAmount(args.newTarget) : 0;
    if (rawDelta === 0 && newTarget <= 0) return null;
    const parts: string[] = [goal.name];
    if (rawDelta !== 0) parts.push(`${rawDelta > 0 ? '+' : '−'}${money(Math.abs(rawDelta))}`);
    if (newTarget > 0) parts.push(`novo alvo ${money(newTarget)}`);
    return {
      id: id(),
      type: 'update_goal',
      title: rawDelta < 0 ? 'Retirar valor da meta' : 'Ajustar meta',
      description: parts.join(' · '),
      args: { goalId: goal.id, deltaAmount: rawDelta !== 0 ? rawDelta : undefined, newTarget: newTarget > 0 ? newTarget : undefined },
    };
  }

  if (name === 'add_investment') {
    const assetName = text(args.name).slice(0, 80);
    const institution = text(args.institution).slice(0, 60) || 'Carteira manual';
    const rawType = text(args.investmentType) as InvestmentType;
    const investmentType: InvestmentType = VALID_INVESTMENT_TYPES.includes(rawType) ? rawType : 'fixed-income';
    const investedAmount = positiveAmount(args.investedAmount);
    const currentValue = args.currentValue !== undefined ? (nonNegativeAmount(args.currentValue) ?? investedAmount) : investedAmount;
    if (!assetName || investedAmount <= 0) return null;
    return {
      id: id(),
      type: 'add_investment',
      title: 'Cadastrar investimento',
      description: `${assetName} (${institution}) · aplicado ${money(investedAmount)} · atual ${money(currentValue)}`,
      args: { name: assetName, investmentType, institution, investedAmount, currentValue },
    };
  }

  if (name === 'update_investment') {
    const investments = input.investments ?? [];
    const asset = investments.find((item) => item.id === text(args.investmentId))
      ?? investments.find((item) => item.name.toLocaleLowerCase('pt-BR') === text(args.name).toLocaleLowerCase('pt-BR'));
    const currentValue = nonNegativeAmount(args.currentValue);
    if (!asset || currentValue === null) return null;
    return {
      id: id(),
      type: 'update_investment',
      title: 'Atualizar valor de investimento',
      description: `${asset.name} · de ${money(asset.currentValue)} para ${money(currentValue)}`,
      args: { investmentId: asset.id, currentValue },
    };
  }

  if (name === 'create_loan') {
    const loanName = text(args.name).slice(0, 80);
    const lender = text(args.lender).slice(0, 60);
    const rawType = text(args.loanType) as LoanType;
    const loanType: LoanType = VALID_LOAN_TYPES.includes(rawType) ? rawType : 'personal';
    const principal = positiveAmount(args.principal);
    const installments = typeof args.installments === 'number' && Number.isFinite(args.installments)
      ? Math.max(1, Math.min(360, Math.floor(args.installments)))
      : 0;
    const monthlyRate = typeof args.monthlyRate === 'number' && Number.isFinite(args.monthlyRate) && args.monthlyRate >= 0 && args.monthlyRate <= 40
      ? Math.round(args.monthlyRate * 100) / 100
      : 0;
    const firstPaymentDate = text(args.firstPaymentDate);
    if (!loanName || !lender || principal <= 0 || installments < 1) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(firstPaymentDate) || !isValid(parseISO(firstPaymentDate))) return null;
    const includeProceeds = Boolean(args.includeProceeds);
    const receivedDate = /^\d{4}-\d{2}-\d{2}$/.test(text(args.receivedDate)) && isValid(parseISO(text(args.receivedDate)))
      ? text(args.receivedDate)
      : format(new Date(), 'yyyy-MM-dd');
    const calc = calculateFixedInstallment(principal, monthlyRate, installments);
    return {
      id: id(),
      type: 'create_loan',
      title: 'Criar cronograma de dívida/financiamento',
      description: `${loanName} (${lender}) · ${installments}× de ${money(calc.installmentValue)} · total ${money(calc.totalPayable)}`,
      args: {
        name: loanName,
        lender,
        type: loanType,
        principal,
        monthlyRate,
        installments,
        firstPaymentDate,
        receivedDate,
        includeProceeds,
      },
    };
  }

  if (name === 'add_import_rule') {
    const keyword = text(args.keyword).slice(0, 50);
    const transactionType: TransactionType = args.transactionType === 'income' ? 'income' : 'expense';
    const valid = CATEGORIES.filter((cat) => cat.type === transactionType);
    const category = valid.find((cat) => cat.label.toLocaleLowerCase('pt-BR') === text(args.categoryLabel).toLocaleLowerCase('pt-BR'));
    if (!keyword || !category) return null;
    return {
      id: id(),
      type: 'add_import_rule',
      title: 'Criar regra automática de importação',
      description: `Quando contiver “${keyword}” → ${category.label} (${transactionType === 'income' ? 'Entrada' : 'Saída'})`,
      args: { keyword, categoryLabel: category.label, categoryIcon: category.icon, transactionType },
    };
  }

  return null;
}

export function transactionsFromAssistantAction(action: Extract<AssistantAction, { type: 'add_transaction' }>): Transaction[] {
  const category = CATEGORIES.find((item) => item.label === action.args.categoryLabel) ?? CATEGORIES[CATEGORIES.length - 1];
  return createTransactionSeries({
    amount: action.args.amount,
    type: action.args.transactionType,
    status: action.args.status,
    description: action.args.description,
    categoryLabel: category.label,
    categoryIcon: category.icon,
    date: action.args.date,
    cardId: action.args.cardId,
    installments: action.args.installments,
    interestRateMonthly: action.args.interestRateMonthly,
    recurringMonths: action.args.recurringMonths,
  });
}

export function transactionFromAssistantAction(action: Extract<AssistantAction, { type: 'add_transaction' }>): Transaction {
  return transactionsFromAssistantAction(action)[0];
}

export function loanPlanFromAssistantAction(action: Extract<AssistantAction, { type: 'create_loan' }>) {
  return createLoanPlan(action.args);
}
