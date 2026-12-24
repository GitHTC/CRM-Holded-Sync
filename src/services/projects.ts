/**
 * Proyectos v2 de Holded (los endpoints que su documentación marca como «Nueva»):
 * /v2/projects/{projects,tasks,task-settings,users,time-entries}.
 * El gateway sirve los listados desde cachés compartidas y añade `closed` a las tareas.
 */
import { fetchHolded } from './holded';

const API = '/api/holded/v2/projects';

export type ProjectStatus = 'not_started' | 'active' | 'completed';
export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  not_started: 'Sin empezar',
  active: 'Activo',
  completed: 'Completado',
};
export const MODULE_LABEL: Record<string, string> = { work: 'Tareas', time: 'Tiempo', billing: 'Facturación' };
export const TIME_STATUS_LABEL: Record<string, string> = {
  draft: 'Borrador',
  submitted: 'En revisión',
  approved: 'Aprobado',
  returned: 'Devuelto',
};

export interface Project {
  id: string;
  name: string;
  code: string;
  description: string;
  tags: string[];
  client: { id: string; name: string | null } | null;
  modules: string[];
  startDate: string | null;
  endDate: string | null;
  members: { user_id: string; role: 'admin' | 'manager' | 'member' }[];
  status: ProjectStatus;
  statusIsManual: boolean;
  billing: {
    mode: 'none' | 'hourly' | 'fixed' | null;
    hourly_price: string | null;
    fixed_amount: string | null;
    budget: string | null;
  };
  summary: { total_tasks: number; done_tasks: number; hours: string; spent: string | null; estimated_hours: string };
  version: number | null;
}

export interface Task {
  id: string;
  projectId: string;
  number: number;
  name: string;
  /** Los listados no la incluyen: undefined hasta leer la tarea completa. */
  description?: string;
  status: string;
  type: string;
  assigneeIds: string[];
  priority: string | null;
  tags: string[];
  startDate: string | null;
  dueDate: string | null;
  parentId: string | null;
  parentName: string | null;
  estimatedHours: string | null;
  commentCount: number;
  subtaskCounts: { total: number; open: number };
  subtasks?: { id: string; name: string; number: number; status: string }[];
  version: number | null;
  /** Estado de tipo «hecho», según los ajustes de tareas de la cuenta. */
  closed: boolean;
}

export interface TaskOption { id: string; name: string | null; color: string | null; is_default: boolean; kind?: 'todo' | 'progress' | 'done'; }
export interface TaskSettings { statuses: TaskOption[]; types: TaskOption[]; priorities: TaskOption[]; tags: TaskOption[]; }
export interface ProjectUser { id: string; name: string; assignable: boolean; }

export interface TimeEntry {
  id: string;
  projectId: string | null;
  taskId: string | null;
  userId: string;
  date: string;
  duration: number;
  description: string;
  status: string;
  returnNote: string | null;
  billed: boolean;
}

export interface TaskComment {
  id: string;
  author_id: string;
  created_at: string;
  body: string;
  replies?: TaskComment[];
}

export const EMPTY_SETTINGS: TaskSettings = { statuses: [], types: [], priorities: [], tags: [] };

/** Holded manda null cuando un valor no tiene nombre en la cuenta: se muestra su id legible. */
export const optionLabel = (o: { id: string; name: string | null } | undefined, fallback = '') =>
  o ? o.name || o.id.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : fallback;

export const isDoneStatus = (settings: TaskSettings, statusId: string) =>
  settings.statuses.find(s => s.id === statusId)?.kind === 'done';

/** Estado que se aplica al completar o reabrir con un clic. */
export const statusForKind = (settings: TaskSettings, kind: 'todo' | 'done') => {
  const options = settings.statuses.filter(s => s.kind === kind);
  return (options.find(s => s.is_default) || options[0])?.id ?? null;
};

/** Importes y horas llegan como texto en el formato de la cuenta («7,50» o «7.50»). */
export function parseHoldedNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return value;
  const lastSep = Math.max(value.lastIndexOf(','), value.lastIndexOf('.'));
  const normalized = lastSep < 0 ? value : `${value.slice(0, lastSep).replace(/[.,\s]/g, '')}.${value.slice(lastSep + 1)}`;
  const n = Number(normalized.replace(/\s/g, ''));
  return Number.isFinite(n) ? n : null;
}

