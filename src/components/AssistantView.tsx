import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, Bot, Check, CheckCheck, ChevronRight, CircleAlert, Compass, Layers, LockKeyhole, RefreshCcw, ScanSearch, ShieldCheck, Sparkles, UserRound, X } from 'lucide-react';
import { CATEGORIES, EXPENSE_CATEGORIES } from '../constants/categories';
import { getRelatedSeriesTransactions } from '../lib/finance';
import {
  actionFromToolCall,
  buildActionPlanFallbackText,
  buildAssistantSystemPrompt,
  buildFinancialSnapshot,
  checkScopeGuardrail,
  deriveContextualPrompts,
  deriveFinancialInsights,
  loanPlanFromAssistantAction,
  parseAssistantReply,
  transactionsFromAssistantAction,
  visualFromToolCall,
  type AssistantAction,
  type AssistantMode,
  type AssistantVisualCard,
  type FinancialAssistantInput,
} from '../lib/financialAssistant';
import { useStore } from '../store/useStore';
import { AssistantMarkdown, VisualInsightCard } from './AssistantRichContent';

type ChatMessage = {
  id: string;
  role: 'assistant' | 'user';
  content: string;
  visualCards?: AssistantVisualCard[];
};

const CONSENT_KEY = 'surreal-iq-consent';
const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;

let puterLoadPromise: Promise<void> | null = null;

function ensurePuter(): Promise<void> {
  if (window.puter?.ai?.chat) return Promise.resolve();
  if (puterLoadPromise) return puterLoadPromise;

  puterLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = window.setTimeout(() => {
      script.remove();
      puterLoadPromise = null;
      reject(new Error('puter-timeout'));
    }, 15_000);

    script.src = 'https://js.puter.com/v2/';
    script.async = true;
    script.dataset.surrealIq = 'puter';
    script.onload = () => {
      window.clearTimeout(timeout);
      if (window.puter?.ai?.chat) resolve();
      else {
        puterLoadPromise = null;
        reject(new Error('puter-unavailable'));
      }
    };
    script.onerror = () => {
      window.clearTimeout(timeout);
      script.remove();
      puterLoadPromise = null;
      reject(new Error('puter-network'));
    };
    document.head.appendChild(script);
  });

  return puterLoadPromise;
}

