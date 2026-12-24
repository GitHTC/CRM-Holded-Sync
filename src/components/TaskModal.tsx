import { useEffect, useState, type FormEvent } from 'react';
import { CheckSquare, MessageSquare, Plus } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import {
  projectsService, isDoneStatus, optionLabel, parseHoldedNumber, statusForKind,
  type Project, type ProjectUser, type Task, type TaskComment, type TaskInput, type TaskOption, type TaskSettings,
} from '../services/projects';
import { formatSafeDate } from '../lib/dateUtils';
import { sanitizeHtml, stripHtml } from '../lib/format';
import { DeleteConfirm, ErrorBox, Field, FormButtons, Modal, ToggleChips, inputCls } from './ui';

interface Props {
  /** Tarea que se edita; null para crear una nueva en `projectId`. */
  task: Task | null;
  projectId: string;
  projects: Project[];
  settings: TaskSettings;
  users: ProjectUser[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const toHtml = (text: string) => text.trim().split(/\n/).map(l => `<p>${escapeHtml(l)}</p>`).join('');

const formFrom = (t: Task | null, me: string) => ({
  name: t ? stripHtml(t.name) : '',
  description: stripHtml(t?.description || ''),
  status: t?.status || '',
  type: t?.type || '',
  priority: t?.priority || '',
  assigneeIds: t ? t.assigneeIds : [me],
  tags: t?.tags || [],
  startDate: t?.startDate || '',
  dueDate: t?.dueDate || '',
  estimatedHours: t?.estimatedHours ?? '',
});
type Form = ReturnType<typeof formFrom>;

/** Solo los campos que ha cambiado el usuario: así no se pisa lo que otro haya cambiado en Holded. */
function changes(form: Form, base: Form, creating: boolean): TaskInput {
  const out: TaskInput = {};
  const differs = (k: keyof Form) => JSON.stringify(form[k]) !== JSON.stringify(base[k]);
  if (creating || differs('name')) out.name = form.name.trim();
  if (differs('description')) out.description = form.description.trim() ? toHtml(form.description) : '';
  if (differs('status') && form.status) out.status = form.status;
  if (differs('type') && form.type) out.type = form.type;
  if (differs('priority')) out.priority = form.priority || null;
  if (creating ? form.assigneeIds.length > 0 : differs('assigneeIds')) out.assignee_ids = form.assigneeIds;
  if (differs('tags')) out.tags = form.tags;
  if (differs('startDate')) out.start_date = form.startDate || null;
  if (differs('dueDate')) out.due_date = form.dueDate || null;
  if (differs('estimatedHours')) out.estimated_hours = form.estimatedHours.trim() || null;
  return out;
}

export function TaskModal({ task, projectId, projects, settings, users, onClose, onSaved }: Props) {
  const { holdedApiKey, holdedUserId } = useAppContext();
  const project = projects.find(p => p.id === projectId);
  // Holded solo admite como responsables a miembros del proyecto
  const memberIds = new Set([...(project?.members || []).map(m => m.user_id), ...(task?.assigneeIds || [])]);
  const members = users.filter(u => memberIds.has(u.id));
  const me = holdedUserId && memberIds.has(holdedUserId) ? holdedUserId : '';

  const initial = formFrom(task, me);
  if (!me && !task) initial.assigneeIds = [];
  const [base, setBase] = useState<Form>(initial);
  const [form, setForm] = useState<Form>(initial);
  const [full, setFull] = useState<Task | null>(null);
  const [loading, setLoading] = useState(Boolean(task));
  const [comments, setComments] = useState<TaskComment[] | null>(null);
  const [newSubtask, setNewSubtask] = useState('');
  const [moveTo, setMoveTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm(f => ({ ...f, [key]: value }));

  // El listado no trae descripción, subtareas ni la versión actual: se lee la tarea completa.
  const load = async () => {
    if (!task) return;
    try {
      const t = await projectsService.getTask(holdedApiKey, task.id);
      const fresh = formFrom(t, me);
      setFull(t);
      setBase(fresh);
      setForm(fresh);
    } catch (e: any) {
      setError('No se pudo cargar la tarea: ' + e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const run = async (action: () => Promise<unknown>, message: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      if (message) { onSaved(message); onClose(); }
    } catch (e: any) {
      setError(/ 409\b/.test(e.message) ? 'Alguien ha cambiado esta tarea en Holded mientras la editabas. Ciérrala y vuelve a abrirla para ver los datos actuales.' : e.message);
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return setError('La tarea necesita un nombre');
    if (form.startDate && form.dueDate && form.dueDate < form.startDate) return setError('La fecha límite no puede ser anterior a la de inicio');
    if (form.estimatedHours.trim() && parseHoldedNumber(form.estimatedHours) === null) return setError('Las horas estimadas deben ser un número');
    const input = changes(form, base, !task);
    if (!task) {
      // Al crear, Holded no admite la estimación: se añade con un segundo cambio
      const { estimated_hours, ...rest } = input;
      return void run(async () => {
        const created = await projectsService.createTask(holdedApiKey, { ...rest, name: form.name.trim(), project_id: projectId });
        if (estimated_hours && created?.id) {
          await projectsService.updateTask(holdedApiKey, created.id, { estimated_hours })
            .catch(() => alert('La tarea se ha creado, pero no se pudo guardar la estimación de horas.'));
        }
      }, 'Tarea creada en Holded');
    }
    if (Object.keys(input).length === 0) return onClose();
    void run(() => projectsService.updateTask(holdedApiKey, task.id, { ...input, version: full?.version ?? null }), 'Tarea actualizada en Holded');
  };

  const addSubtask = () => {
    const name = newSubtask.trim();
    if (!task || !name) return;
    void run(async () => {
      await projectsService.createTask(holdedApiKey, { project_id: projectId, parent_id: task.id, name });
      setNewSubtask('');
      const t = await projectsService.getTask(holdedApiKey, task.id);
      setFull(t);
      onSaved('Subtarea creada en Holded');
    }, null);
  };

  const toggleSubtask = (id: string, done: boolean) => {
    const status = statusForKind(settings, done ? 'done' : 'todo');
    if (!status || !task) return;
    void run(async () => {
      await projectsService.updateTask(holdedApiKey, id, { status });
      setFull(await projectsService.getTask(holdedApiKey, task.id));
      onSaved(done ? 'Subtarea completada' : 'Subtarea reabierta');
    }, null);
  };

  const showComments = () => {
    if (!task) return;
    projectsService.getTaskComments(holdedApiKey, task.id).then(setComments).catch(e => setError(e.message));
  };

  const select = (key: 'status' | 'type' | 'priority', options: TaskOption[], empty: string | null) => (
    <select value={form[key]} onChange={e => set(key, e.target.value)} className={inputCls}>
      {empty !== null && <option value="">{empty}</option>}
      {options.map(o => <option key={o.id} value={o.id}>{optionLabel(o)}</option>)}
    </select>
  );
  const userName = (id: string) => users.find(u => u.id === id)?.name || 'Usuario';
  const renderComment = (c: TaskComment, reply = false) => (
    <div key={c.id} className={reply ? 'ml-4 mt-2' : 'border border-gray-100 rounded-lg p-2.5'}>
      <p className="text-[11px] text-gray-400"><b className="text-gray-600">{userName(c.author_id)}</b> · {formatSafeDate(c.created_at, 'd MMM yyyy, HH:mm')}</p>
      <div className="text-xs text-gray-700 mt-0.5" dangerouslySetInnerHTML={{ __html: sanitizeHtml(c.body) }} />
      {(c.replies || []).map(r => renderComment(r, true))}
    </div>
  );

  return (
    <Modal title={task ? 'Editar tarea' : 'Nueva tarea'} subtitle={[project?.name, full?.parentName && `subtarea de ${full.parentName}`].filter(Boolean).join(' · ')} icon={<CheckSquare size={18} />} onClose={onClose}>
      <form onSubmit={submit} className="p-6 overflow-y-auto space-y-4">
        {error && <ErrorBox>{error}</ErrorBox>}
        <fieldset disabled={loading || busy} className="space-y-4">
          <Field label="Nombre" required>
            <input required maxLength={500} value={form.name} onChange={e => set('name', e.target.value)} className={inputCls} />
          </Field>
          <Field label="Descripción">
            <textarea value={form.description} onChange={e => set('description', e.target.value)} placeholder={loading ? 'Cargando…' : ''} className={`${inputCls} min-h-[70px]`} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Estado">{select('status', settings.statuses, task ? null : 'Por defecto')}</Field>
            <Field label="Prioridad">{select('priority', settings.priorities, 'Sin prioridad')}</Field>
            <Field label="Tipo">{select('type', settings.types, task ? null : 'Por defecto')}</Field>
            <Field label="Horas estimadas">
              <input inputMode="decimal" value={form.estimatedHours} onChange={e => set('estimatedHours', e.target.value)} className={inputCls} placeholder="Sin estimar" />
            </Field>
            <Field label="Inicio"><input type="date" value={form.startDate} onChange={e => set('startDate', e.target.value)} className={inputCls} /></Field>
            <Field label="Fecha límite"><input type="date" value={form.dueDate} onChange={e => set('dueDate', e.target.value)} className={inputCls} /></Field>
          </div>
          {members.length > 0 && (
            <div>
              <p className="text-xs font-bold text-gray-600 uppercase tracking-wider mb-1.5">Responsables</p>
              <ToggleChips options={members.map(u => ({ id: u.id, label: u.name }))} selected={form.assigneeIds} onChange={ids => set('assigneeIds', ids)} />
            </div>
          )}
          {settings.tags.length > 0 && (
            <div>
              <p className="text-xs font-bold text-gray-600 uppercase tracking-wider mb-1.5">Etiquetas</p>
              <ToggleChips options={settings.tags.map(t => ({ id: t.id, label: optionLabel(t) }))} selected={form.tags} onChange={ids => set('tags', ids)} />
            </div>
          )}
        </fieldset>
        <p className="text-[11px] text-gray-400">Cada proyecto tiene activados solo algunos estados, tipos, prioridades y etiquetas. Si eliges uno que no lo está, Holded avisará al guardar.</p>

        {task && full && (
          <div className="border-t border-gray-100 pt-4 space-y-4">
            {!full.parentId && (
              <div>
                <p className="text-xs font-bold text-gray-600 uppercase tracking-wider mb-1.5">Subtareas ({full.subtaskCounts.total})</p>
                <div className="space-y-1">
                  {(full.subtasks || []).map(s => {
                    const done = isDoneStatus(settings, s.status);
                    return (
                      <label key={s.id} className="flex items-center gap-2 text-xs text-gray-700">
                        <input type="checkbox" checked={done} disabled={busy} onChange={() => toggleSubtask(s.id, !done)} className="accent-blue-600" />
                        <span className={done ? 'line-through text-gray-400' : ''}>{stripHtml(s.name)}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="flex gap-2 mt-2">
                  <input value={newSubtask} onChange={e => setNewSubtask(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addSubtask(); } }} placeholder="Nueva subtarea" aria-label="Nueva subtarea" className={inputCls} />
                  <button type="button" onClick={addSubtask} disabled={busy || !newSubtask.trim()} aria-label="Añadir subtarea" className="px-3 rounded-xl border border-gray-200 text-blue-600 disabled:opacity-40"><Plus size={14} /></button>
                </div>
              </div>
            )}
            {full.commentCount > 0 && (comments === null ? (
              <button type="button" onClick={showComments} className="text-xs font-bold text-blue-600 hover:underline flex items-center gap-1.5">
                <MessageSquare size={13} /> Ver {full.commentCount} comentario{full.commentCount === 1 ? '' : 's'}
              </button>
            ) : (
              <div className="space-y-2">
                <p className="text-xs font-bold text-gray-600 uppercase tracking-wider">Comentarios</p>
                {comments.map(c => renderComment(c))}
              </div>
            ))}
            <Field label="Mover a otro proyecto" hint="Se mueven también sus subtareas y comentarios. Se quitan los responsables que no estén en el proyecto de destino.">
              <div className="flex gap-2">
                <select value={moveTo} onChange={e => setMoveTo(e.target.value)} className={inputCls}>
                  <option value="">Elegir proyecto…</option>
                  {projects.filter(p => p.id !== projectId).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <button type="button" disabled={!moveTo || busy} onClick={() => run(() => projectsService.transferTask(holdedApiKey, task.id, moveTo), 'Tarea movida de proyecto')} className="px-3 rounded-xl border border-gray-200 text-xs font-bold text-gray-600 disabled:opacity-40">Mover</button>
              </div>
            </Field>
            <DeleteConfirm
              label="Eliminar tarea"
              question={full.subtaskCounts.total > 0 ? `¿Eliminar la tarea y sus ${full.subtaskCounts.total} subtareas?` : '¿Eliminar la tarea?'}
              confirming={confirmDelete} busy={busy}
              onAsk={() => setConfirmDelete(true)} onCancel={() => setConfirmDelete(false)}
              onConfirm={() => run(() => projectsService.deleteTask(holdedApiKey, task.id), 'Tarea eliminada')}
            />
          </div>
        )}
        <FormButtons onCancel={onClose} saving={busy} disabled={loading || !form.name.trim() || Boolean(task && !full)} label={task ? 'Guardar cambios' : 'Crear tarea'} />
      </form>
    </Modal>
  );
}
