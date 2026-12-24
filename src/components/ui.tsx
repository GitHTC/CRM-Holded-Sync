import type { ReactNode } from 'react';
import { AlertCircle, Trash2, X } from 'lucide-react';

export const inputCls =
  'w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-medium bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-60';

export function Field({ label, required, hint, children }: { label: string; required?: boolean; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-bold text-gray-600 uppercase tracking-wider mb-1.5">
        {label} {required && <span className="text-red-500">*</span>}
      </span>
      {children}
      {hint && <span className="block text-[11px] text-gray-400 mt-1">{hint}</span>}
    </label>
  );
}

export function Modal({ title, subtitle, icon, onClose, wide, children }: {
  title: string; subtitle?: string; icon: ReactNode; onClose: () => void; wide?: boolean; children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div role="dialog" aria-label={title} className={`bg-white rounded-2xl shadow-2xl w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} max-h-[90vh] flex flex-col overflow-hidden`}>
        <div className="bg-gray-50/80 px-6 py-4 border-b border-gray-100 flex justify-between items-center gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-100 shrink-0">{icon}</div>
            <div className="min-w-0">
              <h3 className="font-bold text-sm text-gray-800 leading-tight">{title}</h3>
              {subtitle && <p className="text-xs text-gray-400 font-medium truncate">{subtitle}</p>}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="w-8 h-8 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 flex items-center justify-center shrink-0">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="p-3 bg-red-50 text-red-700 rounded-xl text-xs flex items-start gap-2">
      <AlertCircle size={15} className="shrink-0 mt-px" />
      <span className="break-words min-w-0">{children}</span>
    </div>
  );
}

export function ToggleChips({ options, selected, onChange }: {
  options: { id: string; label: string }[]; selected: string[]; onChange: (ids: string[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(o => {
        const on = selected.includes(o.id);
        return (
          <button
            key={o.id} type="button" aria-pressed={on}
            onClick={() => onChange(on ? selected.filter(id => id !== o.id) : [...selected, o.id])}
            className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${on ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function DeleteConfirm({ label, question, confirming, busy, onAsk, onCancel, onConfirm }: {
  label: string; question: string; confirming: boolean; busy: boolean; onAsk: () => void; onCancel: () => void; onConfirm: () => void;
}) {
  if (!confirming) {
    return (
      <button type="button" onClick={onAsk} className="text-red-500 hover:text-red-700 text-xs font-bold flex items-center gap-1.5">
        <Trash2 size={14} /> {label}
      </button>
    );
  }
  return (
    <div className="flex items-center gap-2 w-full bg-red-50 p-2.5 rounded-xl border border-red-100">
      <span className="text-xs font-bold text-red-700 flex-1">{question}</span>
      <button type="button" onClick={onConfirm} disabled={busy} className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-bold disabled:opacity-50">
        {busy ? 'Eliminando…' : 'Sí, eliminar'}
      </button>
      <button type="button" onClick={onCancel} className="px-2.5 py-1 bg-white border border-gray-200 text-gray-600 rounded-lg text-xs font-bold">No</button>
    </div>
  );
}

export function FormButtons({ onCancel, saving, disabled, label }: { onCancel: () => void; saving: boolean; disabled?: boolean; label: string }) {
  return (
    <div className="pt-2 flex gap-3">
      <button type="button" onClick={onCancel} className="flex-1 bg-white border border-gray-200 text-gray-500 py-2.5 rounded-xl font-bold text-xs hover:bg-gray-50">Cancelar</button>
      <button type="submit" disabled={saving || disabled} className="flex-1 bg-blue-600 text-white py-2.5 rounded-xl font-bold text-xs hover:bg-blue-700 shadow-md disabled:opacity-50">
        {saving ? 'Guardando…' : label}
      </button>
    </div>
  );
}