const tools = [
  {
    type: 'function',
    function: {
      name: 'present_financial_card',
      description: 'Render an inline visual simulation, comparison, or financial breakdown card inside the chat (read-only, safe to combine with analysis or actions). Use for "what-if" scenarios, cash vs installments comparisons, 50/30/20 plans, or monthly X-rays.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', enum: ['comparison', 'breakdown', 'roadmap'] },
          title: { type: 'string' },
          subtitle: { type: 'string' },
          metrics: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                label: { type: 'string' },
                value: { type: 'string' },
                tone: { type: 'string', enum: ['positive', 'attention', 'neutral'] },
              },
              required: ['label', 'value'],
            },
          },
          bars: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                label: { type: 'string' },
                amount: { type: 'number' },
                displayValue: { type: 'string' },
              },
              required: ['label', 'amount'],
            },
          },
          takeaway: { type: 'string' },
        },
        required: ['kind', 'title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_transaction',
      description: 'Prepare a new income or expense transaction (cash, credit card, installments up to 48x with or without monthly interest, or recurring monthly up to 24 months).',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          amount: { type: 'number', description: 'Total principal amount in BRL' },
          type: { type: 'string', enum: ['income', 'expense'] },
          status: { type: 'string', enum: ['paid', 'pending'] },
          description: { type: 'string' },
          categoryLabel: { type: 'string', enum: CATEGORIES.map((item) => item.label) },
          date: { type: 'string', description: 'Date formatted as YYYY-MM-DD' },
          cardName: { type: 'string', description: 'Optional registered card name or id for card expenses' },
          installments: { type: 'number', description: 'Optional installment count (1 to 48) for expenses' },
          interestRateMonthly: { type: 'number', description: 'Optional monthly interest rate % for installments' },
          recurringMonths: { type: 'number', description: 'Optional number of months to repeat (1 to 24) for fixed bills/income' },
        },
        required: ['amount', 'type', 'status', 'description', 'categoryLabel', 'date'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_transaction',
      description: 'Prepare editing fields (amount, description, categoryLabel, date, status) of an existing transaction using its exact id.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          transactionId: { type: 'string' },
          amount: { type: 'number' },
          description: { type: 'string' },
          categoryLabel: { type: 'string', enum: CATEGORIES.map((item) => item.label) },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          status: { type: 'string', enum: ['paid', 'pending'] },
        },
        required: ['transactionId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_transaction',
      description: 'Prepare deleting an existing transaction (or its pending installment/recurring series) using its exact id.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          transactionId: { type: 'string' },
          deletePendingSeries: { type: 'boolean' },
        },
        required: ['transactionId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'mark_transaction',
      description: 'Prepare changing an existing transaction between paid and pending using its exact id.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          transactionId: { type: 'string' },
          status: { type: 'string', enum: ['paid', 'pending'] },
        },
        required: ['transactionId', 'status'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pay_card_invoice',
      description: 'Prepare marking all pending items of a registered card invoice in the selected month as paid.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          cardName: { type: 'string', description: 'Registered card name or id' },
        },
        required: ['cardName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_budget',
      description: 'Prepare a monthly spending limit for a single expense category.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          categoryLabel: { type: 'string', enum: EXPENSE_CATEGORIES.map((item) => item.label) },
          amount: { type: 'number' },
        },
        required: ['categoryLabel', 'amount'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_budget_plan',
      description: 'Prepare a complete monthly budget plan across multiple expense categories at once.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                categoryLabel: { type: 'string', enum: EXPENSE_CATEGORIES.map((item) => item.label) },
                amount: { type: 'number' },
              },
              required: ['categoryLabel', 'amount'],
            },
          },
        },
        required: ['items'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_goal',
      description: 'Prepare creating a new savings goal.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          target: { type: 'number' },
          initialCurrent: { type: 'number' },
        },
        required: ['name', 'target'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_goal_progress',
      description: 'Prepare adding a positive deposit amount to an existing goal by exact goalId.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: { goalId: { type: 'string' }, amount: { type: 'number' } },
        required: ['goalId', 'amount'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_goal',
      description: 'Prepare depositing (+), withdrawing (-), or updating newTarget of an existing goal by goalId or goalName.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          goalId: { type: 'string' },
          goalName: { type: 'string' },
          deltaAmount: { type: 'number', description: 'Positive to add, negative to withdraw' },
          newTarget: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_investment',
      description: 'Prepare adding a manual investment asset to Patrimônio.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          investmentType: { type: 'string', enum: ['fixed-income', 'treasury', 'fund', 'stock', 'etf', 'fii', 'crypto', 'savings', 'other'] },
          institution: { type: 'string' },
          investedAmount: { type: 'number' },
          currentValue: { type: 'number' },
        },
        required: ['name', 'investedAmount'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_investment',
      description: 'Prepare updating the current market/balance value of an existing investment by investmentId or name.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          investmentId: { type: 'string' },
          name: { type: 'string' },
          currentValue: { type: 'number' },
        },
        required: ['currentValue'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_loan',
      description: 'Prepare creating a loan or financing installment schedule in Patrimônio.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          lender: { type: 'string' },
          loanType: { type: 'string', enum: ['personal', 'financing', 'credit-line', 'invoice-installment', 'consortium', 'other'] },
          principal: { type: 'number' },
          monthlyRate: { type: 'number', description: 'Monthly interest rate %' },
          installments: { type: 'number' },
          firstPaymentDate: { type: 'string', description: 'YYYY-MM-DD' },
          includeProceeds: { type: 'boolean' },
        },
        required: ['name', 'lender', 'principal', 'installments', 'firstPaymentDate'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_import_rule',
      description: 'Prepare creating an automatic statement categorization rule whenever a description contains keyword.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          keyword: { type: 'string' },
          categoryLabel: { type: 'string', enum: CATEGORIES.map((item) => item.label) },
          transactionType: { type: 'string', enum: ['income', 'expense'] },
        },
        required: ['keyword', 'categoryLabel', 'transactionType'],
      },
    },
  },
];

