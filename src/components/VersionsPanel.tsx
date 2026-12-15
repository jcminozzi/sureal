import { useState, type FormEvent } from 'react';
import { format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { BookmarkPlus, CheckCircle2, Clock3, Download, GitBranch, History, RotateCcw, ShieldCheck, Trash2, X } from 'lucide-react';
import { formatCurrency } from '../lib/finance';
import { APP_RELEASES, CURRENT_APP_VERSION } from '../lib/versions';
import { useStore } from '../store/useStore';
import type { DataSnapshot } from '../types';
import { Modal } from './Modal';
import { GlassButton, GlassInput, GlassTabs } from '@/components/liquid-glass';

function downloadSnapshotJson(snapshot: DataSnapshot) {
  const safeSlug = snapshot.label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32) || 'versao';
  const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot.data, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `surreal-${safeSlug}-${snapshot.createdAt.slice(0, 10)}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function formatDateTime(iso: string): string {
  try {
    return format(parseISO(iso), "dd 'de' MMM 'às' HH:mm", { locale: ptBR });
  } catch {
    return iso.slice(0, 16);
  }
}

export function VersionsPanel({ onClose, onNotice }: { onClose: () => void; onNotice: (message: string) => void }) {
  const store = useStore();
  const [tab, setTab] = useState<'snapshots' | 'releases'>('snapshots');
  const [label, setLabel] = useState('');
  const [feedback, setFeedback] = useState('');

  const handleSave = (event: FormEvent) => {
    event.preventDefault();
    const title = label.trim() || `Versão de ${format(new Date(), 'dd/MM HH:mm')}`;
    store.saveSnapshot(title, 'manual');
    setLabel('');
    setFeedback(`Versão “${title}” salva com sucesso.`);
    onNotice(`Versão “${title}” salva.`);
  };

  const handleRestore = (snapshot: DataSnapshot) => {
    if (!window.confirm(`Voltar para a versão “${snapshot.label}” (${snapshot.summary.transactionsCount} lançamentos)? Seu estado atual será salvo automaticamente antes da troca.`)) {
      return;
    }
    const ok = store.restoreSnapshot(snapshot.id);
    if (ok) {
      setFeedback(`Restaurado para “${snapshot.label}”. Um ponto automático do estado anterior foi criado.`);
      onNotice(`Versão “${snapshot.label}” restaurada.`);
    }
  };

  return (
    <Modal className="settings-modal versions-modal" labelledBy="versions-title" onClose={onClose}>
      <header className="modal__header">
        <div>
          <h2 id="versions-title">Versões do surReal</h2>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Fechar versões"><X size={20} /></button>
      </header>

      <div className="px-6 pt-4">
        <GlassTabs<'snapshots' | 'releases'>
          key={`versions-tabs-${store.theme}`}
          aria-label="Abas de versões"
          value={tab}
          onValueChange={(next) => { setTab(next); setFeedback(''); }}
          size="md"
          className="surreal-nav-glass w-full [&>button]:flex-1"
          highlightClassName="surreal-nav-glass-highlight bg-white/95 dark:bg-white/15"
          options={[
            { value: 'snapshots', label: `Seus dados (${store.snapshots.length})`, icon: <History size={15} /> },
            { value: 'releases', label: `Versões do app (v${CURRENT_APP_VERSION})`, icon: <GitBranch size={15} /> },
          ]}
        />
      </div>

      <div className="settings-content" key={tab}>
        {tab === 'snapshots' && (
          <section className="settings-section">
            <div className="settings-section__title">
              <BookmarkPlus size={20} />
              <div>
                <h3>Pontos de restauração instantâneos</h3>
                <p>Salve versões nomeadas dos seus registros e alterne entre elas sem perder nada. Importações e restaurações também criam pontos automáticos.</p>
              </div>
            </div>

            <form className="version-create-form" onSubmit={handleSave}>
              <label className="field">
                <span>Nome do ponto de restauração</span>
                <GlassInput
                  size="md"
                  className="w-full"
                  data-autofocus
                  value={label}
                  onValueChange={setLabel}
                  clearLabel="Limpar nome"
                  maxLength={72}
                  placeholder="Ex.: Fechamento de dezembro, Antes de importar fatura…"
                />
              </label>
              <GlassButton
                material="tinted"
                size="md"
                type="submit"
                className="bg-[#0a6e59] text-white dark:bg-[#14b88a] dark:text-[#041a13]"
                icon={<BookmarkPlus size={15} />}
                iconPosition="start"
              >
                Salvar versão
              </GlassButton>
            </form>

            {store.snapshots.length === 0 ? (
              <div className="empty-state">
                <span className="empty-state__icon"><History size={22} /></span>
                <h3>Nenhuma versão salva ainda</h3>
                <p>Crie um ponto agora para testar cenários, importar extratos ou aplicar planos da IA com tranquilidade.</p>
              </div>
            ) : (
              <div className="version-list">
                {store.snapshots.map((snapshot) => (
                  <article className="version-card" key={snapshot.id}>
                    <div className="version-card__head">
                      <div>
                        <span className={`version-pill ${snapshot.origin === 'auto' ? 'is-auto' : 'is-manual'}`}>
                          {snapshot.origin === 'auto' ? 'Automático' : 'Manual'}
                        </span>
                        <strong>{snapshot.label}</strong>
                      </div>
                      <small className="version-card__time">
                        <Clock3 size={12} /> {formatDateTime(snapshot.createdAt)}
                      </small>
                    </div>
                    <div className="version-card__meta">
                      <span>{snapshot.summary.transactionsCount} {snapshot.summary.transactionsCount === 1 ? 'lançamento' : 'lançamentos'}</span>
                      <span>{snapshot.summary.cardsCount} {snapshot.summary.cardsCount === 1 ? 'cartão' : 'cartões'}</span>
                      <span>{snapshot.summary.goalsCount} {snapshot.summary.goalsCount === 1 ? 'meta' : 'metas'}</span>
                      <span className="version-card__balance">Saldo: {formatCurrency(snapshot.summary.balance, store.isPrivacyMode)}</span>
                    </div>
                    <div className="version-card__actions">
                      <button className="button button--secondary button--small" onClick={() => handleRestore(snapshot)}>
                        <RotateCcw size={14} /> Restaurar
                      </button>
                      <button className="button button--ghost button--small" onClick={() => downloadSnapshotJson(snapshot)}>
                        <Download size={14} /> JSON
                      </button>
                      <button
                        className="icon-button icon-button--danger"
                        aria-label={`Excluir versão ${snapshot.label}`}
                        onClick={() => {
                          if (window.confirm(`Excluir o ponto “${snapshot.label}”?`)) {
                            store.deleteSnapshot(snapshot.id);
                            setFeedback('Versão removida.');
                          }
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}

            <div className="privacy-note">
              <ShieldCheck size={18} />
              <span>
                <strong>Troca sem perdas</strong>
                <small>Sempre que você restaura uma versão, o surReal cria automaticamente um ponto do estado atual antes de aplicar a troca (até 20 versões guardadas localmente).</small>
              </span>
            </div>
          </section>
        )}

        {tab === 'releases' && (
          <section className="settings-section">
            <div className="settings-section__title">
              <GitBranch size={20} />
              <div>
                <h3>Histórico de versões do aplicativo</h3>
                <p>Você está usando a versão <strong>v{CURRENT_APP_VERSION}</strong>. Todas as versões mantêm compatibilidade com backups v5 (`meusgastinhos-storage`).</p>
              </div>
            </div>

            <div className="release-timeline">
              {APP_RELEASES.map((release, index) => (
                <article className={`release-item ${index === 0 ? 'is-current' : ''}`} key={release.version}>
                  <header>
                    <span className="release-tag">
                      {index === 0 && <CheckCircle2 size={13} />}
                      {release.tag}
                    </span>
                    <strong>{release.title}</strong>
                  </header>
                  <ul>
                    {release.highlights.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                </article>
              ))}
            </div>
          </section>
        )}

        {feedback && <p className="settings-message" role="status">{feedback}</p>}
      </div>
    </Modal>
  );
}