const mapProject = (p: any): Project => ({
  id: p.id,
  name: p.name || '',
  code: p.code || '',
  description: p.description || '',
  tags: p.tags || [],
  client: p.client || null,
  modules: p.modules || [],
  startDate: p.start_date || null,
  endDate: p.end_date || null,
  members: p.members || [],
  status: p.status,
  statusIsManual: p.status_source === 'manual',
  billing: p.billing || { mode: null, hourly_price: null, fixed_amount: null, budget: null },
  summary: p.summary || { total_tasks: 0, done_tasks: 0, hours: '0', spent: null, estimated_hours: '0' },
  version: p.version ?? null,
});

const mapTask = (t: any): Task => ({
  id: t.id,
  projectId: t.project_id,
  number: t.number,
  name: t.name || '',
  description: typeof t.description === 'string' ? t.description : undefined,
  status: t.status,
  type: t.type,
  assigneeIds: t.assignee_ids || [],
  priority: t.priority ?? null,
  tags: t.tags || [],
  startDate: t.start_date || null,
  dueDate: t.due_date || null,
  parentId: t.parent_id || null,
  parentName: t.parent?.name || null,
  estimatedHours: t.estimated_hours ?? null,
  commentCount: t.comment_count || 0,
  subtaskCounts: t.subtask_counts || { total: 0, open: 0 },
  subtasks: Array.isArray(t.subtasks) ? t.subtasks : undefined,
  version: t.version ?? null,
  closed: Boolean(t.closed),
});

const mapTime = (t: any): TimeEntry => ({
  id: t.id,
  projectId: t.project_id ?? null,
  taskId: t.task_id ?? null,
  userId: t.user_id,
  date: t.date,
  duration: Number(t.duration_seconds) || 0,
  description: t.description || '',
  status: t.status,
  returnNote: t.return_note ?? null,
  billed: Array.isArray(t.billed_in) && t.billed_in.length > 0,
});

const send = (session: string, method: string, path: string, body?: unknown) =>
  fetchHolded(`${API}${path}`, session, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });

async function listAll(session: string, path: string, params: Record<string, string>, maxPages: number): Promise<any[]> {
  const out: any[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams({ ...params, limit: '200', ...(cursor ? { cursor } : {}) });
    const res: any = await fetchHolded(`${API}${path}?${q}`, session);
    out.push(...(res?.items || []));
    if (!res?.has_more || !res.cursor || res.cursor === cursor) return out;
    cursor = res.cursor;
  }
  console.warn(`Holded: listado de ${path} cortado en ${maxPages} páginas`);
  return out;
}

