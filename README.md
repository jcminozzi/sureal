# surReal

**Seu dinheiro, com inteligência.**

O surReal ajuda a registrar entradas e saídas, acompanhar pendências, organizar cartões, parcelamentos, empréstimos, investimentos, limites mensais e metas financeiras. Sem ativar o surReal IQ, não exige conta, conexão bancária ou envio dos lançamentos para um servidor: os dados ficam no navegador do próprio dispositivo.

O **surReal IQ** adiciona um copiloto financeiro opcional. Ele analisa o recorte de dados que aparece na conversa, responde perguntas e prepara ações no aplicativo. Toda mudança precisa ser confirmada antes de ser aplicada.

## surReal IQ

- Copiloto financeiro generativo em português com três modos focados (`Copiloto`, `Planejador` e `Raio-X`)
- Formatação rica em Markdown (listas, tabelas comparativas e destaques) e cartões visuais de simulação/raio-X direto na conversa
- Leitura completa de histórico de 6 meses, entradas, despesas, categorias, faturas de cartões, investimentos, empréstimos, limites, metas e pendências
- Cobertura validada de todas as ações reais do app: lançamentos à vista, parcelamentos em cartão (até 48×), recorrências mensais, edição/exclusão, pagamento de faturas, planos completos de orçamento em lote, metas, carteira manual de investimentos, cronogramas de dívidas e regras de importação
- Travas rígidas de escopo (foco exclusivo em finanças pessoais e funções reais do surReal), confirmação individual ou em lote e botão de desfazer após aplicar
- Sugestões dinâmicas de próximos passos adaptadas aos dados e à conversa, além de alertas locais que respeitam o modo privacidade
- **Motor de IA híbrido (3 camadas):**
  1. **Servidor surReal (`/api/iq`):** roda no Cloudflare Worker (`worker/index.mjs`) ou Netlify Function usando a **Gemini Interactions API (`v1`)** (`gemini-4-hydrogen`, `store: false`, sem popup externo e com controle de cotas no servidor) quando `GEMINI_API_KEY` está configurada
  2. **Chave Gemini própria (BYOK local):** o usuário pode colar uma chave gratuita do Google AI Studio salva apenas no próprio navegador (`store: false`, conexão direta sem carregar scripts de terceiros)
  3. **Fallback gratuito via Puter.js:** disponível automaticamente quando não há servidor nem chave local configurados

Ao usar o chat, apenas o recorte necessário para a pergunta é enviado ao motor ativo (no modo Gemini, com `store: false` e sem carregar o script da Puter). O restante do aplicativo continua 100% local e pode ser usado sem ativar a IA.

## Interface e navegação

- Identidade visual editorial com trio tipográfico (`Fraunces` para títulos e assinatura *surReal*, `Plus Jakarta Sans` para interface e `JetBrains Mono` para números tabulares e versões)
- Barra lateral retrátil em vidro escuro acionada por clique (com fechamento por `Escape` ou clique fora), liberando toda a largura da tela, somada a uma barra rápida fluida no topo
- Controles flutuantes em **Liquid Glass UI (WebGL2)** com lente refrativa deslizante (`GlassTabs`) na navegação principal e modos do surReal IQ, além de `GlassButton` e `GlassButtonGroup` com física de mola e fallback automático para CSS
- Painel dedicado de **Versões e pontos de restauração** (`v5.8`): salve snapshots nomeados em 1 clique, alterne entre versões sem perdas (ponto automático antes de trocar, importar ou limpar) e acompanhe o histórico de releases do app
- Painel com evolução do resultado mensal, faturas dos cartões e atalhos para receitas, despesas, importação e cartões
- Agenda com contas atrasadas e compromissos dos próximos 30 dias, independentemente do mês selecionado
- Lançamento simplificado, com sugestão automática de vencimento pela fatura do cartão e recorrência em opções adicionais
- Busca em todo o histórico, filtro exato por categoria, filtro por cartão, ordenação e resumo de totais filtrados
- Exclusão de lançamentos e séries (parcelamentos/recorrências) com opção de desfazer durante 8 segundos
- Configurações divididas em perfil, cartões e dados
- Diálogos com navegação por teclado, foco contido, Escape e retorno do foco ao fechar
- Temas claro/escuro e animações que respeitam a preferência por movimento reduzido

