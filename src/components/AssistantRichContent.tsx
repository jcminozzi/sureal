import { type ReactNode } from 'react';
import { BarChart3, Compass, GitCompareArrows, Lightbulb } from 'lucide-react';
import type { AssistantVisualCard } from '../lib/financialAssistant';

function maskCurrencyIfHidden(value: string, hidden: boolean): string {
  if (!hidden) return value;
  return value.replace(/R\$\s*[\d.,]+/g, 'R$ ••••');
}

function renderInline(line: string, hidden = false): ReactNode[] {
  const safeLine = maskCurrencyIfHidden(line, hidden);
  const tokens = safeLine.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return <strong key={idx}>{token.slice(2, -2)}</strong>;
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return <code key={idx} className="iq-inline-code">{token.slice(1, -1)}</code>;
    }
    if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      return <em key={idx}>{token.slice(1, -1)}</em>;
    }
    return token;
  });
}

const isTableRow = (line: string) => /^\|.*\|$/.test(line.trim());
const isTableDivider = (line: string) => /^\|[\s:-]+(\|[\s:-]+)+\|$/.test(line.trim());
const splitTableCells = (line: string) =>
  line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());

export function AssistantMarkdown({ content, hidden = false }: { content: string; hidden?: boolean }) {
  const lines = content.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const raw = lines[index];
    const trimmed = raw.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    // Markdown table
    if (isTableRow(trimmed) && index + 1 < lines.length && isTableDivider(lines[index + 1])) {
      const headers = splitTableCells(trimmed);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && isTableRow(lines[index])) {
        rows.push(splitTableCells(lines[index]));
        index += 1;
      }
      blocks.push(
        <div className="iq-md-table-wrap" key={`tbl-${index}`}>
          <table className="iq-md-table">
            <thead>
              <tr>{headers.map((h, i) => <th key={i}>{renderInline(h, hidden)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>{row.map((cell, cIdx) => <td key={cIdx}>{renderInline(cell, hidden)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push(<h4 className="iq-md-heading" key={`h-${index}`}>{renderInline(headingMatch[2], hidden)}</h4>);
      index += 1;
      continue;
    }

    // Blockquote / Callout
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) {
        quoteLines.push(lines[index].trim().replace(/^>\s?/, ''));
        index += 1;
      }
      blocks.push(
        <blockquote className="iq-md-callout" key={`q-${index}`}>
          {renderInline(quoteLines.join(' '), hidden)}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (index < lines.length && /^[-*•]\s+/.test(lines[index].trim())) {
        items.push(lines[index].trim().replace(/^[-*•]\s+/, ''));
        index += 1;
      }
      blocks.push(
        <ul className="iq-md-list" key={`ul-${index}`}>
          {items.map((item, i) => <li key={i}>{renderInline(item, hidden)}</li>)}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (index < lines.length && /^\d+[.)]\s+/.test(lines[index].trim())) {
        items.push(lines[index].trim().replace(/^\d+[.)]\s+/, ''));
        index += 1;
      }
      blocks.push(
        <ol className="iq-md-list iq-md-list--ordered" key={`ol-${index}`}>
          {items.map((item, i) => <li key={i}>{renderInline(item, hidden)}</li>)}
        </ol>,
      );
      continue;
    }

    // Standard paragraph
    const paragraphLines: string[] = [trimmed];
    index += 1;
    while (
      index < lines.length
      && lines[index].trim()
      && !/^(#{1,4}\s+|[-*•]\s+|\d+[.)]\s+|>|\|)/.test(lines[index].trim())
    ) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }
    blocks.push(<p className="iq-md-p" key={`p-${index}`}>{renderInline(paragraphLines.join(' '), hidden)}</p>);
  }

  return <div className="iq-rich-body">{blocks}</div>;
}

export function VisualInsightCard({ card, hidden = false }: { card: AssistantVisualCard; hidden?: boolean }) {
  const maxBar = Math.max(1, ...card.bars.map((bar) => bar.amount));
  const kindLabel = card.kind === 'comparison' ? 'Simulação comparativa' : card.kind === 'roadmap' ? 'Plano estruturado' : 'Raio-X visual';
  const KindIcon = card.kind === 'comparison' ? GitCompareArrows : card.kind === 'roadmap' ? Compass : BarChart3;

  return (
    <article className="iq-visual-card" aria-label={card.title}>
      <header className="iq-visual-card__header">
        <span className="iq-visual-card__icon" aria-hidden="true"><KindIcon size={16} /></span>
        <div>
          <small>{kindLabel}</small>
          <strong>{maskCurrencyIfHidden(card.title, hidden)}</strong>
          {card.subtitle && <p>{maskCurrencyIfHidden(card.subtitle, hidden)}</p>}
        </div>
      </header>

      {card.metrics.length > 0 && (
        <div className="iq-visual-metrics">
          {card.metrics.map((metric, idx) => (
            <div className={`iq-visual-metric is-${metric.tone}`} key={`${metric.label}-${idx}`}>
              <small>{metric.label}</small>
              <strong>{maskCurrencyIfHidden(metric.value, hidden)}</strong>
            </div>
          ))}
        </div>
      )}

      {card.bars.length > 0 && (
        <div className="iq-visual-bars">
          {card.bars.map((bar, idx) => (
            <div className="iq-visual-bar" key={`${bar.label}-${idx}`}>
              <div className="iq-visual-bar__label">
                <span>{bar.label}</span>
                <strong>{maskCurrencyIfHidden(bar.displayValue, hidden)}</strong>
              </div>
              <div className="progress-track">
                <span style={{ width: `${hidden ? 55 : Math.max(4, Math.min(100, (bar.amount / maxBar) * 100))}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}

      {card.takeaway && (
        <footer className="iq-visual-takeaway">
          <Lightbulb size={15} />
          <span>{maskCurrencyIfHidden(card.takeaway, hidden)}</span>
        </footer>
      )}
    </article>
  );
}
