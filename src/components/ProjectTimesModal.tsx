import { useEffect, useMemo, useState } from 'react';
import { CheckSquare, Clock, Pencil, Send, Trash2, User } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { TIME_STATUS_LABEL, projectsService, type Project, type ProjectUser, type Task, type TimeEntry } from '../services/projects';
import { formatSafeDate, toDateInputValue } from '../lib/dateUtils';
import { stripHtml } from '../lib/format';
import { Spinner } from './Spinner';
import { TimeEntryModal } from './TimeEntryModal';
import { ErrorBox, Modal } from './ui';

const STATUS_CLS: Record<string, string> = {
  approved: 'bg-green-50 text-green-700',
  submitted: 'bg-blue-50 text-blue-700',
  returned: 'bg-amber-50 text-amber-800',
};

const formatDuration = (seconds: number) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : m > 0 ? `${m}m` : `${seconds}s`;
};

export function ProjectTimesModal({ project, tasks, users, onClose, onChanged }: {
  project: Project; tasks: Task[]; users: ProjectUser[]; onClose: () => void; onChanged: () => void;
}) {
  const { holdedApiKey, holdedUserId } = useAppContext();
  const [times, setTimes] = useState<TimeEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<TimeEntry | null>(null);
  const canLog = project.modules.includes('time');
  const [adding, setAdding] = useState(false);

  const load = () => projectsService.getProjectTimes(holdedApiKey, project.id)
    .then(setTimes).catch(e => setError(e.message)).finally(() => setLoading(false));
  useEffect(() => { void load(); }, [holdedApiKey, project.id]);

  const act = async (entry: TimeEntry, action: () => Promise<unknown>, reload = false) => {
    setBusyId(entry.id);
    setError(null);
    try {
      await action();
      if (reload) await load();
      else setTimes(prev => prev.filter(t => t.id !== entry.id));
      onChanged();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const days = useMemo(() => {
    const map = new Map<string, TimeEntry[]>();
    times.forEach(t => map.set(t.date, [...(map.get(t.date) || []), t]));
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [times]);
  const sum = (items: TimeEntry[]) => items.reduce((n, t) => n + t.duration, 0);

  if (editing || adding) {
    return (
      <TimeEntryModal
        entry={editing || undefined} projectId={project.id} taskId={null} title={project.name} defaultDate={toDateInputValue(new Date())}
        onClose={() => { setEditing(null); setAdding(false); }}
        onSaved={() => { void load(); onChanged(); }}
      />
    );
  }

  return (
    <Modal title="Tiempos del proyecto" subtitle={project.name} icon={<Clock size={18} />} onClose={onClose} wide>
      <div className="p-6 overflow-y-auto space-y-4">
        {error && <ErrorBox>{error}</ErrorBox>}
        <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 flex items-center justify-between gap-3">
          <p className="text-xl font-bold font-mono text-gray-800">{formatDuration(sum(times))}
            <span className="block text-[11px] font-sans font-medium text-gray-500">{times.length} registro{times.length === 1 ? '' : 's'}</span>
          </p>
          <button type="button" onClick={() => setAdding(true)} disabled={!canLog} title={canLog ? '' : 'Este proyecto no tiene activado el módulo de tiempo en Holded'} className="px-3 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold disabled:opacity-40">
            Imputar al proyecto
          </button>
        </div>
        {!canLog && <p className="text-xs text-amber-700">El módulo de tiempo de este proyecto está desactivado en Holded, así que no admite horas nuevas.</p>}
        {loading ? <Spinner /> : days.length === 0 && !error ? (
          <p className="text-center py-10 text-xs text-gray-500">No hay registros de tiempo en este proyecto.</p>
        ) : days.map(([day, items]) => (
          <section key={day} className="border border-gray-200 rounded-xl overflow-hidden">
            <h4 className="bg-gray-50 px-4 py-2.5 border-b border-gray-100 flex justify-between text-xs font-bold text-gray-800">
              <span className="first-letter:uppercase">{formatSafeDate(day, "EEEE, d 'de' MMMM yyyy", undefined, day)}</span>
              <span className="font-mono text-blue-700">{formatDuration(sum(items))}</span>
            </h4>
            <ul className="divide-y divide-gray-100">
              {items.map(t => {
                const task = tasks.find(x => x.id === t.taskId);
                const mine = t.userId === holdedUserId;
                const busy = busyId === t.id;
                return (
                  <li key={t.id} className="p-3.5 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap text-[11px]">
                        <span className="font-bold font-mono text-blue-600">{formatDuration(t.duration)}</span>
                        <span className={`px-1.5 py-0.5 rounded font-semibold ${STATUS_CLS[t.status] || 'bg-gray-100 text-gray-600'}`}>{TIME_STATUS_LABEL[t.status] || t.status}</span>
                        {t.billed && <span className="px-1.5 py-0.5 rounded font-semibold bg-gray-100 text-gray-600">Facturado</span>}
                        <span className="text-gray-500 flex items-center gap-1"><User size={11} />{users.find(u => u.id === t.userId)?.name || 'Usuario'}</span>
                      </div>
                      {task && <p className="text-xs font-semibold text-gray-800 flex items-center gap-1"><CheckSquare size={12} className="text-blue-500 shrink-0" />{stripHtml(task.name)}</p>}
                      {t.description && <p className="text-xs text-gray-600 whitespace-pre-line">{stripHtml(t.description)}</p>}
                      {t.returnNote && <p className="text-xs text-amber-800">Motivo de la devolución: {t.returnNote}</p>}
                    </div>
                    {mine && !t.billed && (
                      <div className="flex gap-1 shrink-0">
                        {t.status === 'returned' && (
                          <button type="button" disabled={busy} title="Volver a enviar a revisión" aria-label="Volver a enviar a revisión" onClick={() => act(t, () => projectsService.submitTimes(holdedApiKey, [t.id]), true)} className="p-2 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-blue-50 disabled:opacity-40"><Send size={14} /></button>
                        )}
                        <button type="button" disabled={busy} title="Editar" aria-label="Editar registro" onClick={() => setEditing(t)} className="p-2 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-blue-50 disabled:opacity-40"><Pencil size={14} /></button>
                        <button type="button" disabled={busy} title="Eliminar" aria-label="Eliminar registro" onClick={() => { if (window.confirm('¿Eliminar este registro de tiempo de Holded?')) void act(t, () => projectsService.deleteTime(holdedApiKey, t.id)); }} className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40"><Trash2 size={14} /></button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </Modal>
  );
}
