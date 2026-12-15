import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from 'react';
import { addMonths, format, isSameMonth, parseISO, subMonths } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { ArrowLeft, ArrowRight, BadgeCheck, CalendarClock, Check, CreditCard, Eye, EyeOff, FileUp, Flag, Gauge, History, LayoutDashboard, Landmark, ListFilter, LockKeyhole, Menu, Minus, Moon, Plus, ReceiptText, Search, Settings, Sparkles, Sun, Target, Trash2, Wallet, X } from 'lucide-react';
import { CATEGORIES, EXPENSE_CATEGORIES } from '../constants/categories';
import {
  createTransactionSeries,
  formatCurrency,
  getCategorySpending,
  getRelatedSeriesTransactions,
  isTransactionInMonth,
  parseMoneyInput,
} from '../lib/finance';
import { CURRENT_APP_VERSION } from '../lib/versions';
import { useStore } from '../store/useStore';
import type { Goal, Transaction, TransactionDraft, TransactionType } from '../types';
import { SettingsPanel, type SettingsSection } from './SettingsPanel';
import { CategoryIcon } from './CategoryIcon';
import { Dashboard, type NavigateTransactionsOptions } from './Dashboard';
import { AssistantView } from './AssistantView';
import { AccountPanel } from './AccountPanel';
import { TransactionForm } from './TransactionForm';
import { VersionsPanel } from './VersionsPanel';
import { WealthView } from './WealthView';
import {
  GlassActionButton,
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassCard,
  GlassInput,
  GlassSwitch,
  GlassTabs,
} from '@/components/liquid-glass';

const ImportPanel = lazy(() => import('./ImportPanel').then((module) => ({ default: module.ImportPanel })));

type View = 'assistant' | 'overview' | 'transactions' | 'budgets' | 'goals' | 'wealth';
type TransactionFilter = 'all' | 'income' | 'expense';
type StatusFilter = 'all' | 'paid' | 'pending';
type SortMode = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';

interface ToastNotice {
  message: string;
  undo?: () => void;
  extraLabel?: string;
  onExtra?: () => void;
}

const formatDate = (date: string) => {
  try {
    return format(parseISO(date), "dd 'de' MMM", { locale: ptBR });
  } catch {
    return 'Data inválida';
  }
};

function EmptyState({ title, text, action, icon }: { title: string; text: string; action?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-state__icon" aria-hidden="true">{icon ?? <ReceiptText size={22} />}</span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}

function BrandEmblem() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 64 64" fill="none">
        <path d="M15 41c4 5 10 8 18 8 10 0 17-5 17-12.5 0-6.5-5.2-9.8-14.8-11.8l-4.2-.9c-5.6-1.2-8.2-2.9-8.2-5.8 0-3.4 3.5-5.8 9-5.8 5.2 0 9.5 1.8 13 5.2" stroke="currentColor" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="49" cy="17" r="4.5" fill="#06221b" opacity="0.72" />
      </svg>
    </span>
  );
}

function TransactionItem({ transaction, cardName, cardColor, hidden, onEdit, onDelete, onToggleStatus }: {
  transaction: Transaction;
  cardName?: string;
  cardColor?: string;
  hidden: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onToggleStatus: () => void;
}) {
  const isIncome = transaction.type === 'income';
  return (
    <article className="transaction-row">
      <div className="transaction-row__category" aria-hidden="true"><CategoryIcon label={transaction.categoryLabel} size={18} tinted /></div>
      <button className="transaction-row__main" onClick={onEdit} aria-label={`Editar ${transaction.description}`}>
        <strong>{transaction.description || transaction.categoryLabel}</strong>
        <span>
          {formatDate(transaction.date)} · {transaction.categoryLabel}
          {cardName && (
            <em className="tx-meta-pill">
              <i className="tx-meta-dot" style={{ background: cardColor ?? 'var(--brand)' }} />
              {cardName}
            </em>
          )}
          {transaction.installment && <em className="tx-meta-pill">{transaction.installment}</em>}
          {transaction.splitPart && <em className="tx-meta-pill">parte {transaction.splitPart}</em>}
          {transaction.interestRateMonthly ? ` · ${transaction.interestRateMonthly}% a.m.` : ''}
        </span>
      </button>
      <button className={`status-pill ${transaction.status === 'paid' ? 'is-paid' : 'is-pending'}`} onClick={onToggleStatus} aria-label={`${transaction.description}: ${transaction.status === 'paid' ? 'marcar como pendente' : transaction.type === 'income' ? 'marcar como recebido' : 'marcar como pago'}`}>
        {transaction.status === 'paid' ? <Check size={13} /> : <CalendarClock size={13} />}
        {transaction.status === 'paid' ? (isIncome ? 'Recebido' : 'Pago') : 'Pendente'}
      </button>
      <strong className={`transaction-row__amount ${isIncome ? 'is-income' : 'is-expense'}`}>
        {isIncome ? '+' : '−'} {formatCurrency(transaction.amount, hidden)}
      </strong>
      <div className="transaction-row__actions">
        <button className="icon-button icon-button--danger" onClick={onDelete} aria-label={`Excluir ${transaction.description}`}><Trash2 size={16} /></button>
      </div>
    </article>
  );
}

