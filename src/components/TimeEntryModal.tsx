import { useState, type FormEvent } from 'react';
import { Clock } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { projectsService, type TimeEntry } from '../services/projects';
import { ErrorBox, Field, FormButtons, Modal, inputCls } from './ui';

/** Alta (sin `entry`) o edición de un registro de tiempo propio. */
export function TimeEntryModal({ entry, projectId, taskId, title, defaultDate, onClose, onSaved }: {
  entry?: TimeEntry; projectId: string; taskId: string | null; title: string; defaultDate: string;
  onClose: () => void; onSaved: (entry: TimeEntry) => void;
}) {
  const { holdedApiKey, holdedUserId } = useAppContext();
  const [description, setDescription] = useState(entry?.description || '');
  const [date, setDate] = useState(entry?.date || defaultDate);
  const [hours, setHours] = useState(Math.floor((entry?.duration || 0) / 3600));
  const [minutes, setMinutes] = useState(Math.floor(((entry?.duration || 0) % 3600) / 60));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    let seconds = hours * 3600 + minutes * 60;
    // El formulario no enseña los segundos: si no se toca la duración, se conserva la exacta
    if (entry && seconds === entry.duration - (entry.duration % 60)) seconds = entry.duration;
    if (seconds <= 0) return setError('Indica un tiempo mayor que 0');
    setSaving(true);
    setError(null);
    try {
      if (entry) {
        await projectsService.updateTime(holdedApiKey, entry.id, {
          ...(date !== entry.date ? { date } : {}),
          ...(seconds !== entry.duration ? { duration_seconds: seconds } : {}),
          ...(description.trim() !== entry.description ? { description: description.trim() || null } : {}),
        });
        onSaved({ ...entry, date, duration: seconds, description: description.trim() });
      } else {
        const { id } = await projectsService.addTime(holdedApiKey, { projectId, taskId, date, seconds, description: description.trim() });
        onSaved({ id, projectId, taskId, userId: String(holdedUserId), date, duration: seconds, description: description.trim(), status: 'submitted', returnNote: null, billed: false });
      }
      onClose();
    } catch (err: any) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <Modal title={entry ? 'Editar registro de tiempo' : 'Imputar tiempo'} subtitle={title} icon={<Clock size={18} />} onClose={onClose}>
      <form onSubmit={submit} className="p-6 overflow-y-auto space-y-4">
        {error && <ErrorBox>{error}</ErrorBox>}
        <Field label="Descripción del trabajo" required={!entry}>
          <textarea required={!entry} value={description} onChange={e => setDescription(e.target.value)} className={`${inputCls} min-h-[80px]`} placeholder="En qué has estado trabajando" />
        </Field>
        <Field label="Fecha"><input type="date" required value={date} onChange={e => setDate(e.target.value)} className={inputCls} /></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Horas"><input type="number" min={0} max={999} value={hours} onChange={e => setHours(parseInt(e.target.value, 10) || 0)} className={inputCls} /></Field>
          <Field label="Minutos"><input type="number" min={0} max={59} value={minutes} onChange={e => setMinutes(parseInt(e.target.value, 10) || 0)} className={inputCls} /></Field>
        </div>
        <FormButtons onCancel={onClose} saving={saving} disabled={!hours && !minutes} label="Guardar en Holded" />
      </form>
    </Modal>
  );
}
