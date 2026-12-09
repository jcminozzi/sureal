import { addMonths, endOfMonth, isBefore, parseISO, startOfDay } from 'date-fns';
import { isTransactionInMonth, toDateInput } from './finance';
import type { Card, Transaction } from '../types';

export type CardInvoiceStatus = 'empty' | 'open' | 'overdue' | 'paid';

export interface CardInvoiceSummary {
  card: Card;
  total: number;
  paidTotal: number;
  pendingTotal: number;
  committedTotal: number;
  limitUsagePercent: number | null;
  availableLimit: number | null;
  dueDate: string;
  closingDate: string | null;
  status: CardInvoiceStatus;
  transactionCount: number;
  pendingExpenseIds: string[];
}

const clampDayInMonth = (monthDate: Date, rawDay: string | number | undefined, fallback: number): Date => {
  const parsed = Number(rawDay);
  const safeDay = Number.isFinite(parsed) && parsed >= 1 ? Math.min(31, Math.floor(parsed)) : fallback;
  const maxDay = endOfMonth(monthDate).getDate();
  return new Date(monthDate.getFullYear(), monthDate.getMonth(), Math.min(safeDay, maxDay), 12, 0, 0, 0);
};

/**
 * Computes the expected invoice due date (`YYYY-MM-DD`) for a card purchase made on `purchaseDateInput`.
 * Handles both same-month cycles (e.g., closes day 3, due day 10) and cross-month cycles (e.g., closes day 25, due day 5).
 */
export const suggestCardInvoiceDate = (purchaseDateInput: string, card: Card): string => {
  const purchaseDate = parseISO(`${purchaseDateInput.slice(0, 10)}T12:00:00.000`);
  if (Number.isNaN(purchaseDate.getTime())) return purchaseDateInput;

  const dueDay = Math.max(1, Math.min(31, Math.floor(Number(card.dueDay) || 10)));
  const rawClosing = Number(card.closingDay);
  const closingDay = Number.isFinite(rawClosing) && rawClosing >= 1
    ? Math.min(31, Math.floor(rawClosing))
    : Math.max(1, dueDay - 7);

  const purchaseDay = purchaseDate.getDate();
  let monthOffset = 0;

  if (closingDay < dueDay) {
    // Example: closes on the 3rd, due on the 10th.
    // Purchases on days 1-2 fall in this month's due date; day 3+ goes to next month.
    monthOffset = purchaseDay >= closingDay ? 1 : 0;
  } else {
    // Example: closes on the 25th, due on the 5th of the following month.
    // Purchases before the 25th are due next month (+1); on/after the 25th are due in two months (+2).
    monthOffset = purchaseDay >= closingDay ? 2 : 1;
  }

  const targetMonth = addMonths(new Date(purchaseDate.getFullYear(), purchaseDate.getMonth(), 1, 12), monthOffset);
  return toDateInput(clampDayInMonth(targetMonth, dueDay, 10));
};

export const summarizeCardInvoices = (
  cards: Card[],
  transactions: Transaction[],
  month: Date,
  todayDate: Date = new Date(),
): CardInvoiceSummary[] => {
  const today = startOfDay(todayDate);

  return cards.map((card) => {
    const cardAllTransactions = transactions.filter((item) => item.cardId === card.id);
    const monthItems = cardAllTransactions.filter((item) => isTransactionInMonth(item, month));

    let paidTotal = 0;
    let pendingTotal = 0;
    const pendingExpenseIds: string[] = [];

    for (const item of monthItems) {
      const signed = item.type === 'expense' ? item.amount : -item.amount;
      if (item.status === 'paid') {
        paidTotal += signed;
      } else {
        pendingTotal += signed;
        if (item.type === 'expense') pendingExpenseIds.push(item.id);
      }
    }

    const total = Math.max(0, Math.round((paidTotal + pendingTotal) * 100) / 100);
    paidTotal = Math.max(0, Math.round(paidTotal * 100) / 100);
    pendingTotal = Math.max(0, Math.round(pendingTotal * 100) / 100);

    // Total committed across all pending installments/charges on this card
    const committedRaw = cardAllTransactions.reduce((sum, item) => {
      if (item.status !== 'pending') return sum;
      return sum + (item.type === 'expense' ? item.amount : -item.amount);
    }, 0);
    const committedTotal = Math.max(0, Math.round(committedRaw * 100) / 100);

    const limit = typeof card.creditLimit === 'number' && card.creditLimit > 0 ? card.creditLimit : null;
    const limitUsagePercent = limit ? Math.round((committedTotal / limit) * 100) : null;
    const availableLimit = limit ? Math.round((limit - committedTotal) * 100) / 100 : null;

    const dueDateObj = clampDayInMonth(month, card.dueDay, 10);
    const dueDate = toDateInput(dueDateObj);
    const closingDate = card.closingDay !== undefined && card.closingDay !== ''
      ? toDateInput(clampDayInMonth(
        Number(card.closingDay) >= Number(card.dueDay) ? addMonths(month, -1) : month,
        card.closingDay,
        3,
      ))
      : null;

    let status: CardInvoiceStatus = 'empty';
    if (monthItems.length > 0 && total > 0) {
      if (pendingExpenseIds.length === 0 || pendingTotal === 0) {
        status = 'paid';
      } else if (isBefore(dueDateObj, today)) {
        status = 'overdue';
      } else {
        status = 'open';
      }
    } else if (monthItems.length > 0) {
      status = 'paid';
    }

    return {
      card,
      total,
      paidTotal,
      pendingTotal,
      committedTotal,
      limitUsagePercent,
      availableLimit,
      dueDate,
      closingDate,
      status,
      transactionCount: monthItems.length,
      pendingExpenseIds,
    };
  });
};
