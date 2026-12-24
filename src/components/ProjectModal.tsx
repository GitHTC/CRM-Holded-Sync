import { useState, type FormEvent } from 'react';
import { FolderPlus } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { MODULE_LABEL, PROJECT_STATUS_LABEL, parseHoldedNumber, projectsService, type BillingInput, type Project, type ProjectInput, type ProjectStatus, type ProjectUser } from '../services/projects';
import { ContactPicker, type PickedContact } from './ContactPicker';
import { DeleteConfirm, ErrorBox, Field, FormButtons, Modal, ToggleChips, inputCls } from './ui';

interface Props {
  /** null para crear un proyecto nuevo */
  project: Project | null;
  users: ProjectUser[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function ProjectModal({ project, users, onClose, onSaved }: Props) {
  const { holdedApiKey, holdedUserId } = useAppContext();
  const [name, setName] = useState(project?.name || '');
  const [code, setCode] = useState('');
  const [startDate, setStartDate] = useState(project?.startDate || '');
  const [endDate, setEndDate] = useState(project?.endDate || '');
  const [client, setClient] = useState<PickedContact | null>(project?.client || null);
  const [status, setStatus] = useState<ProjectStatus | ''>(project?.statusIsManual ? project.status : '');
  const [modules, setModules] = useState<string[]>(['work', 'time']);
  const [memberIds, setMemberIds] = useState<string[]>(holdedUserId ? [holdedUserId] : []);
  const [showBilling, setShowBilling] = useState(false);
  const [billing, setBilling] = useState({
    mode: project?.billing.mode || 'hourly',
    price: (project?.billing.mode === 'fixed' ? project.billing.fixed_amount : project?.billing.hourly_price) || '',
    source: 'from_tasks' as BillingInput['planned_hours']['source'],
    hours: '',
  });
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const billingOn = Boolean(project?.modules.includes('billing'));

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onSaved(message);
      onClose();
    } catch (e: any) {
      setError(/ 409\b/.test(e.message) ? 'Alguien ha cambiado este proyecto en Holded. Pulsa «Actualizar» y vuelve a intentarlo.' : e.message);
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('El proyecto necesita un nombre');
    if (startDate && endDate && endDate < startDate) return setError('La fecha de fin no puede ser anterior a la de inicio');
    if (!project) {
      return void run(() => projectsService.createProject(holdedApiKey, {
        name: name.trim(),
        modules,
        ...(code.trim() ? { code: code.trim() } : {}),
        ...(startDate ? { start_date: startDate } : {}),
        ...(endDate ? { end_date: endDate } : {}),
        ...(client ? { client_id: client.id } : {}),
        ...(memberIds.length ? { member_ids: memberIds } : {}),
      }), 'Proyecto creado en Holded');
    }
    const input: ProjectInput = {};
    if (name.trim() !== project.name) input.name = name.trim();
    if (startDate && startDate !== project.startDate) input.start_date = startDate;
    if (endDate !== (project.endDate || '')) input.end_date = endDate || null;
    if ((client?.id || null) !== (project.client?.id || null)) input.client_id = client?.id || null;
    if (status !== (project.statusIsManual ? project.status : '')) input.status = status || null;
    if (Object.keys(input).length === 0) return onClose();
    void run(() => projectsService.updateProject(holdedApiKey, project.id, { ...input, version: project.version }), 'Proyecto actualizado en Holded');
  };

  const saveBilling = () => {
    if (!project) return;
    if (billing.mode !== 'none' && parseHoldedNumber(billing.price) === null) return setError('Indica el importe');
    if (billing.source === 'total_figure' && parseHoldedNumber(billing.hours) === null) return setError('Indica las horas previstas');
    void run(() => projectsService.activateBilling(holdedApiKey, project.id, {
      pricing: {
        mode: billing.mode,
        ...(billing.mode === 'hourly' ? { hourly_price: billing.price.trim() } : {}),
        ...(billing.mode === 'fixed' ? { fixed_amount: billing.price.trim() } : {}),
      },
      planned_hours: { source: billing.source, ...(billing.source === 'total_figure' ? { hours: billing.hours.trim() } : {}) },
    }), 'Facturación del proyecto guardada en Holded');
  };

  return (
    <Modal title={project ? 'Editar proyecto' : 'Nuevo proyecto'} subtitle={project ? [project.code, project.name].filter(Boolean).join(' · ') : undefined} icon={<FolderPlus size={18} />} onClose={onClose}>
      <form onSubmit={submit} className="p-6 overflow-y-auto space-y-4">
        {error && <ErrorBox>{error}</ErrorBox>}
        <Field label="Nombre" required><input required maxLength={200} value={name} onChange={e => setName(e.target.value)} className={inputCls} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Inicio"><input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className={inputCls} /></Field>
          <Field label="Fin"><input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className={inputCls} /></Field>
        </div>
        <Field label="Cliente"><ContactPicker value={client} onChange={setClient} /></Field>

        {project ? (
          <Field label="Estado" hint="En automático, Holded lo calcula según el avance de las tareas.">
            <select value={status} onChange={e => setStatus(e.target.value as ProjectStatus | '')} className={inputCls}>
              <option value="">Automático{project.statusIsManual ? '' : ` (ahora: ${PROJECT_STATUS_LABEL[project.status]})`}</option>
              {Object.entries(PROJECT_STATUS_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </Field>
        ) : (
          <>
            <Field label="Código" hint="De 2 a 8 letras o números. Si lo dejas vacío, Holded lo saca del nombre.">
              <input value={code} maxLength={8} onChange={e => setCode(e.target.value)} className={inputCls} />
            </Field>
            <div>
              <p className="text-xs font-bold text-gray-600 uppercase tracking-wider mb-1.5">Módulos</p>
              <ToggleChips options={['work', 'time', 'billing'].map(id => ({ id, label: MODULE_LABEL[id] }))} selected={modules} onChange={setModules} />
              <p className="text-[11px] text-gray-400 mt-1">Sin el módulo de tiempo no se pueden imputar horas al proyecto.</p>
            </div>
            <div>
              <p className="text-xs font-bold text-gray-600 uppercase tracking-wider mb-1.5">Miembros</p>
              <ToggleChips options={users.filter(u => u.assignable).map(u => ({ id: u.id, label: u.name }))} selected={memberIds} onChange={setMemberIds} />
            </div>
            <p className="text-[11px] text-gray-400">El proyecto será visible para toda la cuenta: la extensión no puede acceder a proyectos privados.</p>
          </>
        )}

        {project && (
          <div className="border-t border-gray-100 pt-4 space-y-3">
            {!showBilling ? (
              <button type="button" onClick={() => setShowBilling(true)} className="text-xs font-bold text-blue-600 hover:underline">
                {billingOn ? 'Cambiar la facturación del proyecto' : 'Activar la facturación del proyecto'}
              </button>
            ) : (
              <div className="border border-gray-200 rounded-xl p-3 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Tarifa">
                    <select value={billing.mode} onChange={e => setBilling({ ...billing, mode: e.target.value as BillingInput['pricing']['mode'] })} className={inputCls}>
                      <option value="hourly">Por horas</option>
                      <option value="fixed">Precio fijo</option>
                      <option value="none">Sin precio</option>
                    </select>
                  </Field>
                  {billing.mode !== 'none' && (
                    <Field label={billing.mode === 'hourly' ? 'Precio por hora' : 'Importe'}>
                      <input inputMode="decimal" value={billing.price} onChange={e => setBilling({ ...billing, price: e.target.value })} className={inputCls} />
                    </Field>
                  )}
                  <Field label="Horas previstas">
                    <select value={billing.source} onChange={e => setBilling({ ...billing, source: e.target.value as typeof billing.source })} className={inputCls}>
                      <option value="from_tasks">Suma de las tareas</option>
                      <option value="total_figure">Total fijo</option>
                    </select>
                  </Field>
                  {billing.source === 'total_figure' && (
                    <Field label="Total de horas"><input inputMode="decimal" value={billing.hours} onChange={e => setBilling({ ...billing, hours: e.target.value })} className={inputCls} /></Field>
                  )}
                </div>
                {billingOn && <p className="text-[11px] text-amber-700">Al guardar se sustituyen la tarifa y las horas previstas actuales, incluido el reparto por persona si lo había.</p>}
                <button type="button" onClick={saveBilling} disabled={busy} className="px-3 py-1.5 rounded-lg bg-gray-800 text-white text-xs font-bold disabled:opacity-50">Guardar facturación</button>
              </div>
            )}
            <DeleteConfirm
              label="Eliminar proyecto" question="¿Eliminar el proyecto con todas sus tareas, notas y tiempos?"
              confirming={confirmDelete} busy={busy} onAsk={() => setConfirmDelete(true)} onCancel={() => setConfirmDelete(false)}
              onConfirm={() => run(() => projectsService.deleteProject(holdedApiKey, project.id), 'Proyecto eliminado')}
            />
          </div>
        )}
        <FormButtons onCancel={onClose} saving={busy} disabled={!name.trim() || (!project && modules.length === 0)} label={project ? 'Guardar cambios' : 'Crear proyecto'} />
      </form>
    </Modal>
  );
}
