import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { contactsService } from '../services/holded';
import { useAppContext } from '../context/AppContext';
import { inputCls } from './ui';

export interface PickedContact { id: string; name: string | null; }

/** Busca un contacto de Holded al escribir (mínimo 3 letras, para no gastar llamadas). */
export function ContactPicker({ value, onChange }: { value: PickedContact | null; onChange: (c: PickedContact | null) => void }) {
  const { holdedApiKey } = useAppContext();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[] | null>(null);

  useEffect(() => {
    setResults(null);
    if (query.trim().length < 3) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      contactsService.searchContacts(holdedApiKey, { name: query, limit: 20 })
        .then(r => { if (!cancelled) setResults(r); })
        .catch(() => { if (!cancelled) setResults([]); });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, holdedApiKey]);

  if (value) {
    return (
      <div className={`${inputCls} flex items-center justify-between gap-2`}>
        <span className="truncate">{value.name || 'Cliente asignado (sin permiso para ver su nombre)'}</span>
        <button type="button" onClick={() => onChange(null)} aria-label="Quitar cliente" className="text-gray-400 hover:text-red-500"><X size={14} /></button>
      </div>
    );
  }
  return (
    <div className="relative">
      <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Sin cliente. Escribe para buscar…" className={inputCls} />
      {query.trim().length >= 3 && (
        <div className="absolute z-10 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-40 overflow-y-auto text-xs">
          {results === null ? <p className="p-2.5 text-gray-400">Buscando…</p>
            : results.length === 0 ? <p className="p-2.5 text-gray-400">Sin resultados</p>
            : results.map(c => (
              <button key={c.id} type="button" onClick={() => { onChange({ id: c.id, name: c.name }); setQuery(''); }} className="block w-full text-left px-3 py-2 hover:bg-blue-50 truncate">
                {c.name}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
