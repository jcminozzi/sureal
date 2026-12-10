import { format, isSameMonth, parseISO, startOfDay } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, BadgeCheck, CalendarClock, Check, ChevronRight, CreditCard, EyeOff, FileUp, Gauge, Plus, TrendingDown, TrendingUp, Wallet, Wifi } from 'lucide-react';
import { summarizeCardInvoices } from '../lib/cards';
import { calculateSummary, formatCurrency, getCategorySpending } from '../lib/finance';
import { getDailyCashFlow, getUpcomingTransactions } from '../lib/dashboard';
import { useStore } from '../store/useStore';
import type { Transaction, TransactionType } from '../types';
import { CategoryIcon } from './CategoryIcon';
import { FinancialCharts } from './FinancialCharts';
import { GlassActionButton, GlassCard, type GlassOptics } from '@/components/liquid-glass';

const SMOKED_CARD_OPTICS: GlassOptics = {
  borderAlpha: 0.12,
  borderColor: '#ffffff',
  outlineAlpha: 0.08,
  saturation: 1.15,
};

function Empty({ title, text }: { title: string; text: string }) {
  return <div className="empty-state"><span className="empty-state__icon"><Wallet size={24} strokeWidth={1.6} /></span><h3>{title}</h3><p>{text}</p></div>;
}

function buildSmoothSvgPath(coords: Array<{ x: number; y: number }>): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0].x},${coords[0].y}`;
  let path = `M ${coords[0].x.toFixed(2)},${coords[0].y.toFixed(2)}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[i - 1] ?? coords[i];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[i + 2] ?? p2;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = Math.max(8, Math.min(114, p1.y + (p2.y - p0.y) / 6));
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = Math.max(8, Math.min(114, p2.y - (p3.y - p1.y) / 6));
    path += ` C ${cp1x.toFixed(2)},${cp1y.toFixed(2)} ${cp2x.toFixed(2)},${cp2y.toFixed(2)} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`;
  }
  return path;
}

