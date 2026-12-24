import { useEffect, useState, type FormEvent } from 'react';
import { Calendar, MapPin, Pencil, Pin, Plus, Trash2, User } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { crmService, type DealActivity, type DealActivityInput, type DealNote } from '../services/holded';
import { formatSafeDate, toDateInputValue, toHoldedDateTime, toHoldedUtcMidnight } from '../lib/dateUtils';
import { sanitizeHtml, stripHtml } from '../lib/format';
import { ErrorBox, Field, inputCls } from './ui';

export interface Person { id: string; name: string; }

/** Lista paginada de una oportunidad, con recarga tras cada cambio. */
function useDealList<T extends { id: string }>(load: (cursor?: string) => Promise<{ items: T[]; cursor: string | null }>, dealId: string) {
  const [items, setItems] = useState<T[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = async () => { const p = await load(); setItems(p.items); setCursor(p.cursor); };
  useEffect(() => {
    let cancelled = false;
    setItems(null);
    setError(null);
    load().then(p => { if (!cancelled) { setItems(p.items); setCursor(p.cursor); } })
      .catch(e => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [dealId]);

  /** Ejecuta un cambio en Holded y vuelve a leer la lista. Devuelve si el cambio se guardó. */
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    let saved = false;
    try {
      await action();
      saved = true;
      await reload();
    } catch (e: any) {
      setError(saved ? `Guardado, pero no se pudo actualizar la lista: ${e.message}` : e.message);
    } finally {
      setBusy(false);
    }
    return saved;
  };
  const more = async () => {
    if (!cursor) return;
    setBusy(true);
    try {
      const p = await load(cursor);
      setItems(prev => [...(prev || []), ...p.items]);
      setCursor(p.cursor);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return { items, error, busy, run, more: cursor ? more : null };
}

const iconBtn = 'p-1.5 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-blue-50 disabled:opacity-40';

function Notes({ dealId }: { dealId: string }) {
  const { holdedApiKey, profile } = useAppContext();
  const { items, error, busy, run, more } = useDealList<DealNote>(c => crmService.getNotes(holdedApiKey, dealId, c), dealId);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);

  const add = async () => {
    // Holded pone como autor al titular de la clave: se firma para saber quién la ha escrito
    const body = profile?.name ? `${text.trim()}\n— ${profile.name}` : text.trim();
    if (await run(() => crmService.addNote(holdedApiKey, dealId, body))) setText('');
  };
  const saveEdit = async () => {
    if (editing && await run(() => crmService.updateNote(holdedApiKey, dealId, editing.id, editing.text.trim()))) setEditing(null);
  };

  return (
    <div className="space-y-3">
      {error && <ErrorBox>{error}</ErrorBox>}
      <div className="space-y-2">
        <textarea value={text} onChange={e => setText(e.target.value)} maxLength={19000} placeholder="Escribe una nota…" aria-label="Nueva nota" className={`${inputCls} min-h-[60px]`} />
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] text-gray-400">Se firma con tu nombre, porque Holded la registra a nombre del titular de la cuenta.</p>
          <button type="button" onClick={add} disabled={busy || !text.trim()} className="shrink-0 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold disabled:opacity-40">Añadir nota</button>
        </div>
      </div>
      {items === null ? !error && <p className="text-xs text-gray-400">Cargando notas…</p>
        : items.length === 0 ? <p className="text-xs text-gray-400">Sin notas todavía.</p>
        : items.map(n => (
          <article key={n.id} className="border border-gray-100 rounded-xl p-3">
            <header className="flex items-center justify-between gap-2 text-[11px] text-gray-400">
              <span className="flex items-center gap-1">{n.pinned && <Pin size={11} aria-label="Fijada" />}{n.author?.name} · {formatSafeDate(n.created_at, 'd MMM yyyy, HH:mm')}{n.updated_at ? ' · editada' : ''}</span>
              <span className="flex">
                <button type="button" disabled={busy} aria-label="Editar nota" title="Editar" className={iconBtn} onClick={() => setEditing({ id: n.id, text: stripHtml(n.body) })}><Pencil size={13} /></button>
                <button type="button" disabled={busy} aria-label="Eliminar nota" title="Eliminar" className={iconBtn} onClick={() => { if (window.confirm('¿Eliminar esta nota de Holded? No se puede deshacer.')) void run(() => crmService.deleteNote(holdedApiKey, dealId, n.id)); }}><Trash2 size={13} /></button>
              </span>
            </header>
            {editing?.id === n.id ? (
              <div className="mt-2 space-y-2">
                <textarea value={editing.text} maxLength={20000} onChange={e => setEditing({ ...editing, text: e.target.value })} aria-label="Texto de la nota" className={`${inputCls} min-h-[60px]`} />
                <div className="flex gap-2">
                  <button type="button" onClick={saveEdit} disabled={busy || !editing.text.trim()} className="px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-bold disabled:opacity-40">Guardar</button>
                  <button type="button" onClick={() => setEditing(null)} className="px-3 py-1 rounded-lg border border-gray-200 text-xs font-bold text-gray-600">Cancelar</button>
                </div>
              </div>
            ) : <p className="text-sm text-gray-700 whitespace-pre-line break-words">{stripHtml(n.body)}</p>}
          </article>
        ))}
      {more && <button type="button" onClick={more} disabled={busy} className="text-xs font-bold text-blue-600">Ver más</button>}
    </div>
  );
}

// La API no da la lista de tipos de la cuenta: se ofrecen los que documenta Holded y los que ya se usen
const TYPE_LABEL: Record<string, string> = { call: 'Llamada', meeting: 'Reunión' };
const DAY = 86_400_000;
const localTime = (iso: string) => formatSafeDate(iso, 'HH:mm');
const utcDay = (iso: string, offset = 0) => new Date(new Date(iso).getTime() + offset).toISOString().slice(0, 10);

const activityForm = (a: DealActivity | null, me: string, contactId: string) => ({
  title: a?.title || '',
  typeKey: a?.type_key || '',
  allDay: a?.all_day || false,
  startDay: a ? (a.all_day ? utcDay(a.start_date_time) : toDateInputValue(new Date(a.start_date_time))) : toDateInputValue(new Date()),
  // En las de día completo el fin es la medianoche posterior al último día
  endDay: a?.end_date_time ? (a.all_day ? utcDay(a.end_date_time, -DAY) : toDateInputValue(new Date(a.end_date_time))) : '',
  start: a && !a.all_day ? localTime(a.start_date_time) : '09:00',
  end: a && !a.all_day && a.end_date_time && a.end_date_time !== a.start_date_time ? localTime(a.end_date_time) : '',
  ownerId: a ? a.owner?.id || '' : me,
  contactId: a ? a.contact?.id || '' : contactId,
  location: a?.location || '',
  notes: stripHtml(a?.notes || ''),
});
type ActivityFormData = ReturnType<typeof activityForm>;

function toInput(f: ActivityFormData, original: DealActivity | null): DealActivityInput {
  const endDay = f.endDay || f.startDay;
  const iso = (day: string, time: string) => toHoldedDateTime(new Date(`${day}T${time}`));
  const times = f.allDay
    ? { start_date_time: toHoldedUtcMidnight(f.startDay), end_date_time: toHoldedUtcMidnight(endDay, 1) }
    : { start_date_time: iso(f.startDay, f.start), end_date_time: f.end ? iso(endDay, f.end) : null };
  return {
    title: f.title.trim(),
    ...times,
    all_day: f.allDay,
    type_key: f.typeKey || null,
    owner_id: f.ownerId || null,
    contact_id: f.contactId || null,
    location: f.location.trim() || null,
    // Si no se ha tocado, se devuelve tal cual para conservar su formato
    notes: original && f.notes === stripHtml(original.notes || '') ? original.notes : f.notes.trim() || null,
  };
}

function Activities({ dealId, contactId, people }: { dealId: string; contactId: string | null; people: Person[] }) {
  const { holdedApiKey, holdedUserId } = useAppContext();
  const { items, error, busy, run, more } = useDealList<DealActivity>(c => crmService.getActivities(holdedApiKey, dealId, c), dealId);
  const [editing, setEditing] = useState<{ original: DealActivity | null; form: ActivityFormData } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const open = (a: DealActivity | null) => { setFormError(null); setEditing({ original: a, form: activityForm(a, holdedUserId || '', contactId || '') }); };
  const set = (patch: Partial<ActivityFormData>) => setEditing(e => e && { ...e, form: { ...e.form, ...patch } });
  const typeKeys = [...new Set([...Object.keys(TYPE_LABEL), ...(items || []).map(a => a.type_key).filter((k): k is string => Boolean(k))])];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const input = toInput(editing.form, editing.original);
    if (!input.title) return setFormError('La actividad necesita un título');
    if (input.end_date_time && Date.parse(input.end_date_time) <= Date.parse(input.start_date_time)) return setFormError('El fin debe ser posterior al inicio');
    setFormError(null);
    const { original } = editing;
    const saved = await run(() => original
      ? crmService.updateActivity(holdedApiKey, dealId, original.id, input)
      : crmService.addActivity(holdedApiKey, dealId, input));
    if (saved) setEditing(null);
  };

  const f = editing?.form;
  return (
    <div className="space-y-3">
      {error && <ErrorBox>{error}</ErrorBox>}
      {!f ? (
        <button type="button" onClick={() => open(null)} className="w-full border-2 border-dashed border-gray-200 rounded-xl py-2 text-xs font-bold text-blue-600 hover:bg-blue-50/40 flex items-center justify-center gap-1.5"><Plus size={14} /> Nueva actividad</button>
      ) : (
        <form onSubmit={submit} className="border border-gray-200 rounded-xl p-3 space-y-3">
          {formError && <ErrorBox>{formError}</ErrorBox>}
          <Field label="Título" required><input required maxLength={200} autoFocus value={f.title} onChange={e => set({ title: e.target.value })} className={inputCls} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tipo">
              <select value={f.typeKey} onChange={e => set({ typeKey: e.target.value })} className={inputCls}>
                <option value="">Sin tipo</option>
                {typeKeys.map(k => <option key={k} value={k}>{TYPE_LABEL[k] || k}</option>)}
              </select>
            </Field>
            <Field label="Responsable">
              <select value={f.ownerId} onChange={e => set({ ownerId: e.target.value })} className={inputCls}>
                {/* Holded no permite quitar el responsable al editar */}
                {(!editing.original || !editing.original.owner) && <option value="">Sin asignar</option>}
                {f.ownerId && !people.some(p => p.id === f.ownerId) && <option value={f.ownerId}>{editing.original?.owner?.name || 'Yo'}</option>}
                {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <Field label="Día"><input type="date" required value={f.startDay} onChange={e => set({ startDay: e.target.value })} className={inputCls} /></Field>
            <Field label="Último día"><input type="date" min={f.startDay} value={f.endDay} onChange={e => set({ endDay: e.target.value })} className={inputCls} /></Field>
            {!f.allDay && <Field label="Desde"><input type="time" required value={f.start} onChange={e => set({ start: e.target.value })} className={inputCls} /></Field>}
            {!f.allDay && <Field label="Hasta"><input type="time" value={f.end} onChange={e => set({ end: e.target.value })} className={inputCls} /></Field>}
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-gray-600"><input type="checkbox" checked={f.allDay} onChange={e => set({ allDay: e.target.checked })} className="accent-blue-600" /> Todo el día</label>
          <Field label="Lugar"><input maxLength={200} value={f.location} onChange={e => set({ location: e.target.value })} className={inputCls} /></Field>
          <Field label="Notas"><textarea maxLength={20000} value={f.notes} onChange={e => set({ notes: e.target.value })} className={`${inputCls} min-h-[50px]`} /></Field>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="flex-1 bg-blue-600 text-white rounded-lg py-2 text-xs font-bold disabled:opacity-50">{busy ? 'Guardando…' : 'Guardar actividad'}</button>
            <button type="button" onClick={() => setEditing(null)} className="px-4 border border-gray-200 rounded-lg text-xs font-bold text-gray-600">Cancelar</button>
          </div>
        </form>
      )}
      {items === null ? !error && <p className="text-xs text-gray-400">Cargando actividades…</p>
        : items.length === 0 ? <p className="text-xs text-gray-400">Sin actividades todavía.</p>
        : items.map(a => {
          const done = a.status === 'done';
          return (
            <article key={a.id} className="border border-gray-100 rounded-xl p-3 flex items-start gap-2.5">
              <input type="checkbox" checked={done} disabled={busy} aria-label={done ? 'Marcar como pendiente' : 'Marcar como hecha'} title={done ? 'Marcar como pendiente' : 'Marcar como hecha'}
                onChange={() => run(() => crmService.setActivityDone(holdedApiKey, dealId, a.id, !done))} className="mt-0.5 accent-blue-600" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className={`text-sm font-semibold break-words ${done ? 'line-through text-gray-400' : 'text-gray-800'}`}>{a.type_key && <span className="text-[11px] font-medium text-blue-700">{TYPE_LABEL[a.type_key] || a.type_key} · </span>}{a.title}</p>
                <p className="text-[11px] text-gray-500 flex flex-wrap gap-x-3">
                  <span className="flex items-center gap-1"><Calendar size={11} />{a.all_day ? `${formatSafeDate(utcDay(a.start_date_time), 'd MMM yyyy')} · todo el día` : formatSafeDate(a.start_date_time, 'd MMM yyyy, HH:mm')}</span>
                  {a.owner && <span className="flex items-center gap-1"><User size={11} />{a.owner.name}</span>}
                  {a.location && <span className="flex items-center gap-1"><MapPin size={11} />{a.location}</span>}
                </p>
                {a.notes && <div className="text-xs text-gray-600 break-words" dangerouslySetInnerHTML={{ __html: sanitizeHtml(a.notes) }} />}
              </div>
              <span className="flex shrink-0">
                <button type="button" disabled={busy} aria-label="Editar actividad" title="Editar" className={iconBtn} onClick={() => open(a)}><Pencil size={13} /></button>
                <button type="button" disabled={busy} aria-label="Eliminar actividad" title="Eliminar" className={iconBtn} onClick={() => { if (window.confirm('¿Eliminar esta actividad de Holded? No se puede deshacer.')) void run(() => crmService.deleteActivity(holdedApiKey, dealId, a.id)); }}><Trash2 size={13} /></button>
              </span>
            </article>
          );
        })}
      {more && <button type="button" onClick={more} disabled={busy} className="text-xs font-bold text-blue-600">Ver más</button>}
    </div>
  );
}

export function DealActivityPanel({ dealId, contactId, people }: { dealId: string; contactId: string | null; people: Person[] }) {
  // Cada pestaña es una llamada a Holded: solo se carga la que se abre
  const [tab, setTab] = useState<'activities' | 'notes' | null>(null);
  const tabCls = (on: boolean) => `flex-1 py-1.5 rounded-lg text-xs font-bold ${on ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500'}`;
  return (
    <section className="bg-white border border-gray-100 rounded-2xl p-5 shadow-sm space-y-4">
      <div className="flex gap-1 bg-gray-100 rounded-xl p-1">
        <button type="button" aria-pressed={tab === 'activities'} onClick={() => setTab('activities')} className={tabCls(tab === 'activities')}>Actividades</button>
        <button type="button" aria-pressed={tab === 'notes'} onClick={() => setTab('notes')} className={tabCls(tab === 'notes')}>Notas</button>
      </div>
      {tab === 'activities' && <Activities dealId={dealId} contactId={contactId} people={people} />}
      {tab === 'notes' && <Notes dealId={dealId} />}
    </section>
  );
}