function extractText(response: PuterChatResponse): string {
  if (typeof response.text === 'string') return response.text.trim();
  const content = response.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) return content.map((part) => part.text ?? '').join('\n').trim();
  const fallback = String(response);
  return fallback === '[object Object]' ? '' : fallback.trim();
}

function ActionCard({ action, onApprove, onDismiss }: { action: AssistantAction; onApprove: () => void; onDismiss: () => void }) {
  return (
    <article className="iq-action-card">
      <span className="iq-action-card__icon"><Sparkles size={17} /></span>
      <div>
        <small>Ação validada · aguarda confirmação</small>
        <strong>{action.title}</strong>
        <p>{action.description}</p>
      </div>
      <div className="iq-action-card__buttons">
        <button className="button button--primary button--small" onClick={onApprove}><Check size={15} /> Confirmar</button>
        <button className="icon-button" onClick={onDismiss} aria-label="Descartar ação"><X size={16} /></button>
      </div>
    </article>
  );
}

const MODE_OPTIONS: Array<{ id: AssistantMode; label: string; hint: string; icon: React.ReactNode }> = [
  { id: 'copilot', label: 'Copiloto', hint: 'Análises, simulações e ações sob medida', icon: <Sparkles size={14} /> },
  { id: 'planner', label: 'Planejador', hint: 'Planos completos, metas e cenários "e se"', icon: <Compass size={14} /> },
  { id: 'xray', label: 'Raio-X', hint: 'Diagnóstico profundo dos últimos 6 meses', icon: <ScanSearch size={14} /> },
];

