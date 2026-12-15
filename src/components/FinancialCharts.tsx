import { useState } from 'react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { ArrowDownLeft, ArrowUpRight, ChartNoAxesCombined, EyeOff } from 'lucide-react';
import { categoryDistribution, monthlyHistory } from '../lib/analytics';
import { formatCurrency } from '../lib/finance';
import { getCategoryColor } from '../constants/categories';
import { useStore } from '../store/useStore';
import type { Transaction } from '../types';
import { GlassCard, type GlassOptics } from '@/components/liquid-glass';

const CHART_GLASS_OPTICS: GlassOptics = {
  borderAlpha: 0.1,
  borderColor: '#ffffff',
  outlineAlpha: 0.06,
  saturation: 1.1,
  dark: {
    tintColor: '#12181b',
    tint: 0.84,
    borderAlpha: 0.12,
    outlineAlpha: 0.08,
  },
};

const fallbackPalette = ['#10b981', '#6366f1', '#f59e0b', '#ec4899', '#3b82f6', '#94a3b8'];

export function FinancialCharts({ transactions, selectedTransactions, month, hidden, onCategory }: {
  transactions: Transaction[];
  selectedTransactions: Transaction[];
  month: Date;
  hidden: boolean;
  onCategory: (label: string) => void;
}) {
  const theme = useStore((state) => state.theme);
  const history = monthlyHistory(transactions, month);
  const [selection, setSelection] = useState<string | null>(null);
  const [hoveredSegment, setHoveredSegment] = useState<number | null>(null);
  const active = history.find((item) => item.key === selection) ?? history[5];
  const activeNet = active.income - active.expenses;

  const categories = categoryDistribution(selectedTransactions);
  const total = categories.reduce((sum, item) => sum + item.value, 0);
  const maximum = Math.max(1, ...history.flatMap((item) => [item.income, item.expenses]));

  const visible = categories.slice(0, 5);
  const remaining = categories.slice(5).reduce((sum, item) => sum + item.value, 0);
  const segments = [
    ...visible.map((item, idx) => ({
      ...item,
      color: getCategoryColor(item.label) || fallbackPalette[idx],
      clickable: true,
    })),
    ...(remaining > 0
      ? [{ label: 'Demais categorias', value: remaining, share: remaining / total, color: '#8b9bb0', clickable: false }]
      : []),
  ];

  const radius = 74;
  const circumference = 2 * Math.PI * radius;
  const gapPx = segments.length > 1 ? 3.5 : 0;
  let cumulativeShare = 0;
  const ringArcs = segments.map((segment, index) => {
    const rawLen = segment.share * circumference;
    const visibleLen = Math.max(2, rawLen - gapPx);
    const dashOffset = -cumulativeShare * circumference;
    cumulativeShare += segment.share;
    return { ...segment, index, visibleLen, dashOffset };
  });

  const focusedSegment = hoveredSegment !== null ? segments[hoveredSegment] : null;

  return (
    <section className="financial-charts" aria-label="Análises financeiras">
      <GlassCard key={`history-${theme}`} blur={6} tint={0.78} optics={CHART_GLASS_OPTICS} className="surreal-glass-panel history-chart">
        <header className="panel__header">
          <div>
            <h2>Evolução de 6 meses</h2>
            <p>Entradas e saídas confirmadas por mês</p>
          </div>
          <span className="chart-header-badge"><ChartNoAxesCombined size={19} /></span>
        </header>
        {hidden ? (
          <div className="chart-placeholder"><EyeOff size={20} /> Gráfico oculto no modo privacidade</div>
        ) : (
          <>
            <div className="history-summary" aria-live="polite">
              <span className="history-summary__month">
                {format(active.date, 'MMMM yyyy', { locale: ptBR })}
                {active.count === 0 ? ' · sem registros' : ''}
              </span>
              <div className="history-summary__metrics">
                <span className="metric-chip is-income"><ArrowDownLeft size={14} />{formatCurrency(active.income)}</span>
                <span className="metric-chip is-expense"><ArrowUpRight size={14} />{formatCurrency(active.expenses)}</span>
                <span className={`metric-chip ${activeNet >= 0 ? 'is-net-pos' : 'is-net-neg'}`}>
                  {activeNet >= 0 ? '+' : '−'}{formatCurrency(Math.abs(activeNet))}
                </span>
              </div>
            </div>
            <div className="monthly-bars" role="group" aria-label="Selecione um mês para ver os valores">
              {history.map((item) => (
                <button
                  key={item.key}
                  aria-pressed={active.key === item.key}
                  onClick={() => setSelection(item.key)}
                  aria-label={`${format(item.date, 'MMMM yyyy', { locale: ptBR })}: entradas ${formatCurrency(item.income)}, saídas ${formatCurrency(item.expenses)}`}
                >
                  <span className="bar-pair">
                    <i className="bar-income" style={{ height: `${Math.max(item.income > 0 ? 5 : 1.5, (item.income / maximum) * 100)}%` }} />
                    <i className="bar-expense" style={{ height: `${Math.max(item.expenses > 0 ? 5 : 1.5, (item.expenses / maximum) * 100)}%` }} />
                  </span>
                  <span>{format(item.date, 'MMM', { locale: ptBR })}</span>
                </button>
              ))}
            </div>
            <div className="chart-legend">
              <span><i className="legend-income" /> Entradas</span>
              <span><i className="legend-expense" /> Saídas</span>
              <small>Toque em um mês para explorar</small>
            </div>
          </>
        )}
      </GlassCard>

      <GlassCard key={`dist-${theme}`} blur={6} tint={0.78} optics={CHART_GLASS_OPTICS} className="surreal-glass-panel distribution-chart">
        <header className="panel__header">
          <div>
            <h2>Para onde foi seu dinheiro</h2>
            <p>Despesas pagas e pendentes do mês</p>
          </div>
        </header>
        {hidden ? (
          <div className="chart-placeholder"><EyeOff size={20} /> Distribuição oculta</div>
        ) : total > 0 ? (
          <div className="distribution-body">
            <div className="expense-ring-wrap">
              <svg
                className="expense-ring-svg"
                viewBox="0 0 200 200"
                role="img"
                aria-label={`Total de despesas: ${formatCurrency(total)}. Detalhamento por categoria ao lado.`}
              >
                <circle cx="100" cy="100" r={radius} fill="none" stroke="var(--surface-soft)" strokeWidth="20" />
                <g transform="rotate(-90 100 100)">
                  {ringArcs.map((arc) => {
                    const isHovered = hoveredSegment === arc.index;
                    const isDimmed = hoveredSegment !== null && !isHovered;
                    return (
                      <circle
                        key={arc.label}
                        className={`expense-ring-arc ${arc.clickable ? 'is-clickable' : ''}`}
                        cx="100"
                        cy="100"
                        r={radius}
                        fill="none"
                        stroke={arc.color}
                        strokeWidth={isHovered ? 25 : 20}
                        strokeDasharray={`${arc.visibleLen} ${circumference}`}
                        strokeDashoffset={arc.dashOffset}
                        strokeLinecap="butt"
                        style={{ opacity: isDimmed ? 0.38 : 1 }}
                        onMouseEnter={() => setHoveredSegment(arc.index)}
                        onMouseLeave={() => setHoveredSegment(null)}
                        onClick={() => arc.clickable && onCategory(arc.label)}
                      />
                    );
                  })}
                </g>
              </svg>
              <div className="expense-ring-center" aria-live="polite">
                <small>{focusedSegment ? focusedSegment.label : 'Total do mês'}</small>
                <strong>{formatCurrency(focusedSegment ? focusedSegment.value : total)}</strong>
                <span>
                  {focusedSegment
                    ? `${Math.round(focusedSegment.share * 100)}% dos gastos`
                    : `${categories.length} ${categories.length === 1 ? 'categoria' : 'categorias'}`}
                </span>
              </div>
            </div>

            <div className="distribution-legend">
              {segments.map((item, index) => {
                const isActive = hoveredSegment === index;
                return item.clickable ? (
                  <button
                    key={item.label}
                    className={isActive ? 'is-hovered' : ''}
                    onMouseEnter={() => setHoveredSegment(index)}
                    onMouseLeave={() => setHoveredSegment(null)}
                    onFocus={() => setHoveredSegment(index)}
                    onBlur={() => setHoveredSegment(null)}
                    onClick={() => onCategory(item.label)}
                  >
                    <i style={{ background: item.color }} />
                    <span>{item.label}<small>{formatCurrency(item.value)}</small></span>
                    <b>{Math.round(item.share * 100)}%</b>
                  </button>
                ) : (
                  <div
                    key={item.label}
                    className={isActive ? 'is-hovered' : ''}
                    onMouseEnter={() => setHoveredSegment(index)}
                    onMouseLeave={() => setHoveredSegment(null)}
                  >
                    <i style={{ background: item.color }} />
                    <span>{item.label}<small>{formatCurrency(item.value)}</small></span>
                    <b>{Math.round(item.share * 100)}%</b>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="chart-placeholder">
            <ChartNoAxesCombined size={28} />
            <span>Registre uma despesa para descobrir seus maiores gastos.</span>
          </div>
        )}
      </GlassCard>
    </section>
  );
}