## O que já funciona

- Resumo mensal de entradas, saídas, pendências e resultado projetado
- Cadastro, edição, exclusão, busca e filtros de lançamentos
- Alteração rápida entre pago/recebido e pendente
- Compras parceladas em até 48 vezes, com ou sem juros
- Divisão de uma compra entre até quatro cartões, com condições independentes
- Repetição mensal por 12 meses para contas fixas e receitas recorrentes
- Mais de 20 cartões predefinidos, incluindo Amazon e Mercado Pago
- Cartões próprios com fechamento, vencimento, limite opcional e pagamento rápido da fatura mensal
- Limites de gasto por categoria com alerta de estouro
- Metas financeiras com acompanhamento de progresso, aportes e retiradas
- Empréstimos e financiamentos com prestações fixas e cronograma de pagamento
- Carteira manual de investimentos com posição, ganho e rentabilidade
- Modo privacidade para ocultar valores em todas as telas
- Tema claro e escuro
- Backup completo em JSON, restauração validada e exportação em CSV (incluindo vínculo de cartão)
- Importação local de extratos e faturas OFX, QFX, CSV e PDF com arrastar e soltar, pré-visualização, mapeamento automático (incluindo faturas `date,title,amount`) e inversão rápida de sinais
- Detecção de lançamentos duplicados, categorização automática e regras personalizadas
- Interface responsiva para celular e computador
- Funcionamento offline após o primeiro acesso

## Privacidade e segurança dos dados

Os dados financeiros são armazenados localmente no IndexedDB, com fallback para o armazenamento local do navegador. Isso significa que:

- o aplicativo principal não cria conta nem envia lançamentos financeiros para uma API; o envio só ocorre ao perguntar algo no surReal IQ depois do consentimento;
- apagar os dados do navegador pode apagar os dados do aplicativo;
- antes de trocar de aparelho ou limpar o navegador, baixe um backup em **Configurações → Seus dados**;
- o backup contém informações financeiras em texto legível e deve ser guardado em local seguro.

## Desenvolvimento

### Contas, assinatura e nuvem

O painel inclui comparação interativa de seis meses, distribuição de gastos e primeiros passos guiados. A área **Minha conta** suporta integração opcional com Supabase e Stripe via Cloudflare Workers (`worker/index.mjs`) ou Netlify Functions. Sem configuração, o aplicativo continua local e não oferece checkout.

Leia [o guia de integração](docs/INTEGRATION.md) para configurar Supabase, Stripe e o motor opcional do surReal IQ via Gemini no servidor (`/api/iq`).

Requisitos: Node.js 20 ou mais recente.

```bash
npm install
npm run dev
```

Verificações completas:

```bash
npm run check
```

Build de produção:

```bash
npm run build
```

## Estrutura principal

```text
src/
├── components/     interface e formulários
├── constants/      categorias financeiras
├── lib/            cálculos, parcelamento e backup
├── store/          estado persistido no navegador
├── types/          contratos TypeScript
├── App.tsx
└── index.css
```

## Compatibilidade

A versão 5.8 mantém internamente a chave de armazenamento `meusgastinhos-storage` (formato de backup v5) para que as atualizações locais e na nuvem não apaguem dados existentes. Backups antigos do **Meus Gastinhos** com `transactions`, `cards` e `exportDate` também podem ser restaurados.

Os cálculos de empréstimos e compras com juros são estimativas por prestações fixas e capitalização mensal. O custo real pode incluir IOF, seguros, tarifas e outras parcelas do CET informado pela instituição financeira.

PDFs são processados integralmente no navegador e precisam conter texto selecionável. Arquivos escaneados como imagem, protegidos por senha, maiores que 20 MB ou com mais de 80 páginas devem ser exportados novamente pelo banco ou convertidos para OFX/CSV. Esses limites evitam travamentos em celulares e computadores mais modestos.