export function AssistantView({ onNotice }: { onNotice: (message: string, undo?: () => void) => void }) {
  const store = useStore();
  const [enabled, setEnabled] = useState(() => window.localStorage.getItem(CONSENT_KEY) === 'accepted');
  const [mode, setMode] = useState<AssistantMode>('copilot');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pendingActions, setPendingActions] = useState<AssistantAction[]>([]);
  const [dynamicSuggestions, setDynamicSuggestions] = useState<string[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: newId(),
      role: 'assistant',
      content: 'Olá! Sou o **surReal IQ**. Posso cruzar seu histórico, simular cenários visuais (*à vista vs parcelado*, *planos de orçamento*, *metas*) e preparar qualquer ação real do surReal para você confirmar.',
    },
  ]);
  const formRef = useRef<HTMLFormElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);

  const assistantInput: FinancialAssistantInput = useMemo(() => ({
    transactions: store.transactions,
    budgets: store.budgets,
    goals: store.goals,
    cards: store.cards,
    investments: store.investments,
    loans: store.loans,
    importRules: store.importRules,
    currentDate: store.currentDate,
    userName: store.userName,
  }), [store.transactions, store.budgets, store.goals, store.cards, store.investments, store.loans, store.importRules, store.currentDate, store.userName]);

  const insights = useMemo(() => deriveFinancialInsights(assistantInput, store.isPrivacyMode), [assistantInput, store.isPrivacyMode]);
  const contextualPrompts = useMemo(() => deriveContextualPrompts(assistantInput, mode), [assistantInput, mode]);
  const visibleSuggestions = dynamicSuggestions.length > 0 ? dynamicSuggestions : contextualPrompts;

  useEffect(() => {
    const el = messagesContainerRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, pendingActions, loading]);

  const activate = () => {
    window.localStorage.setItem(CONSENT_KEY, 'accepted');
    setEnabled(true);
  };

  const send = async (event?: FormEvent, suggestedQuestion?: string) => {
    event?.preventDefault();
    const question = (suggestedQuestion ?? input).trim();
    if (!question || loading) return;
    const userMessage: ChatMessage = { id: newId(), role: 'user', content: question };
    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInput('');
    setError('');

    const guardrailReply = checkScopeGuardrail(question);
    if (guardrailReply) {
      setMessages((current) => [...current, { id: newId(), role: 'assistant', content: guardrailReply }]);
      setDynamicSuggestions(contextualPrompts);
      return;
    }

    setLoading(true);
    try {
      await ensurePuter();
      const puter = window.puter;
      if (!puter) throw new Error('puter-unavailable');
      const snapshot = buildFinancialSnapshot(assistantInput);
      const system = buildAssistantSystemPrompt(snapshot, mode);

      const response = await puter.ai.chat([
        { role: 'system', content: system },
        ...nextMessages.slice(-10).map((message) => ({ role: message.role, content: message.content })),
      ], {
        tools,
        temperature: mode === 'planner' ? 0.55 : 0.4,
        max_tokens: 1600,
        normalize: true,
      });

      const calls = response.message?.tool_calls ?? [];
      const actions: AssistantAction[] = [];
      const visualCards: AssistantVisualCard[] = [];

      for (const call of calls) {
        try {
          const parsedArgs: unknown = JSON.parse(call.function.arguments);
          const visual = visualFromToolCall(call.function.name, parsedArgs);
          if (visual) {
            visualCards.push(visual);
            continue;
          }
          const action = actionFromToolCall(call.function.name, parsedArgs, assistantInput);
          if (action) actions.push(action);
        } catch {
          // Ignore malformed tool JSON arguments safely
        }
      }

      let rawAnswer = extractText(response);

      // If the LLM emitted tool calls without prose explanation, synthesize a concise generative rationale!
      if (!rawAnswer && (actions.length > 0 || visualCards.length > 0)) {
        if (actions.length > 0) {
          try {
            const actionBrief = actions.map((act) => `${act.title}: ${act.description}`).join('; ');
            const followUp = await puter.ai.chat([
              { role: 'system', content: system },
              { role: 'user', content: question },
              {
                role: 'user',
                content: `Você acabou de preparar estas ações para confirmação na tela: [${actionBrief}]. Explique em um parágrafo curto e generativo o raciocínio por trás desses números e lembre que basta confirmar abaixo para aplicar. Inclua também o bloco [SUGESTOES]...[/SUGESTOES].`,
              },
            ], { temperature: 0.45, max_tokens: 450, normalize: true });
            rawAnswer = extractText(followUp);
          } catch {
            rawAnswer = '';
          }
        }
        if (!rawAnswer) {
          rawAnswer = actions.length > 0
            ? buildActionPlanFallbackText(actions)
            : 'Aqui está a visualização estruturada com base nos seus dados:';
        }
      }

      const parsed = parseAssistantReply(
        rawAnswer || 'Não consegui formular uma resposta segura com esses dados. Tente reformular seu pedido.',
      );

      if (actions.length > 0) {
        setPendingActions((current) => [...current, ...actions]);
      }
      setDynamicSuggestions(parsed.suggestions);
      setMessages((current) => [
        ...current,
        {
          id: newId(),
          role: 'assistant',
          content: parsed.content,
          visualCards: visualCards.length > 0 ? visualCards : undefined,
        },
      ]);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : '';
      setError(message.includes('auth') ? 'Entre na conta solicitada pela IA para continuar.' : 'A IA não respondeu agora. Tente novamente em alguns instantes.');
    } finally {
      setLoading(false);
    }
  };

  const executeSingleAction = (action: AssistantAction): (() => void) => {
    const state = useStore.getState();

    if (action.type === 'add_transaction') {
      const created = transactionsFromAssistantAction(action);
      const ids = created.map((item) => item.id);
      store.addTransactions(created);
      return () => store.deleteTransactions(ids);
    }

    if (action.type === 'update_transaction') {
      const previous = state.transactions.find((item) => item.id === action.args.transactionId);
      if (!previous) return () => {};
      store.updateTransaction(previous.id, action.args.updates);
      return () => store.updateTransaction(previous.id, previous);
    }

    if (action.type === 'delete_transaction') {
      const target = state.transactions.find((item) => item.id === action.args.transactionId);
      if (!target) return () => {};
      const toRemove = action.args.deletePendingSeries
        ? getRelatedSeriesTransactions(state.transactions, target, 'pending-from-current')
        : [target];
      store.deleteTransactions(toRemove.map((item) => item.id));
      return () => {
        const currentIds = new Set(useStore.getState().transactions.map((item) => item.id));
        const missing = toRemove.filter((item) => !currentIds.has(item.id));
        if (missing.length > 0) store.addTransactions(missing);
      };
    }

    if (action.type === 'mark_transaction') {
      const previous = state.transactions.find((item) => item.id === action.args.transactionId);
      if (!previous) return () => {};
      const prevStatus = previous.status;
      store.updateTransaction(previous.id, { status: action.args.status });
      return () => store.updateTransaction(previous.id, { status: prevStatus });
    }

    if (action.type === 'pay_card_invoice') {
      const ids = action.args.transactionIds;
      store.updateTransactions(ids, { status: 'paid' });
      return () => store.updateTransactions(ids, { status: 'pending' });
    }

    if (action.type === 'set_budget') {
      const prevAmount = state.budgets[action.args.categoryLabel] ?? 0;
      store.setBudget(action.args.categoryLabel, action.args.amount);
      return () => store.setBudget(action.args.categoryLabel, prevAmount);
    }

    if (action.type === 'set_budget_plan') {
      const prevEntries = action.args.items.map((item) => ({
        categoryLabel: item.categoryLabel,
        amount: state.budgets[item.categoryLabel] ?? 0,
      }));
      for (const item of action.args.items) {
        store.setBudget(item.categoryLabel, item.amount);
      }
      return () => {
        for (const prev of prevEntries) {
          store.setBudget(prev.categoryLabel, prev.amount);
        }
      };
    }

    if (action.type === 'create_goal') {
      const goalId = newId();
      store.addGoal({
        id: goalId,
        name: action.args.name,
        target: action.args.target,
        current: action.args.initialCurrent ?? 0,
        emoji: '🎯',
      });
      return () => store.deleteGoal(goalId);
    }

    if (action.type === 'add_goal_progress') {
      const goal = state.goals.find((item) => item.id === action.args.goalId);
      if (!goal) return () => {};
      const prevCurrent = goal.current;
      store.updateGoal(goal.id, { current: Math.round((goal.current + action.args.amount) * 100) / 100 });
      return () => store.updateGoal(goal.id, { current: prevCurrent });
    }

    if (action.type === 'update_goal') {
      const goal = state.goals.find((item) => item.id === action.args.goalId);
      if (!goal) return () => {};
      const snapshotGoal = { current: goal.current, target: goal.target };
      const nextCurrent = action.args.deltaAmount !== undefined
        ? Math.max(0, Math.round((goal.current + action.args.deltaAmount) * 100) / 100)
        : goal.current;
      const nextTarget = action.args.newTarget ?? goal.target;
      store.updateGoal(goal.id, { current: nextCurrent, target: nextTarget });
      return () => store.updateGoal(goal.id, snapshotGoal);
    }

    if (action.type === 'add_investment') {
      const investmentId = newId();
      store.addInvestment({
        id: investmentId,
        name: action.args.name,
        type: action.args.investmentType,
        institution: action.args.institution,
        investedAmount: action.args.investedAmount,
        currentValue: action.args.currentValue,
        updatedAt: new Date().toISOString(),
      });
      return () => store.deleteInvestment(investmentId);
    }

    if (action.type === 'update_investment') {
      const prev = state.investments.find((item) => item.id === action.args.investmentId);
      if (!prev) return () => {};
      const prevVal = prev.currentValue;
      const prevUpdated = prev.updatedAt;
      store.updateInvestment(prev.id, { currentValue: action.args.currentValue, updatedAt: new Date().toISOString() });
      return () => store.updateInvestment(prev.id, { currentValue: prevVal, updatedAt: prevUpdated });
    }

    if (action.type === 'create_loan') {
      const plan = loanPlanFromAssistantAction(action);
      store.addLoanPlan(plan.loan, plan.transactions);
      return () => store.deleteLoan(plan.loan.id);
    }

    if (action.type === 'add_import_rule') {
      const ruleId = newId();
      store.addImportRule({
        id: ruleId,
        keyword: action.args.keyword,
        categoryLabel: action.args.categoryLabel,
        categoryIcon: action.args.categoryIcon,
        transactionType: action.args.transactionType,
        createdAt: new Date().toISOString(),
      });
      return () => store.deleteImportRule(ruleId);
    }

    return () => {};
  };

  const applyActions = (actionsToRun: AssistantAction[]) => {
    if (actionsToRun.length === 0) return;
    const undoCallbacks = actionsToRun.map((action) => executeSingleAction(action));
    const appliedIds = new Set(actionsToRun.map((item) => item.id));
    setPendingActions((current) => current.filter((item) => !appliedIds.has(item.id)));

    const confirmText = actionsToRun.length === 1
      ? `Aplicado: **${actionsToRun[0].title}** (${actionsToRun[0].description}).`
      : `Plano aplicado com sucesso (**${actionsToRun.length} ações** confirmadas).`;
    setMessages((current) => [...current, { id: newId(), role: 'assistant', content: confirmText }]);

    onNotice(
      actionsToRun.length === 1 ? 'Ação do surReal IQ aplicada.' : `${actionsToRun.length} ações do surReal IQ aplicadas.`,
      () => {
        for (let i = undoCallbacks.length - 1; i >= 0; i -= 1) {
          undoCallbacks[i]();
        }
      },
    );
  };

  if (!enabled) return (
    <section className="iq-onboarding">
      <div className="iq-orb"><Sparkles size={34} /></div>
      <span className="eyebrow">surReal IQ · Generativo & Seguro</span>
      <h2>Seu dinheiro começa a conversar.</h2>
      <p>Simule cenários visuais, monte planos completos de orçamento e metas, organize faturas, investimentos e dívidas em linguagem natural — sempre travado ao que o surReal faz e com sua confirmação.</p>
      <div className="iq-onboarding__grid">
        <article><Bot size={20} /><strong>Mais generativo</strong><span>Cria planos 50/30/20, simulações à vista vs parcelado, raio-X de 6 meses e pacotes completos de ações.</span></article>
        <article><ShieldCheck size={20} /><strong>Travado ao seu controle</strong><span>Só opera recursos reais do surReal, valida cada dado localmente e permite desfazer alterações.</span></article>
        <article><LockKeyhole size={20} /><strong>Envio sob demanda</strong><span>Seus dados só são enviados ao provedor de IA quando você envia uma mensagem.</span></article>
      </div>
      <div className="iq-consent-note"><CircleAlert size={18} /><span>Ao ativar e conversar, um recorte dos seus dados financeiros será processado pela Puter e pelo modelo de IA escolhido por ela. O restante do surReal continua funcionando localmente.</span></div>
      <button className="button button--primary iq-activate" onClick={activate}><Sparkles size={18} /> Ativar o surReal IQ</button>
    </section>
  );

  const activeModeMeta = MODE_OPTIONS.find((item) => item.id === mode) ?? MODE_OPTIONS[0];

  return (
    <div className="iq-layout">
      <section className="iq-chat panel">
        <header className="iq-chat__header">
          <div>
            <span className="iq-avatar"><Sparkles size={19} /></span>
            <span>
              <strong>surReal IQ <em className="iq-scope-pill"><ShieldCheck size={12} /> Escopo protegido</em></strong>
              <small>{activeModeMeta.hint}</small>
            </span>
          </div>
          <div className="iq-chat__header-tools">
            <div className="iq-mode-bar" role="group" aria-label="Modo do copiloto">
              {MODE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={mode === option.id ? 'is-active' : ''}
                  aria-pressed={mode === option.id}
                  onClick={() => { setMode(option.id); setDynamicSuggestions([]); }}
                >
                  {option.icon}
                  <span>{option.label}</span>
                </button>
              ))}
            </div>
            <button
              className="icon-button"
              onClick={() => {
                setMessages([{ id: newId(), role: 'assistant', content: 'Conversa renovada! Escolha um modo acima ou peça uma simulação, diagnóstico ou plano.' }]);
                setPendingActions([]);
                setDynamicSuggestions([]);
              }}
              aria-label="Limpar conversa"
              title="Limpar conversa"
            >
              <RefreshCcw size={17} />
            </button>
          </div>
        </header>

        <div className="iq-messages" ref={messagesContainerRef} aria-live="polite">
          {messages.map((message) => (
            <article className={`iq-message is-${message.role}`} key={message.id}>
              <span>{message.role === 'assistant' ? <Sparkles size={15} /> : <UserRound size={15} />}</span>
              <div className="iq-message__stack">
                {message.role === 'assistant' ? (
                  <div className="iq-bubble">
                    <AssistantMarkdown content={message.content} hidden={store.isPrivacyMode} />
                  </div>
                ) : (
                  <p>{message.content}</p>
                )}
                {message.visualCards?.map((card) => (
                  <VisualInsightCard key={card.id} card={card} hidden={store.isPrivacyMode} />
                ))}
              </div>
            </article>
          ))}

          {pendingActions.length > 1 && (
            <div className="iq-batch-bar">
              <div>
                <Layers size={16} />
                <span><strong>Plano com {pendingActions.length} ações</strong> preparadas para confirmação</span>
              </div>
              <div className="iq-batch-bar__actions">
                <button className="button button--primary button--small" onClick={() => applyActions(pendingActions)}>
                  <CheckCheck size={15} /> Confirmar todas ({pendingActions.length})
                </button>
                <button className="button button--small" onClick={() => setPendingActions([])}>Descartar</button>
              </div>
            </div>
          )}

          {pendingActions.map((action) => (
            <ActionCard
              key={action.id}
              action={action}
              onApprove={() => applyActions([action])}
              onDismiss={() => setPendingActions((current) => current.filter((item) => item.id !== action.id))}
            />
          ))}

          {loading && <article className="iq-message is-assistant is-thinking"><span><Sparkles size={15} /></span><p><i /><i /><i /></p></article>}
          {error && <div className="iq-error"><CircleAlert size={16} />{error}</div>}
        </div>

        <div className="iq-suggestions" aria-label="Sugestões contextuais">
          {visibleSuggestions.map((question) => (
            <button key={question} onClick={() => void send(undefined, question)} disabled={loading}>
              {question}
              <ChevronRight size={14} />
            </button>
          ))}
        </div>

        <form className="iq-composer" ref={formRef} onSubmit={send}>
          <textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                formRef.current?.requestSubmit();
              }
            }}
            rows={1}
            placeholder={
              mode === 'planner'
                ? 'Peça um orçamento completo, simulação de compra ou plano de metas…'
                : mode === 'xray'
                  ? 'Peça uma análise comparativa de 6 meses, faturas ou patrimônio…'
                  : 'Pergunte, simule cenários ou peça qualquer ação do surReal…'
            }
            aria-label="Mensagem para o surReal IQ"
          />
          <button type="submit" disabled={!input.trim() || loading} aria-label="Enviar mensagem"><ArrowUp size={18} /></button>
        </form>
        <small className="iq-disclaimer">Escopo travado às funções do surReal · Toda alteração exige sua confirmação e pode ser desfeita.</small>
      </section>

      <aside className="iq-side">
        <div className="iq-side__heading"><span className="eyebrow">Leitura instantânea</span><h2>O que merece atenção</h2></div>
        {insights.map((insight) => (
          <article className={`iq-insight is-${insight.tone}`} key={insight.title}>
            <span>{insight.tone === 'positive' ? <Check size={17} /> : insight.tone === 'attention' ? <CircleAlert size={17} /> : <Sparkles size={17} />}</span>
            <div><strong>{insight.title}</strong><p>{insight.detail}</p></div>
          </article>
        ))}

        <details className="iq-capabilities-card">
          <summary><ShieldCheck size={16} /> O que o surReal IQ faz (e suas travas)</summary>
          <ul>
            <li><strong>Lançamentos e séries:</strong> cria, edita ou exclui gastos/receitas à vista, parcelados (até 48×) ou fixos mensais.</li>
            <li><strong>Orçamento e faturas:</strong> monta planos mensais completos em lote e quita faturas abertas de cartões.</li>
            <li><strong>Metas e patrimônio:</strong> gerencia metas, carteira manual de investimentos, simulações de dívidas e regras de importação.</li>
            <li><strong>Travas ativas:</strong> não executa Pix/transações bancárias externas, não recomenda tickers da bolsa e nunca altera dados sem confirmação.</li>
          </ul>
        </details>

        <article className="iq-privacy-card">
          <LockKeyhole size={18} />
          <div>
            <strong>Controle de privacidade</strong>
            <p>Você pode desligar o compartilhamento e apagar esta conversa local quando quiser.</p>
            <button onClick={() => { window.localStorage.removeItem(CONSENT_KEY); setEnabled(false); setMessages([]); setPendingActions([]); }}>Desativar IA</button>
          </div>
        </article>
      </aside>
    </div>
  );
}
