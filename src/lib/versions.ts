import { calculateSummary } from './finance';
import type { BackupData, DataSnapshot, SnapshotOrigin } from '../types';

export const MAX_LOCAL_SNAPSHOTS = 20;

export interface AppReleaseEntry {
  version: string;
  tag: string;
  title: string;
  highlights: string[];
}

export const CURRENT_APP_VERSION = '6.0.0';

export const APP_RELEASES: AppReleaseEntry[] = [
  {
    version: '6.0.0',
    tag: 'v6.0.0',
    title: 'Checkup Visual Completo & Design Engineering',
    highlights: [
      'Sincronização nativa da classe .dark para GlassCard e GlassTabs (zero cards brancos ou abas sem contraste no modo escuro) e tempo de animação rápido (setGlassTempo quick)',
      'Corte de ruído visual: remoção de eyebrows repetitivos, onboarding unificado em faixa única, ícones contextuais nos estados vazios e raios concêntricos nos campos',
      'Correção de overflow horizontal em modais e mobile 390px, alinhamento vertical de selects, remoção de rótulo em inglês nos switches e adaptação clara do onboarding do surReal IQ',
    ],
  },
  {
    version: '5.9.1',
    tag: 'v5.9.1',
    title: 'Liquid Glass em Todos os Modais, Menu Lateral & Contraste Global',
    highlights: [
      'Todos os modais (Novo lançamento, Configurações, Versões, Minha conta, Patrimônio) e o menu lateral agora usam vidro fosco refinado e componentes Liquid Glass (GlassTabs, GlassInput, GlassSwitch, GlassButton)',
      'Contraste corrigido em todos os botões primários, secundários e estados desabilitados (+ Adicionar, + Criar meta, Salvar) nos modos claro e escuro',
    ],
  },
  {
    version: '5.9.0',
    tag: 'v5.9.0',
    title: 'Experiência Liquid Glass Completa (WebGL2)',
    highlights: [
      'Fundo arquitetônico com grade micro-hairline e halos luminosos para refração óptica real nos modos claro e escuro',
      'Kit completo em ação: GlassCard no painel e gráficos, GlassActionButton com gota que derrete, GlassInput com gota de limpar, GlassSwitch iOS 26, GlassBadge fluido e GlassTabs visível em desktop e tablet',
      'Correção do seletor de mês horizontal em cápsula contínua de vidro líquido',
    ],
  },
  {
    version: '5.8.0',
    tag: 'v5.8.0',
    title: 'Liquid Glass UI (WebGL2) nos Controles Principais',
    highlights: [
      'Lente refrativa deslizante (GlassTabs WebGL2) na navegação superior e nos modos do surReal IQ',
      'Botões e barra de utilidades em vidro líquido (GlassButton e GlassButtonGroup) com física de mola e fallback automático em CSS',
      'Leitura de valores, gráficos e tabelas mantida 100% nítida e sem perda de performance',
    ],
  },
  {
    version: '5.7.0',
    tag: 'v5.7.0',
    title: 'Hospedagem na Edge com Cloudflare Workers',
    highlights: [
      'Worker unificado (worker/index.mjs) com Workers Static Assets, SPA fallback e cabeçalhos de segurança',
      'Rotas portáteis /api/account e /api/iq compatíveis com Cloudflare Workers e Netlify Functions',
      'Observabilidade nativa na edge e envio do surReal IQ via Gemini Interactions API v1 (store: false)',
    ],
  },
  {
    version: '5.6.0',
    tag: 'v5.6.0',
    title: 'Identidade Editorial, Menu Sob Demanda & Versões',
    highlights: [
      'Tipografia editorial (Fraunces + Plus Jakarta Sans + JetBrains Mono) e paleta refinada nos temas claro e escuro',
      'Barra lateral retrátil sob clique com área útil ampla e navegação rápida no topo',
      'Gerenciador integrado de versões/snapshots com restauração sem perda e pontos automáticos de segurança',
    ],
  },
  {
    version: '5.5.0',
    tag: 'v5.5.0',
    title: 'Motor de IA Híbrido (Gemini v1 + BYOK + Fallback)',
    highlights: [
      'Netlify Function /.netlify/functions/iq usando Gemini Interactions API v1 (store: false)',
      'Suporte a chave própria do Google AI Studio direto no navegador sem scripts externos',
      'Fallback automático para Puter.js quando não há backend nem chave configurados',
    ],
  },
  {
    version: '5.4.0',
    tag: 'v5.4.0',
    title: 'surReal IQ Generativo & Escopo Protegido',
    highlights: [
      'Modos Copiloto, Planejador e Raio-X, Markdown rico e cartões visuais comparativos no chat',
      '15 ferramentas validadas cobrindo parcelamentos, faturas, planos de orçamento, metas e patrimônio',
      'Confirmação individual ou em lote com botão Desfazer e travas contra pedidos fora de escopo',
    ],
  },
  {
    version: '5.3.0',
    tag: 'v5.3.0',
    title: 'Gráficos SVG Interativos & Minicartões',
    highlights: [
      'Gráfico em anel SVG com destaque interativo por categoria e fluxo de caixa em curva Bezier',
      'Faturas exibidas como minicartões com chip metálico, NFC e identidade visual de cada banco',
    ],
  },
  {
    version: '5.2.0',
    tag: 'v5.2.0',
    title: 'Faturas, Séries, Filtros Avançados & Drag-and-Drop',
    highlights: [
      'Ciclo de fechamento/vencimento de cartões, limite opcional e pagamento da fatura em 1 clique',
      'Exclusão inteligente de séries de parcelas/recorrências e importação com arrastar e soltar',
    ],
  },
  {
    version: '5.1.0',
    tag: 'v5.1.0-backup',
    title: 'Backup Original Preservado',
    highlights: [
      'Versão original preservada na branch backup/v5.1.0 e tag v5.1.0-backup no GitHub',
    ],
  },
];