const isoDay = (offsetDays: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export interface ProjectInput {
  name?: string;
  start_date?: string;
  end_date?: string | null;
  client_id?: string | null;
  status?: ProjectStatus | null;
  version?: number | null;
}
export interface ProjectCreateInput {
  name: string;
  code?: string;
  modules: string[];
  start_date?: string;
  end_date?: string | null;
  client_id?: string | null;
  member_ids?: string[];
}
export interface BillingInput {
  pricing: { mode: 'none' | 'hourly' | 'fixed'; hourly_price?: string; fixed_amount?: string };
  planned_hours: { source: 'from_tasks' | 'total_figure'; hours?: string | null };
}
export interface TaskInput {
  name?: string;
  description?: string | null;
  status?: string;
  type?: string;
  assignee_ids?: string[];
  priority?: string | null;
  tags?: string[];
  start_date?: string | null;
  due_date?: string | null;
  estimated_hours?: string | null;
  parent_id?: string | null;
  version?: number | null;
}

export const projectsService = {
  // ---- Ajustes y personas ----
  getTaskSettings: async (session: string): Promise<TaskSettings> => ({ ...EMPTY_SETTINGS, ...(await fetchHolded(`${API}/task-settings`, session)) }),
  getUsers: async (session: string): Promise<ProjectUser[]> => (await fetchHolded(`${API}/users`, session))?.items || [],

  // ---- Proyectos (la clave de API solo ve los visibles para toda la cuenta) ----
  getProjects: async (session: string, refresh = false): Promise<Project[]> =>
    ((await fetchHolded(`${API}/projects${refresh ? '?refresh=1' : ''}`, session))?.items || []).map(mapProject),
  getProject: async (session: string, id: string): Promise<Project> => {
    const p = await fetchHolded(`${API}/projects/${id}`, session);
    if (!p?.id) throw new Error('El proyecto ya no existe en Holded o no es accesible');
    return mapProject(p);
  },
  /** Resumen económico: solo existe si el proyecto tiene activada la facturación. */
  getProjectSummary: (session: string, id: string) => fetchHolded(`${API}/projects/${id}/summary`, session),
  createProject: (session: string, input: ProjectCreateInput): Promise<{ id: string }> => send(session, 'POST', '/projects', input),
  updateProject: (session: string, id: string, input: ProjectInput) => send(session, 'PATCH', `/projects/${id}`, input),
  activateBilling: (session: string, id: string, input: BillingInput) => send(session, 'POST', `/projects/${id}/billing/activate`, input),
  deleteProject: (session: string, id: string) => send(session, 'DELETE', `/projects/${id}`),

  // ---- Tareas (por defecto solo las abiertas; las completadas, por proyecto o las mías) ----
  getTasks: async (session: string, opts: { mine?: boolean; projectId?: string; onlyDone?: boolean; refresh?: boolean } = {}): Promise<Task[]> => {
    const q = new URLSearchParams();
    if (opts.mine) q.set('mine', '1');
    if (opts.projectId) q.set('project_id', opts.projectId);
    if (opts.onlyDone) q.set('only_done', '1');
    if (opts.refresh) q.set('refresh', '1');
    return ((await fetchHolded(`${API}/tasks?${q}`, session))?.items || []).map(mapTask);
  },
  getTask: async (session: string, id: string): Promise<Task> => {
    const t = await fetchHolded(`${API}/tasks/${id}`, session);
    if (!t?.id) throw new Error('La tarea ya no existe en Holded');
    return mapTask(t);
  },
  createTask: (session: string, input: TaskInput & { project_id: string; name: string }): Promise<{ id: string }> => send(session, 'POST', '/tasks', input),
  updateTask: (session: string, id: string, input: TaskInput) => send(session, 'PATCH', `/tasks/${id}`, input),
  transferTask: (session: string, id: string, toProjectId: string) => send(session, 'POST', `/tasks/${id}/transfer`, { to_project_id: toProjectId }),
  deleteTask: (session: string, id: string) => send(session, 'DELETE', `/tasks/${id}`),
  getTaskComments: (session: string, id: string): Promise<TaskComment[]> => listAll(session, `/tasks/${id}/comments`, {}, 5),

  // ---- Registros de tiempo ----
  addTime: async (session: string, input: { projectId: string; taskId: string | null; date: string; seconds: number; description: string }): Promise<{ id: string }> => {
    // El gateway pone siempre el usuario que ha iniciado sesión
    const res = await send(session, 'POST', '/time-entries', {
      project_id: input.projectId,
      task_id: input.taskId,
      date: input.date,
      duration_seconds: input.seconds,
      description: input.description,
    });
    if (!res?.id) throw new Error('Holded no ha confirmado el registro de tiempo');
    return res;
  },
  updateTime: (session: string, id: string, input: { date?: string; duration_seconds?: number; description?: string | null }) =>
    send(session, 'PATCH', `/time-entries/${id}`, input),
  submitTimes: (session: string, ids: string[]) => send(session, 'POST', '/time-entries/submit', { ids }),
  deleteTime: (session: string, id: string) => send(session, 'DELETE', `/time-entries/${id}`),
  getProjectTimes: async (session: string, projectId: string): Promise<TimeEntry[]> =>
    (await listAll(session, '/time-entries', { project_id: projectId }, 20)).map(mapTime),
  /** Todos los proyectos: Holded exige un rango de fechas. Incluye un mes por delante por si hay registros futuros. */
  getRecentTimes: async (session: string, days = 45): Promise<TimeEntry[]> =>
    (await listAll(session, '/time-entries', { from: isoDay(-days), to: isoDay(31) }, 20)).map(mapTime),
};
