import React, { useState } from 'react';
import { X, Plus, Trash2, ArrowUp, ArrowDown, Pencil, Check } from 'lucide-react';
import { crmService } from '../services/holded';
import { useAppContext } from '../context/AppContext';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  funnels: any[];
  people: { id: string; name: string }[];
  /** Se llama tras crear/editar/borrar para recargar los embudos */
  onChanged: (selectFunnelId?: string) => void;
}

interface StageDraft { id: string | null; name: string; probability: number; description: string; }
interface Draft {
  id: string | null;
  name: string;
  stages: StageDraft[];
  memberIds: string[];
  rottingDays: string;
}

const emptyDraft = (): Draft => ({
  id: null,
  name: '',
  stages: [
    { id: null, name: 'Nuevo', probability: 20, description: '' },
    { id: null, name: 'En negociación', probability: 50, description: '' },
    { id: null, name: 'Propuesta', probability: 80, description: '' },
  ],
  memberIds: [],
  rottingDays: '',
});

export function FunnelManagerModal({ isOpen, onClose, funnels, people, onChanged }: Props) {
  const { holdedApiKey, holdedUserId } = useAppContext();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<any | null>(null);
  const [reassignTo, setReassignTo] = useState('');

  if (!isOpen) return null;

  // Personas que se pueden añadir a un embudo: las de la cuenta y las que ya sean miembros de alguno
  const candidates = new Map<string, string>(people.map(p => [p.id, p.name]));
  funnels.forEach(f => (f.members || []).forEach((m: any) => candidates.set(m.id, m.name)));

  const startEdit = (f: any) => {
    setError(null);
    setDraft({
      id: f.id,
      name: f.name,
      stages: (f.stages || []).map((s: any) => ({ id: s.id, name: s.name, probability: Number(s.probability) || 0, description: s.description || '' })),
      memberIds: (f.members || []).map((m: any) => m.id),
      rottingDays: f.rottingDays != null ? String(f.rottingDays) : '',
    });
  };

  const setStage = (i: number, patch: Partial<StageDraft>) =>
    setDraft(d => d && { ...d, stages: d.stages.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) });
  const moveStage = (i: number, dir: -1 | 1) =>
    setDraft(d => {
      if (!d) return d;
      const j = i + dir;
      if (j < 0 || j >= d.stages.length) return d;
      const stages = [...d.stages];
      [stages[i], stages[j]] = [stages[j], stages[i]];
      return { ...d, stages };
    });

  const save = async () => {
    if (!draft || !holdedApiKey) return;
    if (!draft.name.trim()) return setError('El embudo necesita un nombre');
    if (draft.stages.length === 0 || draft.stages.some(s => !s.name.trim())) return setError('Todas las etapas necesitan nombre (mínimo una)');
    setSaving(true);
    setError(null);
    try {
      let selectId = draft.id || undefined;
      if (draft.id) {
        await crmService.updateFunnel(holdedApiKey, draft.id, {
          name: draft.name.trim(),
          stages: draft.stages,
          memberIds: draft.memberIds,
          rottingDays: draft.rottingDays === '' ? null : Math.min(365, Math.max(0, Number(draft.rottingDays) || 0)),
        });
      } else {
        // Quien crea el embudo debe ser miembro para verlo y usarlo
        const members = Array.from(new Set([...(draft.memberIds || []), ...(holdedUserId ? [holdedUserId] : [])]));
        const created: any = await crmService.createFunnel(holdedApiKey, { name: draft.name.trim(), stages: draft.stages, memberIds: members });
        selectId = created?.id;
      }
      setDraft(null);
      onChanged(selectId);
    } catch (e: any) {
      setError(e?.message || 'No se pudo guardar el embudo');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting || !holdedApiKey) return;
    setSaving(true);
    setError(null);
    try {
      await crmService.deleteFunnel(holdedApiKey, deleting.id, reassignTo || undefined);
      setDeleting(null);
      setReassignTo('');
      onChanged();
    } catch (e: any) {
      setError(e?.message || 'No se pudo eliminar el embudo');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-[60] flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-lg max-h-[90vh] rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/60">
          <div>
            <h3 className="font-bold text-gray-800 text-base">Embudos del CRM</h3>
            <p className="text-xs text-gray-400">Crear, editar etapas y miembros, o eliminar embudos</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 p-1 rounded-full hover:bg-gray-200"><X size={20} /></button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          {error && <div className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>}

          {deleting ? (
            <div className="space-y-3">
              <p className="text-sm text-gray-700">
                ¿Eliminar el embudo <b>{deleting.name}</b>? Si tiene oportunidades, elige a qué embudo pasan (irán a su primera etapa); Holded no lo elimina mientras las tenga.
              </p>
              <select value={reassignTo} onChange={e => setReassignTo(e.target.value)} className="w-full border border-gray-200 rounded-lg p-2 text-sm">
                <option value="">— No reasignar —</option>
                {funnels.filter(f => f.id !== deleting.id).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              <div className="flex gap-2">
                <button onClick={confirmDelete} disabled={saving} className="flex-1 bg-red-600 text-white rounded-lg py-2 text-sm font-bold disabled:opacity-50">{saving ? 'Eliminando…' : 'Eliminar embudo'}</button>
                <button onClick={() => { setDeleting(null); setError(null); }} className="px-4 border border-gray-200 rounded-lg text-sm font-bold text-gray-600">Cancelar</button>
              </div>
            </div>
          ) : draft ? (
            <div className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1">Nombre *</label>
                <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm" placeholder="Ej. Nuevos clientes" />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1">Etapas (probabilidad de cierre %)</label>
                <div className="space-y-2">
                  {draft.stages.map((s, i) => (
                    <div key={i} className="border border-gray-100 rounded-lg p-2 bg-gray-50/50 space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <input value={s.name} onChange={e => setStage(i, { name: e.target.value })} className="flex-1 min-w-0 border border-gray-200 rounded px-2 py-1.5 text-sm" placeholder="Nombre de la etapa" />
                        <input type="number" min={0} max={100} value={s.probability} onChange={e => setStage(i, { probability: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} className="w-16 border border-gray-200 rounded px-2 py-1.5 text-sm text-right" title="Probabilidad %" />
                        <button onClick={() => moveStage(i, -1)} disabled={i === 0} className="p-1 text-gray-400 hover:text-gray-700 disabled:opacity-30"><ArrowUp size={14} /></button>
                        <button onClick={() => moveStage(i, 1)} disabled={i === draft.stages.length - 1} className="p-1 text-gray-400 hover:text-gray-700 disabled:opacity-30"><ArrowDown size={14} /></button>
                        <button onClick={() => setDraft({ ...draft, stages: draft.stages.filter((_, idx) => idx !== i) })} disabled={draft.stages.length <= 1} className="p-1 text-red-400 hover:text-red-600 disabled:opacity-30"><Trash2 size={14} /></button>
                      </div>
                      <input value={s.description} onChange={e => setStage(i, { description: e.target.value })} className="w-full border border-gray-200 rounded px-2 py-1 text-xs" placeholder="Descripción (opcional)" />
                    </div>
                  ))}
                </div>
                <button onClick={() => setDraft({ ...draft, stages: [...draft.stages, { id: null, name: '', probability: 50, description: '' }] })} className="mt-2 text-xs font-bold text-blue-600 hover:underline flex items-center gap-1"><Plus size={13} /> Añadir etapa</button>
              </div>

              {candidates.size > 0 && (
                <div>
                  <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1">Miembros con acceso</label>
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from(candidates.entries()).map(([id, name]) => {
                      const on = draft.memberIds.includes(id);
                      return (
                        <button key={id} onClick={() => setDraft({ ...draft, memberIds: on ? draft.memberIds.filter(m => m !== id) : [...draft.memberIds, id] })}
                          className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${on ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-200'}`}>
                          {on && <Check size={11} className="inline mr-1" />}{name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {draft.id && (
                <div>
                  <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1">Días para considerar una oportunidad estancada</label>
                  <input type="number" min={0} max={365} value={draft.rottingDays} onChange={e => setDraft({ ...draft, rottingDays: e.target.value })} className="w-28 border border-gray-200 rounded-lg px-3 py-2 text-sm" placeholder="Sin límite" />
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button onClick={save} disabled={saving} className="flex-1 bg-blue-600 text-white rounded-lg py-2.5 text-sm font-bold disabled:opacity-50">{saving ? 'Guardando…' : draft.id ? 'Guardar cambios' : 'Crear embudo'}</button>
                <button onClick={() => { setDraft(null); setError(null); }} className="px-4 border border-gray-200 rounded-lg text-sm font-bold text-gray-600">Cancelar</button>
              </div>
            </div>
          ) : (
            <>
              {funnels.map(f => (
                <div key={f.id} className="border border-gray-100 rounded-xl p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-gray-800 truncate">{f.name}</p>
                    <p className="text-[11px] text-gray-400">{(f.stages || []).length} etapas · {(f.members || []).length} miembros{f.rottingDays ? ` · estancada a los ${f.rottingDays} d` : ''}</p>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button onClick={() => startEdit(f)} className="p-2 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50" title="Editar"><Pencil size={14} /></button>
                    <button onClick={() => { setDeleting(f); setReassignTo(''); setError(null); }} className="p-2 rounded-lg border border-red-100 text-red-500 hover:bg-red-50" title="Eliminar"><Trash2 size={14} /></button>
                  </div>
                </div>
              ))}
              <button onClick={() => { setError(null); setDraft(emptyDraft()); }} className="w-full border-2 border-dashed border-gray-200 rounded-xl py-3 text-sm font-bold text-blue-600 hover:bg-blue-50/40 flex items-center justify-center gap-1.5"><Plus size={16} /> Nuevo embudo</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