const createId = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;

export function buildBackupPayload(source: {
  transactions: BackupData['transactions'];
  cards: BackupData['cards'];
  goals: BackupData['goals'];
  budgets: BackupData['budgets'];
  investments: BackupData['investments'];
  loans: BackupData['loans'];
  importRules: BackupData['importRules'];
  userName: string;
  theme: BackupData['theme'];
}): BackupData {
  return {
    app: 'meus-gastinhos',
    version: 5,
    exportedAt: new Date().toISOString(),
    transactions: source.transactions.map((item) => ({ ...item })),
    cards: source.cards.map((item) => ({ ...item })),
    goals: source.goals.map((item) => ({ ...item })),
    budgets: { ...source.budgets },
    investments: source.investments.map((item) => ({ ...item })),
    loans: source.loans.map((item) => ({ ...item, paymentTransactionIds: [...item.paymentTransactionIds] })),
    importRules: source.importRules.map((item) => ({ ...item })),
    userName: source.userName,
    theme: source.theme,
  };
}

export function createDataSnapshot(
  source: Parameters<typeof buildBackupPayload>[0],
  label: string,
  origin: SnapshotOrigin = 'manual',
): DataSnapshot {
  const payload = buildBackupPayload(source);
  const summary = calculateSummary(payload.transactions);
  return {
    id: createId(),
    label: label.trim().slice(0, 72) || (origin === 'auto' ? 'Ponto automático' : 'Versão salva'),
    origin,
    createdAt: payload.exportedAt,
    summary: {
      transactionsCount: payload.transactions.length,
      cardsCount: payload.cards.length,
      goalsCount: payload.goals.length,
      balance: Math.round(summary.balance * 100) / 100,
    },
    data: payload,
  };
}

export function appendSnapshotCapped(
  existing: DataSnapshot[],
  snapshot: DataSnapshot,
  limit = MAX_LOCAL_SNAPSHOTS,
): DataSnapshot[] {
  return [snapshot, ...existing].slice(0, Math.max(1, limit));
}
