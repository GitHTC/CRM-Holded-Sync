import { Mail, Plus, RefreshCw } from 'lucide-react';
import { cn } from '../lib/utils';
import type { EmailPerson } from '../lib/openEmail';

interface Props {
  people: EmailPerson[];
  selected: EmailPerson;
  onSelect: (email: string) => void;
  contacts: any[] | null;
  deals: any[];
  funnels: any[];
  loading: boolean;
  error: string | null;
  onReload: () => void;
  onOpenDeal: (deal: any) => void;
  onNewDeal: (contact: any) => void;
  onNewContact: () => void;
}

const STATUS: Record<number, { label: string; className: string }> = {
  0: { label: 'En curso', className: 'bg-blue-50 text-blue-700' },
  1: { label: 'Ganada', className: 'bg-green-50 text-green-700' },
  2: { label: 'Perdida', className: 'bg-red-50 text-red-700' },
};

/** Contacto del correo abierto en Gmail y sus oportunidades de Holded. */
export function EmailOpportunitiesCard({
  people, selected, onSelect, contacts, deals, funnels, loading, error, onReload, onOpenDeal, onNewDeal, onNewContact
}: Props) {
  const stageLabel = (deal: any) => {
    const funnel = funnels.find(f => f.id === deal.funnelId);
    const stage = funnel?.stages.find((s: any) => s.stageId === deal.stageId);
    return [funnel?.name, stage?.name].filter(Boolean).join(' · ');
  };

  return (
    <section aria-label="Correo abierto" className="bg-white p-3 rounded-lg border border-blue-200 shadow-sm space-y-2 shrink-0">
      <div className="flex items-center gap-2">
        <Mail size={16} className="text-blue-600 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Correo abierto</p>
          {people.length > 1 ? (
            <select
              aria-label="Contacto del correo"
              value={selected.email}
              onChange={e => onSelect(e.target.value)}
              className="w-full bg-gray-50 border border-gray-200 rounded px-2 py-1 text-xs font-semibold text-gray-700"
            >
              {people.map(p => (
                <option key={p.email} value={p.email}>{p.name && p.name !== p.email ? `${p.name} (${p.email})` : p.email}</option>
              ))}
            </select>
          ) : (
            <p className="text-xs font-semibold text-gray-700 truncate" title={selected.email}>
              {selected.name && selected.name !== selected.email ? `${selected.name} (${selected.email})` : selected.email}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onReload}
          disabled={loading}
          className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded disabled:opacity-50"
          title="Volver a consultar este contacto en Holded"
        >
          <RefreshCw size={14} className={cn(loading && 'animate-spin text-blue-600')} />
        </button>
      </div>

      {loading && <p className="text-xs text-gray-500">Buscando el contacto en Holded…</p>}
      {error && <p role="alert" className="text-xs text-red-600 break-words">{error}</p>}

      {contacts && contacts.length === 0 && (
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <p className="text-xs text-gray-500">Ningún contacto de Holded tiene este correo.</p>
          <button
            type="button"
            onClick={onNewContact}
            className="flex items-center gap-1 px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-semibold"
          >
            <Plus size={14} /> Crear contacto y oportunidad
          </button>
        </div>
      )}

      {contacts && contacts.length > 0 && (
        <>
          {deals.length === 0 ? (
            <p className="text-xs text-gray-500">Este contacto todavía no tiene oportunidades.</p>
          ) : (
            <ul className="max-h-40 overflow-y-auto divide-y divide-gray-100 border border-gray-100 rounded">
              {deals.map(deal => {
                const status = STATUS[deal.status] || STATUS[0];
                return (
                  <li key={deal.id}>
                    <button
                      type="button"
                      onClick={() => onOpenDeal(deal)}
                      className="w-full text-left px-2.5 py-2 hover:bg-blue-50 flex items-center gap-2"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold text-gray-800 truncate">{deal.name || '(Sin nombre)'}</span>
                        <span className="block text-[11px] text-gray-500 truncate">{stageLabel(deal)}</span>
                      </span>
                      {deal.value > 0 && (
                        <span className="text-xs font-bold text-gray-700 whitespace-nowrap">
                          {deal.value.toLocaleString('es-ES', { style: 'currency', currency: deal.currency })}
                        </span>
                      )}
                      <span className={cn('text-[10px] font-bold px-1.5 py-0.5 rounded whitespace-nowrap', status.className)}>{status.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex gap-2 flex-wrap">
            {contacts.map(contact => (
              <button
                key={contact.id}
                type="button"
                onClick={() => onNewDeal(contact)}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-semibold max-w-full"
              >
                <Plus size={14} className="shrink-0" />
                <span className="truncate">{contacts.length > 1 ? `Nueva oportunidad para ${contact.name}` : 'Nueva oportunidad'}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