function BudgetRow({ category, amount, spent, hidden, onSave }: {
  category: (typeof EXPENSE_CATEGORIES)[number];
  amount: number;
  spent: number;
  hidden: boolean;
  onSave: (amount: number) => void;
}) {
  const [value, setValue] = useState(amount ? String(amount).replace('.', ',') : '');
  const percentage = amount > 0 ? Math.round((spent / amount) * 100) : 0;
  const isOver = amount > 0 && spent > amount;
  return (
    <article className={`budget-row ${isOver ? 'is-over' : ''}`}>
      <div className="budget-row__title"><span aria-hidden="true"><CategoryIcon label={category.label} size={20} tinted /></span><div><strong>{category.label}</strong><small>{amount > 0 ? `${formatCurrency(spent, hidden)} de ${formatCurrency(amount, hidden)}` : `${formatCurrency(spent, hidden)} gastos neste mês`}</small></div></div>
      <div className="budget-row__meter" aria-label={amount > 0 ? `${percentage}% do limite usado` : 'Sem limite definido'}><span style={{ width: `${Math.min(100, percentage)}%`, background: category.color }} /></div>
      <form className="budget-row__editor" onSubmit={(event) => { event.preventDefault(); onSave(parseMoneyInput(value)); }}><span>R$</span><input inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} placeholder="Sem limite" aria-label={`Limite para ${category.label}`} /><button className="button button--small" type="submit">Salvar</button></form>
      {isOver && <small className="budget-row__warning">Limite ultrapassado em {formatCurrency(spent - amount, hidden)}</small>}
    </article>
  );
}

function GoalCard({ goal, hidden, onUpdate, onDelete }: {
  goal: Goal;
  hidden: boolean;
  onUpdate: (changes: Partial<Goal>, message?: string) => void;
  onDelete: () => void;
}) {
  const [deposit, setDeposit] = useState('');
  const progress = goal.target > 0 ? Math.min(100, Math.round((goal.current / goal.target) * 100)) : 0;
  const adjustGoal = (direction: 1 | -1) => {
    const amount = parseMoneyInput(deposit);
    if (amount <= 0) return;
    const nextCurrent = direction > 0
      ? Math.round((goal.current + amount) * 100) / 100
      : Math.max(0, Math.round((goal.current - amount) * 100) / 100);
    onUpdate({ current: nextCurrent }, direction > 0 ? 'Valor adicionado à meta.' : 'Valor retirado da meta.');
    setDeposit('');
  };
  return (
    <article className="goal-card">
      <header><span><Target size={22} /></span><div><strong>{goal.name}</strong><small>{progress}% concluído</small></div><button className="icon-button icon-button--danger" onClick={onDelete} aria-label={`Excluir meta ${goal.name}`}><Trash2 size={16} /></button></header>
      <div className="goal-card__values"><strong>{formatCurrency(goal.current, hidden)}</strong><span>de {formatCurrency(goal.target, hidden)}</span></div>
      <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>
      {progress >= 100 && <div className="goal-card__complete"><BadgeCheck size={18} /> Meta alcançada!</div>}
      <form className="goal-card__deposit" onSubmit={(event) => { event.preventDefault(); adjustGoal(1); }}>
        <span>R$</span>
        <input inputMode="decimal" aria-label={`Valor para movimentar em ${goal.name}`} value={deposit} onChange={(event) => setDeposit(event.target.value)} placeholder={progress >= 100 ? 'Ajustar ou somar' : 'Quanto guardou?'} />
        {goal.current > 0 && parseMoneyInput(deposit) > 0 && (
          <button className="button button--small" type="button" onClick={() => adjustGoal(-1)} aria-label={`Retirar de ${goal.name}`} title="Retirar valor">
            <Minus size={13} />
          </button>
        )}
        <button className="button button--small" type="submit">Somar</button>
      </form>
    </article>
  );
}