function CashFlowChart({ transactions, month, hidden }: { transactions: Transaction[]; month: Date; hidden: boolean }) {
  const values = getDailyCashFlow(transactions, month);
  const rawMax = Math.max(0, ...values);
  const rawMin = Math.min(0, ...values);
  const span = Math.max(1, rawMax - rawMin);
  const toY = (value: number) => 104 - ((value - rawMin) / span) * 84;
  const coords = values.map((value, index) => ({
    x: (index / (values.length - 1)) * 600,
    y: toY(value),
  }));
  const curvePath = buildSmoothSvgPath(coords);
  const areaPath = `${curvePath} L 600,120 L 0,120 Z`;
  const finalValue = values[values.length - 1] ?? 0;
  const strokeColor = finalValue < 0 ? '#ff8b94' : '#5ef2c6';
  const gradientId = finalValue < 0 ? 'cash-fill-negative' : 'cash-fill-positive';
  const zeroY = toY(0);

  const now = new Date();
  const activeDotIndex = isSameMonth(month, now)
    ? Math.min(values.length - 1, now.getDate())
    : values.length - 1;
  const activeCoord = coords[activeDotIndex] ?? coords[coords.length - 1];

  if (hidden) return <div className="chart-placeholder"><EyeOff size={19} /> Evolução oculta no modo privacidade</div>;
  if (!transactions.some((item) => item.status === 'paid')) return <div className="chart-placeholder"><Wallet size={23} /><span>A evolução aparece com seus primeiros registros.</span></div>;

  return (
    <div className="cash-chart">
      <div className="cash-chart__canvas">
        <svg viewBox="0 0 600 120" preserveAspectRatio="none" role="img" aria-label="Evolução acumulada de entradas menos saídas pagas no mês, começando em zero.">
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity=".30" />
              <stop offset="88%" stopColor={strokeColor} stopOpacity=".02" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
            </linearGradient>
          </defs>
          {[24, 64, 104].map((y) => <line key={y} x1="0" x2="600" y1={y} y2={y} stroke="currentColor" strokeOpacity=".08" />)}
          {rawMin < 0 && rawMax > 0 && <line x1="0" x2="600" y1={zeroY} y2={zeroY} stroke="#ffffff" strokeOpacity=".28" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
          <path d={areaPath} fill={`url(#${gradientId})`} />
          <path className="cash-curve" d={curvePath} fill="none" stroke={strokeColor} strokeWidth="2.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" pathLength="1" />
        </svg>
        {activeCoord && (
          <div
            className="cash-chart__pin"
            style={{
              left: `${(activeCoord.x / 600) * 100}%`,
              top: `${(activeCoord.y / 120) * 100}%`,
              '--pin-color': strokeColor,
            } as React.CSSProperties}
            aria-hidden="true"
          />
        )}
      </div>
      <div className="cash-chart__axis">
        <span>01 {format(month, 'MMM', { locale: ptBR })}</span>
        <span>15 {format(month, 'MMM', { locale: ptBR })}</span>
        <span>{values.length - 1} {format(month, 'MMM', { locale: ptBR })}</span>
      </div>
    </div>
  );
}

export interface NavigateTransactionsOptions {
  type?: 'all' | 'income' | 'expense';
  status?: 'all' | 'paid' | 'pending';
  allMonths?: boolean;
  category?: string;
  cardId?: string;
}

export function Dashboard({ transactions, onNew, onImport, onCards, onBudget, onTransactions, onPayInvoice, onEdit, renderTransaction }: {
  transactions: Transaction[];
  onNew: (type?: TransactionType) => void;
  onImport: () => void;
  onCards: () => void;
  onBudget: () => void;
  onTransactions: (options?: NavigateTransactionsOptions) => void;
  onPayInvoice: (cardName: string, transactionIds: string[]) => void;
  onEdit: (transaction: Transaction) => void;
  renderTransaction: (transaction: Transaction) => React.ReactNode;
}) {
  const store = useStore(); const hidden = store.isPrivacyMode;
  const summary = calculateSummary(transactions); const spending = getCategorySpending(transactions);
  const categories = Object.entries(spending).sort((a, b) => b[1] - a[1]);
  const today = startOfDay(new Date()); const upcoming = getUpcomingTransactions(store.transactions, today);
  const overdue = upcoming.filter((item) => parseISO(item.date) < today).length;
  const budget = Object.values(store.budgets).reduce((sum, value) => sum + value, 0);
  const spent = Object.keys(store.budgets).reduce((sum, category) => sum + (spending[category] ?? 0), 0);
  const cardInvoices = summarizeCardInvoices(store.cards, store.transactions, store.currentDate, today);
  const savingsRate = summary.income > 0 ? Math.round(((summary.income - summary.expenses) / summary.income) * 100) : null;
  const money = (value: number) => formatCurrency(value, hidden);

  return (
    <div className="view-stack">
      {(!store.transactions.some((item) => item.type === 'income') || !store.transactions.some((item) => item.type === 'expense') || budget === 0) && (
        <section className="surreal-setup-list" aria-label="Primeiros passos">
          <button type="button" className="surreal-setup-item" onClick={() => onNew('income')}>
            <span className="surreal-setup-step">{store.transactions.some((item) => item.type === 'income') ? '✓' : '1'}</span>
            <span><strong>Registre sua renda</strong><small>O ponto de partida para planejar seu mês.</small></span>
          </button>
          <button type="button" className="surreal-setup-item" onClick={() => onNew('expense')}>
            <span className="surreal-setup-step">{store.transactions.some((item) => item.type === 'expense') ? '✓' : '2'}</span>
            <span><strong>Adicione suas contas</strong><small>Enxergue o que já está comprometido.</small></span>
          </button>
          <button type="button" className="surreal-setup-item" onClick={onBudget}>
            <span className="surreal-setup-step">{budget > 0 ? '✓' : '3'}</span>
            <span><strong>Escolha seus limites</strong><small>Decida quanto quer gastar em cada categoria.</small></span>
          </button>
        </section>
      )}
      {store.transactions.length === 0 && (
        <GlassCard blur={5} tint={0.72} optics={SMOKED_CARD_OPTICS} className="surreal-glass-banner">
          <span className="start-banner__icon"><Wallet size={22} /></span>
          <div><h2>Seu primeiro passo começa aqui.</h2><p>Importe um extrato ou registre uma entrada ou saída.</p></div>
          <GlassActionButton
            material="tinted"
            size="md"
            resetAfter={700}
            className="bg-[#0a6e59] text-white dark:bg-[#14b88a] dark:text-[#041a13]"
            icon={<FileUp size={15} />}
            pendingLabel="Abrindo"
            successLabel="Pronto"
            onAction={() => onImport()}
          >
            Importar extrato
          </GlassActionButton>
        </GlassCard>
      )}

      <section className="overview-top" aria-label="Resumo financeiro">
        <article className="balance-card">
          <div className="balance-card__heading">
            <span>Resultado do mês</span>
            <div className="balance-card__badges">
              {!hidden && transactions.length > 0 && (
                <span className={`balance-trend-pill ${summary.balance < 0 ? 'is-negative' : ''}`}>
                  {summary.balance < 0 ? <TrendingDown size={13} /> : <TrendingUp size={13} />}
                  {summary.balance < 0 ? 'Atenção ao caixa' : 'Saldo positivo'}
                </span>
              )}
              <span className="balance-period-glass">
                {format(store.currentDate, 'MMM yyyy', { locale: ptBR })}
              </span>
            </div>
          </div>
          <strong className="balance-value" key={`${summary.balance}-${hidden}`}>{money(summary.balance)}</strong>
          <p>Entradas recebidas menos saídas pagas</p>
          <CashFlowChart transactions={transactions} month={store.currentDate} hidden={hidden} />
          <footer>
            <span>Resultado previsto <strong>{money(summary.projectedBalance)}</strong></span>
            <span>
              Saúde do mês
              <strong>
                {!hidden && savingsRate !== null
                  ? (savingsRate >= 0 ? `${savingsRate}% da renda livre` : 'Acima da renda recebida')
                  : 'Inclui valores pendentes'}
              </strong>
            </span>
          </footer>
        </article>

        <GlassCard blur={6} tint={0.76} optics={SMOKED_CARD_OPTICS} className="month-activity surreal-glass-panel">
          <header className="panel__header"><h2>Movimentações do mês</h2></header>
          {[
            { label: 'Entradas recebidas', amount: summary.income, helper: summary.receivable ? `${money(summary.receivable)} a receber` : 'Recebimentos confirmados', icon: <ArrowDownLeft size={20} />, tone: 'income', options: { type: 'income' as const, status: 'all' as const } },
            { label: 'Saídas pagas', amount: summary.expenses, helper: 'Pagamentos confirmados', icon: <ArrowUpRight size={20} />, tone: 'expense', options: { type: 'expense' as const, status: 'paid' as const } },
            { label: 'Ainda a pagar', amount: summary.payable, helper: 'Despesas pendentes no mês', icon: <CalendarClock size={20} />, tone: 'pending', options: { type: 'expense' as const, status: 'pending' as const } },
          ].map((item) => (
            <button className="activity-row" key={item.label} onClick={() => onTransactions(item.options)}>
              <span className={`activity-icon is-${item.tone}`}>{item.icon}</span>
              <span><small>{item.label}</small><strong>{money(item.amount)}</strong><em>{item.helper}</em></span>
              <ChevronRight size={16} />
            </button>
          ))}
        </GlassCard>
      </section>

      <div className="surreal-quick-actions" aria-label="Ações rápidas">
        <button type="button" className="surreal-quick-tile" onClick={() => onNew('expense')}>
          <span className="surreal-quick-tile__left"><span className="surreal-quick-tile__icon"><Plus size={17} /></span>Registrar despesa</span>
          <ChevronRight size={15} />
        </button>
        <button type="button" className="surreal-quick-tile" onClick={() => onNew('income')}>
          <span className="surreal-quick-tile__left"><span className="surreal-quick-tile__icon"><ArrowDownLeft size={17} /></span>Registrar receita</span>
          <ChevronRight size={15} />
        </button>
        <button type="button" className="surreal-quick-tile" onClick={onImport}>
          <span className="surreal-quick-tile__left"><span className="surreal-quick-tile__icon"><FileUp size={17} /></span>Importar extrato</span>
          <ChevronRight size={15} />
        </button>
        <button type="button" className="surreal-quick-tile" onClick={onCards}>
          <span className="surreal-quick-tile__left"><span className="surreal-quick-tile__icon"><CreditCard size={17} /></span>Meus cartões</span>
          <ChevronRight size={15} />
        </button>
      </div>

      {cardInvoices.length > 0 && (
        <GlassCard blur={6} tint={0.76} optics={SMOKED_CARD_OPTICS} className="surreal-glass-panel card-invoices-panel" aria-label="Faturas dos cartões">
          <header className="panel__header panel__header--wrap">
            <div>
              <span className="eyebrow">Carteira e ciclo de crédito</span>
              <h2>Faturas de {format(store.currentDate, 'MMMM', { locale: ptBR })}</h2>
              <p>Acompanhe gastos, limites comprometidos e confirme o pagamento da fatura em um toque.</p>
            </div>
            <button className="text-button" onClick={onCards}>Gerenciar cartões <ArrowRight size={15} /></button>
          </header>
          <div className="card-invoices-grid">
            {cardInvoices.map((invoice) => {
              const cardColor = invoice.card.accentColor ?? '#183b34';
              return (
                <article
                  className={`invoice-card is-${invoice.status}`}
                  key={invoice.card.id}
                  style={{ '--card-accent': cardColor } as React.CSSProperties}
                >
                  <div className="invoice-visual">
                    <div className="invoice-visual__top">
                      <span className="invoice-chip" aria-hidden="true"><i /></span>
                      <span className={`invoice-badge is-${invoice.status}`}>
                        {invoice.status === 'paid'
                          ? <><BadgeCheck size={13} /> Paga</>
                          : invoice.status === 'overdue'
                            ? 'Vencida'
                            : invoice.status === 'open'
                              ? 'Em aberto'
                              : 'Sem gastos'}
                      </span>
                    </div>
                    <div className="invoice-visual__bottom">
                      <div>
                        <strong>{invoice.card.bankName}</strong>
                        <small>Fecha dia {invoice.card.closingDay ?? '—'} · vence dia {invoice.card.dueDay}</small>
                      </div>
                      <Wifi size={16} className="invoice-nfc" aria-hidden="true" />
                    </div>
                  </div>

                  <div className="invoice-card__body">
                    <div className="invoice-card__amounts">
                      <div>
                        <small>Total no mês</small>
                        <strong>{money(invoice.total)}</strong>
                      </div>
                      {invoice.pendingTotal > 0 && (
                        <div>
                          <small>Em aberto</small>
                          <strong className="is-pending">{money(invoice.pendingTotal)}</strong>
                        </div>
                      )}
                    </div>
                    {invoice.card.creditLimit && invoice.limitUsagePercent !== null && (
                      <div className="invoice-card__limit">
                        <div>
                          <span>Limite usado: {money(invoice.committedTotal)} de {money(invoice.card.creditLimit)}</span>
                          <strong>{invoice.limitUsagePercent}%</strong>
                        </div>
                        <div className="progress-track">
                          <span
                            style={{
                              width: `${Math.min(100, invoice.limitUsagePercent)}%`,
                              background: invoice.limitUsagePercent > 90 ? 'var(--expense)' : cardColor,
                            }}
                          />
                        </div>
                      </div>
                    )}
                    <footer className="invoice-card__actions">
                      <button className="text-button" onClick={() => onTransactions({ cardId: invoice.card.id })}>
                        Ver {invoice.transactionCount} {invoice.transactionCount === 1 ? 'lançamento' : 'lançamentos'}
                      </button>
                      {invoice.pendingExpenseIds.length > 0 && (
                        <button className="button button--small button--pay-invoice" onClick={() => onPayInvoice(invoice.card.bankName, invoice.pendingExpenseIds)}>
                          <Check size={14} /> Pagar fatura
                        </button>
                      )}
                    </footer>
                  </div>
                </article>
              );
            })}
          </div>
        </GlassCard>
      )}

      <FinancialCharts transactions={store.transactions} selectedTransactions={transactions} month={store.currentDate} hidden={hidden} onCategory={(label) => onTransactions({ type: 'expense', category: label })} />

      <section className="dashboard-grid">
        <article className="panel panel--wide">
          <header className="panel__header">
            <div><h2>Últimos lançamentos</h2><p>Atividade do mês selecionado</p></div>
            <button className="text-button" onClick={() => onTransactions()}>Ver todos <ArrowRight size={15} /></button>
          </header>
          {transactions.length ? (
            <div className="transaction-list transaction-list--compact">
              {[...transactions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5).map(renderTransaction)}
            </div>
          ) : (
            <>
              <Empty title="Tudo começa com um registro" text="Adicione seu salário, uma compra ou uma conta a pagar." />
              <div className="flex justify-center">
                <GlassActionButton
                  material="tinted"
                  size="md"
                  resetAfter={650}
                  className="bg-[#0a6e59] text-white dark:bg-[#10b981] dark:text-[#041a13]"
                  icon={<Plus size={16} />}
                  onAction={() => onNew()}
                >
                  Criar lançamento
                </GlassActionButton>
              </div>
            </>
          )}
        </article>

        <article className="panel pending-panel">
          <header className="panel__header">
            <div><h2>Próximos compromissos</h2><p>Atrasados e próximos 30 dias, a partir de hoje</p></div>
            <CalendarClock size={20} />
          </header>
          {overdue > 0 && <div className="overdue-banner">{overdue} {overdue === 1 ? 'lançamento atrasado' : 'lançamentos atrasados'}</div>}
          {upcoming.length ? (
            <div className="pending-list">
              {upcoming.slice(0, 4).map((item) => (
                <button key={item.id} onClick={() => onEdit(item)}>
                  <span className="due-date">
                    <strong>{format(parseISO(item.date), 'dd')}</strong>
                    <small>{format(parseISO(item.date), 'MMM', { locale: ptBR })}</small>
                  </span>
                  <div>
                    <strong>{item.description}</strong>
                    <small className={parseISO(item.date) < today ? 'overdue-text' : ''}>
                      {parseISO(item.date) < today ? 'Atrasado' : format(parseISO(item.date), 'dd MMM', { locale: ptBR })} · {item.type === 'income' ? 'A receber' : 'A pagar'}
                    </small>
                  </div>
                  <b>{money(item.amount)}</b>
                </button>
              ))}
              <button className="text-button upcoming-all" onClick={() => onTransactions({ status: 'pending', allMonths: true })}>
                Ver todas as pendências <ArrowRight size={15} />
              </button>
            </div>
          ) : (
            <Empty title="Nenhum compromisso por aqui" text="Contas pendentes aparecem aqui, mesmo quando são de outro mês." />
          )}
        </article>
      </section>

      <section className="dashboard-grid">
        <article className="panel">
          <header className="panel__header">
            <div><h2>Gastos por categoria</h2><p>Despesas pagas e pendentes</p></div>
            <span className="panel-total">{money(summary.expenses + summary.payable)}</span>
          </header>
          {categories.length ? (
            <div className="category-chart">
              {categories.slice(0, 5).map(([label, value]) => (
                <button className="category-line" key={label} onClick={() => onTransactions({ type: 'expense', category: label })}>
                  <span className="category-chart__label">
                    <span><span className="category-mini-badge"><CategoryIcon label={label} size={15} tinted /></span>{label}</span>
                    <strong>{money(value)}</strong>
                  </span>
                  <span className="progress-track">
                    <span style={{ width: `${Math.min(100, (value / (summary.expenses + summary.payable || 1)) * 100)}%` }} />
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <Empty title="Veja para onde vai seu dinheiro" text="Seus gastos serão agrupados automaticamente por categoria." />
          )}
        </article>

        <article className="panel plan-card">
          <span className="plan-icon"><Gauge size={24} /></span>
          <h2>{budget > 0 ? 'Acompanhe seu orçamento' : 'Dê um limite aos seus gastos'}</h2>
          <p>{budget > 0 ? `${money(spent)} de ${money(budget)} comprometidos nas categorias com limite.` : 'Escolha quanto gastar por categoria e acompanhe o mês com mais clareza.'}</p>
          {budget > 0 && <div className="progress-track"><span style={{ width: `${Math.min(100, (spent / budget) * 100)}%` }} /></div>}
          <button className="button button--secondary" onClick={onBudget}>{budget > 0 ? 'Ver orçamento' : 'Definir orçamento'}<ArrowRight size={16} /></button>
        </article>
      </section>
    </div>
  );
}
