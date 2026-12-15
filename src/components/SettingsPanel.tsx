import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { CreditCard, Download, FileDown, FileUp, HardDrive, History, Plus, ShieldCheck, Trash2, Upload, UserRound, X } from 'lucide-react';
import { Modal } from './Modal';
import { CARD_PRESETS } from '../constants/cardPresets';
import { formatCurrency, parseBackup, parseMoneyInput } from '../lib/finance';
import { useStore } from '../store/useStore';
import type { BackupData, Card } from '../types';
import { GlassButton, GlassInput, GlassSwitch, GlassTabs } from '@/components/liquid-glass';

export type SettingsSection = 'profile' | 'cards' | 'data';
interface SettingsPanelProps { initialSection?: SettingsSection; onClose: () => void; onOpenImporter: () => void; onOpenVersions?: () => void }

const downloadFile = (name: string, content: string, type: string) => {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
};

const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;

export function SettingsPanel({ onClose, onOpenImporter, onOpenVersions, initialSection = 'profile' }: SettingsPanelProps) {
  const store = useStore();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [name, setName] = useState(store.userName);
  const [bankName, setBankName] = useState('');
  const [dueDay, setDueDay] = useState('10');
  const [closingDay, setClosingDay] = useState('3');
  const [creditLimit, setCreditLimit] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [message, setMessage] = useState('');
  const importRef = useRef<HTMLInputElement>(null);


  const saveProfile = () => {
    store.setUserName(name);
    setMessage('Preferências salvas.');
  };

  const addCard = (event: FormEvent) => {
    event.preventDefault();
    const day = Math.max(1, Math.min(31, Number(dueDay)));
    if (!bankName.trim() || !Number.isFinite(day)) return;
    const preset = CARD_PRESETS.find((item) => item.id === selectedPresetId);
    const parsedLimit = parseMoneyInput(creditLimit);
    const card: Card = {
      id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`,
      bankName: bankName.trim(),
      dueDay: day,
      closingDay: Math.max(1, Math.min(31, Number(closingDay))),
      creditLimit: parsedLimit > 0 ? parsedLimit : undefined,
      presetId: preset?.id,
      bankId: preset?.id,
      kind: preset?.kind ?? 'credit-card',
      accentColor: preset?.color ?? '#183b34',
    };
    store.addCard(card);
    setBankName('');
    setCreditLimit('');
    setSelectedPresetId('');
    setMessage('Cartão adicionado.');
  };

  const exportBackup = () => {
    const data: BackupData = {
      app: 'meus-gastinhos',
      version: 5,
      exportedAt: new Date().toISOString(),
      transactions: store.transactions,
      cards: store.cards,
      goals: store.goals,
      budgets: store.budgets,
      investments: store.investments,
      loans: store.loans,
      importRules: store.importRules,
      userName: store.userName,
      theme: store.theme,
    };
    downloadFile(`surreal-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'application/json');
    setMessage('Backup baixado. Guarde esse arquivo em local seguro.');
  };

  const exportCsv = () => {
    const cardsById = Object.fromEntries(store.cards.map((card) => [card.id, card.bankName]));
    const header = ['Data', 'Tipo', 'Status', 'Descrição', 'Categoria', 'Cartão', 'Valor', 'Parcela'];
    const rows = [...store.transactions]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((item) => [
        item.date.slice(0, 10),
        item.type === 'income' ? 'Entrada' : 'Saída',
        item.status === 'paid' ? 'Pago/recebido' : 'Pendente',
        item.description,
        item.categoryLabel,
        item.cardId ? cardsById[item.cardId] ?? '' : '',
        item.amount.toFixed(2).replace('.', ','),
        item.installment ?? '',
      ]);
    downloadFile(
      `surreal-lancamentos-${new Date().toISOString().slice(0, 10)}.csv`,
      `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(';')).join('\n')}`,
      'text/csv;charset=utf-8',
    );
    setMessage('Planilha exportada.');
  };

  const importBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const parsed = parseBackup(JSON.parse(await file.text()));
      if (!parsed) return setMessage('Esse arquivo não é um backup válido.');
      if (!window.confirm(`Restaurar ${parsed.transactions.length} lançamentos? Os dados atuais serão substituídos.`)) return;
      store.replaceFromBackup(parsed);
      setName(parsed.userName);
      setMessage('Backup restaurado com sucesso.');
    } catch {
      setMessage('Não foi possível ler esse arquivo.');
    }
  };

  const clearData = () => {
    if (!window.confirm('Apagar lançamentos, cartões, metas, limites, empréstimos, investimentos e regras de importação deste dispositivo?')) return;
    if (!window.confirm('Esta ação não pode ser desfeita sem um backup. Deseja continuar?')) return;
    store.clearAllData();
    setName('');
    setMessage('Dados apagados.');
  };

  return (
    <Modal className="settings-modal" labelledBy="settings-title" onClose={onClose}>
        <header className="modal__header">
          <div><h2 id="settings-title">Configurações</h2></div>
          <button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={20} /></button>
        </header>

        <div className="px-6 pt-4">
          <GlassTabs<SettingsSection>
            key={`settings-tabs-${store.theme}`}
            aria-label="Seções das configurações"
            value={section}
            onValueChange={(next) => { setSection(next); setMessage(''); }}
            size="md"
            className="surreal-nav-glass w-full [&>button]:flex-1"
            highlightClassName="surreal-nav-glass-highlight bg-white/95 dark:bg-white/15"
            options={[
              { value: 'profile', label: 'Perfil', icon: <UserRound size={15} /> },
              { value: 'cards', label: 'Cartões', icon: <CreditCard size={15} /> },
              { value: 'data', label: 'Seus dados', icon: <HardDrive size={15} /> },
            ]}
          />
        </div>
        <div className="settings-content" key={section}>
          {section === 'profile' && <section className="settings-section">
            <div className="settings-section__title"><UserRound size={20} /><div><h3>Perfil e aparência</h3><p>Deixe o app com a sua cara.</p></div></div>
            <label className="field">
              <span>Como quer ser chamado?</span>
              <GlassInput
                size="md"
                className="w-full"
                value={name}
                onValueChange={setName}
                clearLabel="Limpar nome"
                placeholder="Seu nome ou apelido"
              />
            </label>
            <div className="surreal-settings-switches">
              <div className="surreal-settings-switch-row">
                <div>
                  <strong>Tema escuro (Obsidian Glass)</strong>
                  <small>Realça o brilho especular e a refração das lentes de vidro.</small>
                </div>
                <GlassSwitch
                  label=""
                  checked={store.theme === 'dark'}
                  onChange={(dark) => store.setTheme(dark ? 'dark' : 'light')}
                  theme={store.theme}
                  color="#14b88a"
                  size="md"
                />
              </div>
              <div className="surreal-settings-switch-row">
                <div>
                  <strong>Modo privacidade</strong>
                  <small>Oculta valores em reais em todo o painel e nos gráficos.</small>
                </div>
                <GlassSwitch
                  label=""
                  checked={store.isPrivacyMode}
                  onChange={(hidden) => store.setIsPrivacyMode(hidden)}
                  theme={store.theme}
                  color="#14b88a"
                  size="md"
                />
              </div>
            </div>
            <GlassButton material="tinted" size="sm" className="w-max bg-[#0a6e59] text-white dark:bg-[#10b981] dark:text-[#041a13]" onClick={saveProfile}>
              Salvar preferências
            </GlassButton>
          </section>}

          {section === 'cards' && <section className="settings-section">
            <div className="settings-section__title"><CreditCard size={20} /><div><h3>Cartões</h3><p>Escolha um banco abaixo ou personalize seu cartão para acompanhar faturas e limites.</p></div></div>
            <div className="card-presets" role="group" aria-label="Modelos rápidos de cartões">
              {CARD_PRESETS.map((preset) => (
                <button
                  type="button"
                  key={preset.id}
                  className={selectedPresetId === preset.id ? 'is-selected' : ''}
                  onClick={() => { setSelectedPresetId(preset.id); setBankName(preset.name); }}
                >
                  <span style={{ background: preset.color, color: preset.textColor }}>{preset.shortName}</span>
                  <small>{preset.name}</small>
                </button>
              ))}
              <button
                type="button"
                className={selectedPresetId === 'custom' ? 'is-selected' : ''}
                onClick={() => { setSelectedPresetId('custom'); setBankName(''); }}
              >
                <span className="custom-card-mark">+</span>
                <small>Outro</small>
              </button>
            </div>
            {store.cards.length > 0 && <div className="card-list">{store.cards.map((card) => <div key={card.id}><span><i className="card-dot" style={{ background: card.accentColor ?? '#183b34' }} /><CreditCard size={17} /><strong>{card.bankName}</strong><small>Fecha dia {card.closingDay ?? '—'} · vence dia {card.dueDay}{card.creditLimit ? ` · limite ${formatCurrency(card.creditLimit, store.isPrivacyMode)}` : ''}</small></span><button className="icon-button icon-button--danger" onClick={() => window.confirm(`Excluir ${card.bankName}?`) && store.deleteCard(card.id)} aria-label={`Excluir ${card.bankName}`}><Trash2 size={17} /></button></div>)}</div>}
            <form className="inline-form inline-form--cards" onSubmit={addCard}>
              <label className="field"><span>Nome do cartão</span><input value={bankName} onChange={(event) => setBankName(event.target.value)} placeholder="Ex.: Nubank" /></label>
              <label className="field field--small"><span>Fechamento</span><input type="number" min="1" max="31" value={closingDay} onChange={(event) => setClosingDay(event.target.value)} /></label>
              <label className="field field--small"><span>Vencimento</span><input type="number" min="1" max="31" value={dueDay} onChange={(event) => setDueDay(event.target.value)} /></label>
              <label className="field"><span>Limite (opcional)</span><div className="money-input"><span>R$</span><input inputMode="decimal" value={creditLimit} onChange={(event) => setCreditLimit(event.target.value)} placeholder="Sem limite" /></div></label>
              <GlassButton
                material="tinted"
                size="md"
                type="submit"
                disabled={!bankName.trim()}
                className="bg-[#0a6e59] text-white dark:bg-[#14b88a] dark:text-[#041a13]"
                icon={<Plus size={16} />}
                iconPosition="start"
              >
                Adicionar
              </GlassButton>
            </form>
          </section>}

          {section === 'data' && <section className="settings-section">
            <div className="settings-section__title"><HardDrive size={20} /><div><h3>Seus dados</h3><p>Ficam apenas neste navegador. Faça backup antes de trocar de aparelho.</p></div></div>
            <div className="settings-actions">
              <GlassButton material="clear" size="sm" icon={<FileUp size={15} />} iconPosition="start" onClick={onOpenImporter}>Importar OFX/CSV/PDF</GlassButton>
              {onOpenVersions && <GlassButton material="clear" size="sm" icon={<History size={15} />} iconPosition="start" onClick={onOpenVersions}>Versões e pontos ({store.snapshots.length})</GlassButton>}
              <GlassButton material="clear" size="sm" icon={<Download size={15} />} iconPosition="start" onClick={exportBackup}>Baixar backup</GlassButton>
              <GlassButton material="clear" size="sm" icon={<FileDown size={15} />} iconPosition="start" onClick={exportCsv}>Exportar planilha</GlassButton>
              <GlassButton material="clear" size="sm" icon={<Upload size={15} />} iconPosition="start" onClick={() => importRef.current?.click()}>Restaurar backup</GlassButton>
              <input ref={importRef} className="sr-only" type="file" accept="application/json,.json" onChange={importBackup} />
            </div>
            <div className="privacy-note"><ShieldCheck size={19} /><span><strong>Privacidade local</strong><small>Nenhum lançamento financeiro é enviado para uma conta ou servidor pelo aplicativo.</small></span></div>
            <button className="danger-link" onClick={clearData}><Trash2 size={16} /> Apagar todos os dados deste dispositivo</button>
          </section>}

          {message && <p className="settings-message" role="status">{message}</p>}
        </div>
    </Modal>
  );
}