export function FinanceApp() {
  const store = useStore();
  const [view, setView] = useState<View>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(() => new URLSearchParams(window.location.search).has('account'));
  const [transactionModal, setTransactionModal] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [initialType, setInitialType] = useState<TransactionType>('expense');
  const [allMonths, setAllMonths] = useState(false);
  const [cardFilter, setCardFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [sortBy, setSortBy] = useState<SortMode>('date-desc');
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(null), 8000); return () => window.clearTimeout(timer); }, [notice]);
  const [importOpen, setImportOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TransactionFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [goalName, setGoalName] = useState('');
  const [goalTarget, setGoalTarget] = useState('');

  useEffect(() => {
    document.documentElement.dataset.theme = store.theme;
    document.documentElement.classList.toggle('dark', store.theme === 'dark');
  }, [store.theme]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [view]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen]);

  const monthlyTransactions = useMemo(
    () => store.transactions.filter((transaction) => isTransactionInMonth(transaction, store.currentDate)),
    [store.transactions, store.currentDate],
  );
  const categorySpending = useMemo(() => getCategorySpending(monthlyTransactions), [monthlyTransactions]);

  const cardsById = useMemo(() => Object.fromEntries(store.cards.map((card) => [card.id, card])), [store.cards]);
  const filteredTransactions = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('pt-BR');
    return [...(allMonths ? store.transactions : monthlyTransactions)]
      .filter((transaction) => !cardFilter || transaction.cardId === cardFilter)
      .filter((transaction) => !categoryFilter || transaction.categoryLabel === categoryFilter)
      .filter((transaction) => typeFilter === 'all' || transaction.type === typeFilter)
      .filter((transaction) => statusFilter === 'all' || transaction.status === statusFilter)
      .filter((transaction) => !query || `${transaction.description} ${transaction.categoryLabel}`.toLocaleLowerCase('pt-BR').includes(query))
      .sort((a, b) => {
        if (sortBy === 'date-asc') return a.date.localeCompare(b.date);
        if (sortBy === 'amount-desc') return b.amount - a.amount || b.date.localeCompare(a.date);
        if (sortBy === 'amount-asc') return a.amount - b.amount || b.date.localeCompare(a.date);
        return b.date.localeCompare(a.date);
      });
  }, [allMonths, cardFilter, categoryFilter, store.transactions, monthlyTransactions, search, sortBy, statusFilter, typeFilter]);

  const filteredTotals = useMemo(() => filteredTransactions.reduce(
    (acc, item) => {
      if (item.type === 'income') acc.income += item.amount;
      else acc.expense += item.amount;
      return acc;
    },
    { income: 0, expense: 0 },
  ), [filteredTransactions]);

  const hasActiveFilters = Boolean(search.trim() || cardFilter || categoryFilter || typeFilter !== 'all' || statusFilter !== 'all' || allMonths);
  const clearFilters = () => {
    setSearch('');
    setCardFilter('');
    setCategoryFilter('');
    setTypeFilter('all');
    setStatusFilter('all');
    setAllMonths(false);
  };

  const editingSeriesAll = useMemo(
    () => (editingTransaction ? getRelatedSeriesTransactions(store.transactions, editingTransaction, 'all') : []),
    [editingTransaction, store.transactions],
  );
  const editingSeriesPending = useMemo(
    () => (editingTransaction ? getRelatedSeriesTransactions(store.transactions, editingTransaction, 'pending-from-current') : []),
    [editingTransaction, store.transactions],
  );

  const totalBudget = Object.values(store.budgets).reduce((total, amount) => total + Number(amount || 0), 0);
  const budgetedSpent = Object.entries(store.budgets).reduce((total, [category]) => total + (categorySpending[category] ?? 0), 0);
  const currentMonthLabel = format(store.currentDate, 'MMMM yyyy', { locale: ptBR });

  const openNewTransaction = (type: TransactionType = 'expense') => {
    setInitialType(type);
    setEditingTransaction(null);
    setTransactionModal(true);
  };
  const createTransaction = (draft: TransactionDraft) => {
    const items = createTransactionSeries(draft); store.addTransactions(items);
    store.setCurrentDate(parseISO(items[0].date));
    setNotice({ message: items.length > 1 ? `${items.length} lançamentos adicionados.` : 'Lançamento adicionado.' });
  };
  const deleteSeries = (target: Transaction, mode: 'pending-from-current' | 'all') => {
    const related = getRelatedSeriesTransactions(useStore.getState().transactions, target, mode);
    store.deleteTransactions(related.map((item) => item.id));
    setNotice({
      message: `${related.length} lançamentos da série excluídos.`,
      undo: () => {
        const existingIds = new Set(useStore.getState().transactions.map((item) => item.id));
        const missing = related.filter((item) => !existingIds.has(item.id));
        if (missing.length > 0) store.addTransactions(missing);
      },
    });
  };
  const deleteTransaction = (transaction: Transaction) => {
    const relatedAll = getRelatedSeriesTransactions(store.transactions, transaction, 'all');
    const remainingSeries = relatedAll.filter((item) => item.id !== transaction.id);
    store.deleteTransaction(transaction.id);
    setNotice({
      message: 'Lançamento excluído.',
      undo: () => {
        if (!useStore.getState().transactions.some((item) => item.id === transaction.id)) store.addTransactions([transaction]);
      },
      ...(remainingSeries.length > 0
        ? {
            extraLabel: `Excluir série (${remainingSeries.length})`,
            onExtra: () => {
              store.deleteTransactions(remainingSeries.map((item) => item.id));
              setNotice({
                message: `Série excluída (${relatedAll.length} lançamentos).`,
                undo: () => {
                  const existingIds = new Set(useStore.getState().transactions.map((item) => item.id));
                  const missing = relatedAll.filter((item) => !existingIds.has(item.id));
                  if (missing.length > 0) store.addTransactions(missing);
                },
              });
            },
          }
        : {}),
    });
  };
  const payCardInvoice = (cardName: string, transactionIds: string[]) => {
    if (transactionIds.length === 0) return;
    store.updateTransactions(transactionIds, { status: 'paid' });
    setNotice({
      message: `Fatura ${cardName} marcada como paga (${transactionIds.length} ${transactionIds.length === 1 ? 'item' : 'itens'}).`,
      undo: () => store.updateTransactions(transactionIds, { status: 'pending' }),
    });
  };
  const navigateToTransactions = (options: NavigateTransactionsOptions = {}) => {
    setTypeFilter(options.type ?? 'all');
    setStatusFilter(options.status ?? 'all');
    setAllMonths(Boolean(options.allMonths));
    setCategoryFilter(options.category ?? '');
    setCardFilter(options.cardId ?? '');
    setSearch('');
    setView('transactions');
  };
  const addGoal = (event: FormEvent) => {
    event.preventDefault();
    const target = parseMoneyInput(goalTarget);
    if (!goalName.trim() || target <= 0) return;
    store.addGoal({ id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`, name: goalName.trim(), target, current: 0, emoji: '🎯' });
    setGoalName('');
    setGoalTarget('');
    setNotice({ message: 'Meta criada.' });
  };

  if (!store.hasHydrated) {
    return <main className="app-loading"><BrandEmblem /><p>Organizando sua vida financeira…</p></main>;
  }

  const navItems: { id: View; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Visão geral', icon: <LayoutDashboard size={19} /> },
    { id: 'assistant', label: 'surReal IQ', icon: <Sparkles size={19} /> },
    { id: 'transactions', label: 'Lançamentos', icon: <ListFilter size={19} /> },
    { id: 'budgets', label: 'Orçamento', icon: <Gauge size={19} /> },
    { id: 'goals', label: 'Metas', icon: <Target size={19} /> },
    { id: 'wealth', label: 'Patrimônio', icon: <Landmark size={19} /> },
  ];

  const activeNav = navItems.find((item) => item.id === view) ?? navItems[0];
  const selectView = (nextView: View) => {
    setView(nextView);
    setSidebarOpen(false);
  };

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Pular para o conteúdo</a>

      {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} aria-hidden="true" />}

      <aside id="app-sidebar" className={`sidebar ${sidebarOpen ? 'is-open' : ''}`} aria-label="Menu lateral" aria-hidden={!sidebarOpen}>
        <div className="sidebar__top">
          <div className="brand"><BrandEmblem /><span><strong className="brand-wordmark">sur<span className="brand-real">Real</span></strong><small>Inteligência financeira</small></span></div>
          <button className="icon-button sidebar__close" onClick={() => setSidebarOpen(false)} aria-label="Fechar menu lateral"><X size={18} /></button>
        </div>
        <span className="nav-caption">Seu dinheiro</span>
        <nav aria-label="Navegação principal">
          {navItems.map((item) => (
            <button key={item.id} aria-current={view === item.id ? 'page' : undefined} className={view === item.id ? 'is-active' : ''} onClick={() => selectView(item.id)}>
              {item.icon}<span>{item.label}</span>{view === item.id && <span className="nav-active-dot" />}
            </button>
          ))}
        </nav>
        <span className="nav-caption nav-caption--tools">Organizar &amp; Versões</span>
        <nav aria-label="Ferramentas">
          <button onClick={() => { setSettingsSection('cards'); setSidebarOpen(false); }}><CreditCard size={19} /><span>Meus cartões</span><span className="nav-count">{store.cards.length}</span></button>
          <button onClick={() => { setImportOpen(true); setSidebarOpen(false); }}><FileUp size={19} /><span>Importar extrato</span></button>
          <button onClick={() => { setVersionsOpen(true); setSidebarOpen(false); }}><History size={19} /><span>Versões e pontos</span><span className="nav-count">{store.snapshots.length}</span></button>
          <button onClick={() => { setSettingsSection('data'); setSidebarOpen(false); }}><LockKeyhole size={19} /><span>Backup e dados</span></button>
        </nav>
        <div className="sidebar-bottom">
          <div className="local-status"><span /> v{CURRENT_APP_VERSION} · Dados neste dispositivo</div>
          <button className="profile-button" onClick={() => { setSettingsSection('profile'); setSidebarOpen(false); }}><span className="profile-avatar">{store.userName ? store.userName[0].toUpperCase() : 'sR'}</span><span><strong>{store.userName || 'Seu espaço'}</strong><small>Preferências</small></span><Settings size={17} /></button>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="topbar__left">
            <GlassButton
              material="clear"
              size="sm"
              pull={false}
              className={`surreal-menu-glass ${sidebarOpen ? 'is-open' : ''}`}
              onClick={() => setSidebarOpen((open) => !open)}
              aria-expanded={sidebarOpen}
              aria-controls="app-sidebar"
              aria-label={sidebarOpen ? 'Fechar menu lateral' : 'Abrir menu lateral'}
            >
              <span className="inline-flex items-center gap-2.5">
                <Menu size={17} />
                <BrandEmblem />
                <strong className="topbar-wordmark">sur<span className="brand-real">Real</span></strong>
              </span>
            </GlassButton>

            <GlassTabs<View>
              key={`nav-${store.theme}`}
              aria-label="Navegação rápida"
              value={view}
              onValueChange={setView}
              size="sm"
              className="surreal-nav-glass"
              highlightClassName="surreal-nav-glass-highlight bg-white/95 dark:bg-white/15"
              options={navItems.map((item) => ({
                value: item.id,
                label:
                  item.id === 'overview'
                    ? 'Início'
                    : item.id === 'assistant'
                      ? 'IQ'
                      : item.id === 'transactions'
                        ? 'Extrato'
                        : item.id === 'budgets'
                          ? 'Limites'
                          : item.label,
                icon: item.icon,
              }))}
            />
          </div>

          <div className="topbar__actions">
            <GlassButton
              material="clear"
              size="sm"
              className="surreal-version-glass version-trigger"
              onClick={() => setVersionsOpen(true)}
              aria-label="Abrir versões e pontos de restauração"
              title="Versões e pontos de restauração"
            >
              <span className="inline-flex items-center gap-1.5">
                <History size={15} />
                <span>v{CURRENT_APP_VERSION.replace(/\.0$/, '')}</span>
                {store.snapshots.length > 0 && <em className="version-trigger__count">{store.snapshots.length}</em>}
              </span>
            </GlassButton>

            <GlassButtonGroup material="clear" size="sm" className="surreal-utility-group" aria-label="Controles de conta e visualização">
              <GlassButtonGroupItem
                onClick={() => setAccountOpen(true)}
                aria-label="Minha conta"
                title="Minha conta"
              >
                <Wallet size={16} />
              </GlassButtonGroupItem>
              <GlassButtonGroupSeparator />
              <GlassButtonGroupItem
                onClick={() => store.setIsPrivacyMode(!store.isPrivacyMode)}
                aria-label={store.isPrivacyMode ? 'Mostrar valores' : 'Ocultar valores'}
                title={store.isPrivacyMode ? 'Mostrar valores' : 'Ocultar valores'}
              >
                {store.isPrivacyMode ? <EyeOff size={17} /> : <Eye size={17} />}
              </GlassButtonGroupItem>
              <GlassButtonGroupSeparator />
              <GlassButtonGroupItem
                onClick={() => store.setTheme(store.theme === 'light' ? 'dark' : 'light')}
                aria-label={store.theme === 'light' ? 'Usar tema escuro' : 'Usar tema claro'}
                title={store.theme === 'light' ? 'Tema escuro' : 'Tema claro'}
              >
                {store.theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
              </GlassButtonGroupItem>
              <GlassButtonGroupSeparator className="settings-mobile" />
              <GlassButtonGroupItem
                className="settings-mobile"
                onClick={() => setSettingsSection('profile')}
                aria-label="Abrir configurações"
              >
                <Settings size={17} />
              </GlassButtonGroupItem>
            </GlassButtonGroup>

            <GlassActionButton
              material="tinted"
              size="sm"
              resetAfter={650}
              className="surreal-topbar-action bg-[#0a6e59] text-white dark:bg-[#10b981] dark:text-[#041a13]"
              icon={<Plus size={15} />}
              pendingLabel="Abrindo"
              successLabel="Novo"
              onAction={() => openNewTransaction()}
            >
              Novo
            </GlassActionButton>
          </div>
        </header>

        <main className="content" id="main-content" tabIndex={-1}>
          <div className="page-toolbar">
            <div className="page-heading-group">
              <h1 className="page-heading">{activeNav.label}</h1>
              <p>{view === 'assistant' ? 'Converse, simule cenários e aja com confirmação.' : view === 'overview' ? `${store.userName ? `${store.userName}, s` : 'S'}eu mês em perspectiva.` : view === 'transactions' ? 'Encontre, filtre e organize cada movimento.' : 'Organize hoje. Planeje o próximo passo.'}</p>
            </div>
          {view !== 'assistant' && view !== 'goals' && view !== 'wealth' &&
          <section className="surreal-month-bar" aria-label="Escolher mês">
            <GlassButtonGroup material="clear" size="sm" orientation="horizontal" className="surreal-month-group" aria-label="Navegar entre meses">
              <GlassButtonGroupItem onClick={() => store.setCurrentDate((date) => subMonths(date, 1))} aria-label="Mês anterior">
                <ArrowLeft size={16} />
              </GlassButtonGroupItem>
              <GlassButtonGroupSeparator />
              <div className="surreal-month-picker-wrap">
                <label className="month-picker">
                  <span>{currentMonthLabel}</span>
                  <input type="month" aria-label="Mês de referência" value={format(store.currentDate, 'yyyy-MM')} onChange={(event) => { if (/^\d{4}-\d{2}$/.test(event.target.value)) store.setCurrentDate(parseISO(`${event.target.value}-01`)); }} />
                </label>
                {!isSameMonth(store.currentDate, new Date()) && (
                  <button type="button" className="surreal-month-reset" onClick={() => store.setCurrentDate(new Date())}>
                    Hoje
                  </button>
                )}
              </div>
              <GlassButtonGroupSeparator />
              <GlassButtonGroupItem onClick={() => store.setCurrentDate((date) => addMonths(date, 1))} aria-label="Próximo mês">
                <ArrowRight size={16} />
              </GlassButtonGroupItem>
            </GlassButtonGroup>
          </section>}
          </div>
          <div key={view} className="view-transition">
          {view === 'assistant' && <AssistantView onNotice={(message, undo) => setNotice({ message, undo })} />}
          {view === 'overview' && <Dashboard transactions={monthlyTransactions} onNew={openNewTransaction} onImport={() => setImportOpen(true)} onCards={() => setSettingsSection('cards')} onBudget={() => setView('budgets')}
            onTransactions={navigateToTransactions}
            onPayInvoice={payCardInvoice}
            onEdit={(transaction) => { setEditingTransaction(transaction); setTransactionModal(true); }}
            renderTransaction={(transaction) => {
              const card = transaction.cardId ? cardsById[transaction.cardId] : undefined;
              return <TransactionItem key={transaction.id} transaction={transaction} cardName={card?.bankName} cardColor={card?.accentColor} hidden={store.isPrivacyMode} onEdit={() => { setEditingTransaction(transaction); setTransactionModal(true); }} onDelete={() => deleteTransaction(transaction)} onToggleStatus={() => { store.updateTransaction(transaction.id, { status: transaction.status === 'paid' ? 'pending' : 'paid' }); setNotice({ message: 'Status atualizado.' }); }} />;
            }} />}

          {view === 'transactions' && (
            <GlassCard
              key={`tx-${store.theme}`}
              blur={6}
              tint={0.78}
              optics={{ borderAlpha: 0.1, borderColor: '#ffffff', outlineAlpha: 0.06, saturation: 1.1, dark: { tintColor: '#12181b', tint: 0.84, borderAlpha: 0.12 } }}
              className="surreal-glass-panel transactions-panel"
            >
              <header className="panel__header panel__header--wrap">
                <div><h2>Seus lançamentos</h2><p>{filteredTransactions.length} {filteredTransactions.length === 1 ? 'lançamento' : 'lançamentos'} · {allMonths ? 'Todo o histórico' : currentMonthLabel}</p></div>
                <div className="panel-actions">
                  <GlassButton material="clear" size="sm" icon={<FileUp size={15} />} iconPosition="start" onClick={() => setImportOpen(true)}>Importar extrato</GlassButton>
                  <GlassActionButton
                    material="tinted"
                    size="sm"
                    resetAfter={650}
                    className="bg-[#0a6e59] text-white dark:bg-[#14b88a] dark:text-[#041a13]"
                    icon={<Plus size={15} />}
                    onAction={() => openNewTransaction()}
                  >
                    Adicionar
                  </GlassActionButton>
                </div>
              </header>
              <div className="surreal-tx-glass-toolbar">
                <GlassSwitch
                  checked={allMonths}
                  onChange={setAllMonths}
                  label="Todo o histórico"
                  theme={store.theme}
                  color="#14b88a"
                  size="sm"
                />
                <div className="surreal-tx-glass-filters">
                  <GlassTabs<TransactionFilter>
                    key={`tx-type-${store.theme}`}
                    aria-label="Filtrar por tipo"
                    value={typeFilter}
                    onValueChange={setTypeFilter}
                    size="sm"
                    className="surreal-nav-glass"
                    highlightClassName="surreal-nav-glass-highlight bg-white/95 dark:bg-white/15"
                    options={[
                      { value: 'all', label: 'Todos' },
                      { value: 'expense', label: 'Saídas' },
                      { value: 'income', label: 'Entradas' },
                    ]}
                  />
                  <GlassTabs<StatusFilter>
                    key={`tx-status-${store.theme}`}
                    aria-label="Filtrar por status"
                    value={statusFilter}
                    onValueChange={setStatusFilter}
                    size="sm"
                    className="surreal-nav-glass"
                    highlightClassName="surreal-nav-glass-highlight bg-white/95 dark:bg-white/15"
                    options={[
                      { value: 'all', label: 'Qualquer status' },
                      { value: 'paid', label: 'Pagos' },
                      { value: 'pending', label: 'Pendentes' },
                    ]}
                  />
                </div>
              </div>
              <div className="filters">
                <GlassInput
                  size="md"
                  className="w-full"
                  start={<Search size={16} />}
                  value={search}
                  onValueChange={setSearch}
                  clearLabel="Limpar busca"
                  aria-label="Buscar lançamento ou categoria"
                  placeholder="Buscar lançamento ou categoria"
                />
                <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label="Filtrar por categoria">
                  <option value="">Todas as categorias</option>
                  {CATEGORIES.map((category) => <option key={category.id} value={category.label}>{category.label}</option>)}
                </select>
                <div className="history-tools__selects">
                  {store.cards.length > 0 && <select aria-label="Filtrar por cartão" value={cardFilter} onChange={(event) => setCardFilter(event.target.value)}><option value="">Todos os cartões</option>{store.cards.map((card) => <option key={card.id} value={card.id}>{card.bankName}</option>)}</select>}
                  <select aria-label="Ordenar lançamentos" value={sortBy} onChange={(event) => setSortBy(event.target.value as SortMode)}>
                    <option value="date-desc">Mais recentes</option>
                    <option value="date-asc">Mais antigos</option>
                    <option value="amount-desc">Maior valor</option>
                    <option value="amount-asc">Menor valor</option>
                  </select>
                </div>
              </div>
              {(filteredTransactions.length > 0 || hasActiveFilters) && (
                <div className="filtered-summary" aria-label="Resumo dos lançamentos filtrados">
                  <div className="filtered-summary__totals">
                    <span>Entradas: <strong className="is-income">+{formatCurrency(filteredTotals.income, store.isPrivacyMode)}</strong></span>
                    <span>Saídas: <strong className="is-expense">−{formatCurrency(filteredTotals.expense, store.isPrivacyMode)}</strong></span>
                    <span>Saldo do recorte: <strong>{formatCurrency(filteredTotals.income - filteredTotals.expense, store.isPrivacyMode)}</strong></span>
                  </div>
                  {hasActiveFilters && <button className="text-button" onClick={clearFilters}><X size={14} /> Limpar filtros</button>}
                </div>
              )}
              {filteredTransactions.length === 0 ? <EmptyState title="Nada encontrado" text={allMonths ? 'Tente mudar os filtros ou a busca no histórico.' : monthlyTransactions.length === 0 ? 'Este mês ainda não tem lançamentos.' : 'Tente mudar os filtros ou a busca.'} action={hasActiveFilters ? <GlassButton material="clear" size="sm" onClick={clearFilters}>Limpar filtros</GlassButton> : monthlyTransactions.length === 0 ? <GlassButton material="tinted" size="sm" className="bg-[#0a6e59] text-white dark:bg-[#10b981] dark:text-[#041a13]" icon={<Plus size={15} />} iconPosition="start" onClick={() => openNewTransaction()}>Adicionar lançamento</GlassButton> : undefined} /> : <div className="transaction-list">{filteredTransactions.map((transaction) => {
                const card = transaction.cardId ? cardsById[transaction.cardId] : undefined;
                return <TransactionItem key={transaction.id} transaction={transaction} cardName={card?.bankName} cardColor={card?.accentColor} hidden={store.isPrivacyMode} onEdit={() => { setEditingTransaction(transaction); setTransactionModal(true); }} onDelete={() => deleteTransaction(transaction)} onToggleStatus={() => { store.updateTransaction(transaction.id, { status: transaction.status === 'paid' ? 'pending' : 'paid' }); setNotice({ message: 'Status atualizado.' }); }} />;
              })}</div>}
            </GlassCard>
          )}

          {view === 'budgets' && (
            <div className="view-stack">
              <section className="budget-hero"><div><h2>Planeje antes de gastar.</h2><p>Os limites se repetem todo mês. Despesas pagas e pendentes entram na conta.</p></div><div className="budget-hero__numbers"><span><small>Planejado</small><strong>{formatCurrency(totalBudget, store.isPrivacyMode)}</strong></span><span><small>Comprometido</small><strong>{formatCurrency(budgetedSpent, store.isPrivacyMode)}</strong></span></div></section>
              <section className="budget-grid">{EXPENSE_CATEGORIES.map((category) => <BudgetRow key={`${category.id}-${store.budgets[category.label] ?? 0}`} category={category} amount={store.budgets[category.label] ?? 0} spent={categorySpending[category.label] ?? 0} hidden={store.isPrivacyMode} onSave={(amount) => { store.setBudget(category.label, amount); setNotice({ message: 'Limite atualizado.' }); }} />)}</section>
            </div>
          )}

          {view === 'goals' && (
            <div className="view-stack">
              <section className="goal-hero"><div><h2>Planos que saem do papel.</h2><p>Crie metas e atualize o progresso sempre que guardar um valor.</p></div><Flag size={42} /></section>
              <GlassCard
                key={`goal-form-${store.theme}`}
                blur={6}
                tint={0.78}
                optics={{ borderAlpha: 0.1, borderColor: '#ffffff', outlineAlpha: 0.06, saturation: 1.1, dark: { tintColor: '#12181b', tint: 0.84, borderAlpha: 0.12 } }}
                className="surreal-glass-panel"
              >
                <form className="goal-form" onSubmit={addGoal}>
                  <label className="field">
                    <span>Nome da meta</span>
                    <input
                      value={goalName}
                      onChange={(event) => setGoalName(event.target.value)}
                      placeholder="Ex.: viagem, reserva, notebook"
                    />
                  </label>
                  <label className="field">
                    <span>Valor desejado</span>
                    <div className="money-input"><span>R$</span><input inputMode="decimal" value={goalTarget} onChange={(event) => setGoalTarget(event.target.value)} placeholder="0,00" /></div>
                  </label>
                  <GlassButton
                    material="tinted"
                    size="md"
                    type="submit"
                    disabled={!goalName.trim() || parseMoneyInput(goalTarget) <= 0}
                    className="bg-[#0a6e59] text-white dark:bg-[#14b88a] dark:text-[#041a13]"
                    icon={<Plus size={16} />}
                    iconPosition="start"
                  >
                    Criar meta
                  </GlassButton>
                </form>
              </GlassCard>
              {store.goals.length === 0 ? <GlassCard key={`goal-empty-${store.theme}`} blur={6} tint={0.78} optics={{ borderAlpha: 0.1, borderColor: '#ffffff', outlineAlpha: 0.06, saturation: 1.1, dark: { tintColor: '#12181b', tint: 0.84, borderAlpha: 0.12 } }} className="surreal-glass-panel"><EmptyState icon={<Target size={22} />} title="Nenhuma meta ainda" text="Defina um objetivo acima para acompanhar seus aportes mês a mês." /></GlassCard> : <section className="goals-grid">{store.goals.map((goal) => <GoalCard key={goal.id} goal={goal} hidden={store.isPrivacyMode} onUpdate={(changes, msg) => { store.updateGoal(goal.id, changes); setNotice({ message: msg ?? 'Meta atualizada.' }); }} onDelete={() => window.confirm(`Excluir a meta “${goal.name}”?`) && store.deleteGoal(goal.id)} />)}</section>}
            </div>
          )}

          {view === 'wealth' && <WealthView hidden={store.isPrivacyMode} />}
          </div>
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Navegação no celular">{navItems.map((item) => <button key={item.id} aria-current={view === item.id ? 'page' : undefined} className={view === item.id ? 'is-active' : ''} onClick={() => setView(item.id)}>{item.icon}<span>{item.id === 'assistant' ? 'IQ' : item.id === 'overview' ? 'Início' : item.id === 'transactions' ? 'Extrato' : item.id === 'budgets' ? 'Limites' : item.label}</span></button>)}</nav>
      <GlassButton
        material="tinted"
        size="md"
        className="mobile-fab-glass bg-[#0a6e59] text-white dark:bg-[#10b981] dark:text-[#041a13]"
        icon={<Plus size={20} />}
        iconPosition="start"
        onClick={() => openNewTransaction()}
        aria-label="Novo lançamento"
      >
        Novo
      </GlassButton>

      {transactionModal && <TransactionForm initialType={initialType} initialDate={format(isSameMonth(store.currentDate, new Date()) ? new Date() : store.currentDate, 'yyyy-MM-dd')} onOpenCards={() => setSettingsSection('cards')} cards={store.cards} transaction={editingTransaction} seriesCount={editingSeriesAll.length} pendingSeriesCount={editingSeriesPending.length} onDeleteSeries={editingTransaction ? (mode) => deleteSeries(editingTransaction, mode) : undefined} onClose={() => { setTransactionModal(false); setEditingTransaction(null); }} onCreate={createTransaction} onUpdate={(id, changes) => { store.updateTransaction(id, changes); setNotice({ message: 'Lançamento atualizado.' }); }} />}
      {importOpen && <Suspense fallback={<div className="toast" role="status">Abrindo importação…</div>}><ImportPanel onClose={() => setImportOpen(false)} onImported={() => { setImportOpen(false); setView('transactions'); clearFilters(); }} /></Suspense>}
      {settingsSection && <SettingsPanel initialSection={settingsSection} onClose={() => setSettingsSection(null)} onOpenImporter={() => { setSettingsSection(null); setImportOpen(true); }} onOpenVersions={() => { setSettingsSection(null); setVersionsOpen(true); }} />}
      {versionsOpen && <VersionsPanel onClose={() => setVersionsOpen(false)} onNotice={(message) => setNotice({ message })} />}
      {accountOpen && <AccountPanel onClose={() => { setAccountOpen(false); const url = new URL(window.location.href); url.searchParams.delete('account'); window.history.replaceState(null, '', url); }} />}
      {notice && <div className="toast" role="status"><span className="toast-icon"><Check size={17} /></span><span>{notice.message}</span>{notice.extraLabel && notice.onExtra && <button className="toast-extra" onClick={notice.onExtra}>{notice.extraLabel}</button>}{notice.undo && <button onClick={() => { notice.undo?.(); setNotice({ message: 'Ação desfeita.' }); }}>Desfazer</button>}<button className="toast-close" aria-label="Fechar aviso" onClick={() => setNotice(null)}><X size={17} /></button></div>}
    </div>
  );
}
