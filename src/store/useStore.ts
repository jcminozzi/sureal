import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { del, get, set as setIdb } from 'idb-keyval';
import { appendSnapshotCapped, createDataSnapshot } from '../lib/versions';
import type { BackupData, Budgets, Card, DataSnapshot, Goal, ImportRule, Investment, Loan, SnapshotOrigin, Theme, Transaction } from '../types';

const STORAGE_KEY = 'meusgastinhos-storage';

const resilientStorage = {
  async getItem(name: string): Promise<string | null> {
    try {
      return (await get<string>(name)) ?? window.localStorage.getItem(name);
    } catch {
      return window.localStorage.getItem(name);
    }
  },
  async setItem(name: string, value: string): Promise<void> {
    try {
      await setIdb(name, value);
      window.localStorage.removeItem(name);
    } catch {
      window.localStorage.setItem(name, value);
    }
  },
  async removeItem(name: string): Promise<void> {
    try {
      await del(name);
    } finally {
      window.localStorage.removeItem(name);
    }
  },
};

export interface AppState {
  transactions: Transaction[];
  cards: Card[];
  goals: Goal[];
  budgets: Budgets;
  investments: Investment[];
  loans: Loan[];
  importRules: ImportRule[];
  snapshots: DataSnapshot[];
  userName: string;
  theme: Theme;
  isPrivacyMode: boolean;
  currentDate: Date;
  hasHydrated: boolean;
  addTransactions: (transactions: Transaction[]) => void;
  deleteTransactions: (ids: string[]) => void;
  deleteTransaction: (id: string) => void;
  updateTransaction: (id: string, updates: Partial<Transaction>) => void;
  updateTransactions: (ids: string[], updates: Partial<Transaction>) => void;
  addCard: (card: Card) => void;
  updateCard: (id: string, updates: Partial<Card>) => void;
  deleteCard: (id: string) => void;
  addGoal: (goal: Goal) => void;
  deleteGoal: (id: string) => void;
  updateGoal: (id: string, updates: Partial<Goal>) => void;
  addInvestment: (investment: Investment) => void;
  updateInvestment: (id: string, updates: Partial<Investment>) => void;
  deleteInvestment: (id: string) => void;
  addLoanPlan: (loan: Loan, transactions: Transaction[]) => void;
  deleteLoan: (id: string) => void;
  addImportRule: (rule: ImportRule) => void;
  deleteImportRule: (id: string) => void;
  setBudget: (category: string, amount: number) => void;
  setUserName: (name: string) => void;
  setTheme: (theme: Theme) => void;
  setIsPrivacyMode: (hidden: boolean) => void;
  setCurrentDate: (date: Date | ((previous: Date) => Date)) => void;
  replaceFromBackup: (data: BackupData) => void;
  saveSnapshot: (label: string, origin?: SnapshotOrigin) => DataSnapshot;
  restoreSnapshot: (id: string) => boolean;
  deleteSnapshot: (id: string) => void;
  clearAllData: () => void;
  setHasHydrated: (hydrated: boolean) => void;
}

const normalizePersistedState = (persisted: unknown): Partial<AppState> => {
  const data = (persisted ?? {}) as Partial<AppState>;
  return {
    ...data,
    transactions: Array.isArray(data.transactions) ? data.transactions : [],
    cards: Array.isArray(data.cards) ? data.cards : [],
    goals: Array.isArray(data.goals) ? data.goals : [],
    budgets: data.budgets && typeof data.budgets === 'object' ? data.budgets : {},
    investments: Array.isArray(data.investments) ? data.investments : [],
    loans: Array.isArray(data.loans) ? data.loans : [],
    importRules: Array.isArray(data.importRules) ? data.importRules : [],
    snapshots: Array.isArray(data.snapshots) ? data.snapshots : [],
    userName: typeof data.userName === 'string' ? data.userName : '',
    theme: data.theme === 'dark' ? 'dark' : 'light',
    isPrivacyMode: Boolean(data.isPrivacyMode),
  };
};

export const useStore = create<AppState>()(
  persist(
    (set) => ({
      transactions: [],
      cards: [],
      goals: [],
      budgets: {},
      investments: [],
      loans: [],
      importRules: [],
      snapshots: [],
      userName: '',
      theme: 'light',
      isPrivacyMode: false,
      currentDate: new Date(),
      hasHydrated: false,
      addTransactions: (transactions) =>
        set((state) => ({ transactions: [...state.transactions, ...transactions] })),
      deleteTransactions: (ids) => set((state) => {
        const idSet = new Set(ids);
        return { transactions: state.transactions.filter((item) => !idSet.has(item.id)) };
      }),
      deleteTransaction: (id) =>
        set((state) => ({ transactions: state.transactions.filter((item) => item.id !== id) })),
      updateTransaction: (id, updates) =>
        set((state) => ({
          transactions: state.transactions.map((item) => (item.id === id ? { ...item, ...updates } : item)),
        })),
      updateTransactions: (ids, updates) =>
        set((state) => {
          const idSet = new Set(ids);
          return {
            transactions: state.transactions.map((item) => (idSet.has(item.id) ? { ...item, ...updates } : item)),
          };
        }),
      addCard: (card) => set((state) => ({ cards: [...state.cards, card] })),
      updateCard: (id, updates) =>
        set((state) => ({
          cards: state.cards.map((card) => (card.id === id ? { ...card, ...updates } : card)),
        })),
      deleteCard: (id) => set((state) => ({ cards: state.cards.filter((card) => card.id !== id) })),
      addGoal: (goal) => set((state) => ({ goals: [...state.goals, goal] })),
      deleteGoal: (id) => set((state) => ({ goals: state.goals.filter((goal) => goal.id !== id) })),
      updateGoal: (id, updates) =>
        set((state) => ({ goals: state.goals.map((goal) => (goal.id === id ? { ...goal, ...updates } : goal)) })),
      addInvestment: (investment) => set((state) => ({ investments: [...state.investments, investment] })),
      updateInvestment: (id, updates) => set((state) => ({
        investments: state.investments.map((investment) => investment.id === id ? { ...investment, ...updates } : investment),
      })),
      deleteInvestment: (id) => set((state) => ({ investments: state.investments.filter((investment) => investment.id !== id) })),
      addLoanPlan: (loan, transactions) => set((state) => ({
        loans: [...state.loans, loan],
        transactions: [...state.transactions, ...transactions],
      })),
      deleteLoan: (id) => set((state) => ({
        loans: state.loans.filter((loan) => loan.id !== id),
        transactions: state.transactions.filter((transaction) => transaction.loanId !== id),
      })),
      addImportRule: (rule) => set((state) => ({ importRules: [...state.importRules, rule] })),
      deleteImportRule: (id) => set((state) => ({ importRules: state.importRules.filter((rule) => rule.id !== id) })),
      setBudget: (category, amount) =>
        set((state) => {
          const budgets = { ...state.budgets };
          if (amount > 0) budgets[category] = amount;
          else delete budgets[category];
          return { budgets };
        }),
      setUserName: (userName) => set({ userName: userName.trim() }),
      setTheme: (theme) => set({ theme }),
      setIsPrivacyMode: (isPrivacyMode) => set({ isPrivacyMode }),
      setCurrentDate: (date) =>
        set((state) => ({ currentDate: typeof date === 'function' ? date(state.currentDate) : date })),
      replaceFromBackup: (data) =>
        set((state) => {
          const hasExistingData = state.transactions.length > 0 || state.cards.length > 0 || state.goals.length > 0;
          const snapshots = hasExistingData
            ? appendSnapshotCapped(state.snapshots, createDataSnapshot(state, 'Ponto automático antes da restauração', 'auto'))
            : state.snapshots;
          return {
            transactions: data.transactions,
            cards: data.cards,
            goals: data.goals,
            budgets: data.budgets,
            investments: data.investments,
            loans: data.loans,
            importRules: data.importRules,
            snapshots,
            userName: data.userName,
            theme: data.theme,
            isPrivacyMode: false,
            currentDate: new Date(),
          };
        }),
      saveSnapshot: (label, origin = 'manual') => {
        let created!: DataSnapshot;
        set((state) => {
          created = createDataSnapshot(state, label, origin);
          return { snapshots: appendSnapshotCapped(state.snapshots, created) };
        });
        return created;
      },
      restoreSnapshot: (id) => {
        let restored = false;
        set((state) => {
          const target = state.snapshots.find((item) => item.id === id);
          if (!target) return state;
          restored = true;
          const safety = createDataSnapshot(state, `Antes de voltar para “${target.label}”`, 'auto');
          return {
            transactions: target.data.transactions.map((item) => ({ ...item })),
            cards: target.data.cards.map((item) => ({ ...item })),
            goals: target.data.goals.map((item) => ({ ...item })),
            budgets: { ...target.data.budgets },
            investments: target.data.investments.map((item) => ({ ...item })),
            loans: target.data.loans.map((item) => ({ ...item, paymentTransactionIds: [...item.paymentTransactionIds] })),
            importRules: target.data.importRules.map((item) => ({ ...item })),
            snapshots: appendSnapshotCapped(state.snapshots, safety),
            userName: target.data.userName,
            theme: target.data.theme,
            isPrivacyMode: false,
            currentDate: new Date(),
          };
        });
        return restored;
      },
      deleteSnapshot: (id) =>
        set((state) => ({ snapshots: state.snapshots.filter((item) => item.id !== id) })),
      clearAllData: () =>
        set((state) => {
          const hasExistingData = state.transactions.length > 0 || state.cards.length > 0 || state.goals.length > 0;
          const snapshots = hasExistingData
            ? appendSnapshotCapped(state.snapshots, createDataSnapshot(state, 'Backup automático antes de limpar dados', 'auto'))
            : state.snapshots;
          return {
            transactions: [],
            cards: [],
            goals: [],
            budgets: {},
            investments: [],
            loans: [],
            importRules: [],
            snapshots,
            userName: '',
            isPrivacyMode: false,
            currentDate: new Date(),
          };
        }),
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
    }),
    {
      name: STORAGE_KEY,
      version: 5,
      storage: createJSONStorage(() => resilientStorage),
      migrate: (persistedState) => normalizePersistedState(persistedState),
      partialize: (state) => ({
        transactions: state.transactions,
        cards: state.cards,
        goals: state.goals,
        budgets: state.budgets,
        investments: state.investments,
        loans: state.loans,
        importRules: state.importRules,
        snapshots: state.snapshots,
        userName: state.userName,
        theme: state.theme,
        isPrivacyMode: state.isPrivacyMode,
      }),
      onRehydrateStorage: () => (state) => state?.setHasHydrated(true),
    },
  ),
);
