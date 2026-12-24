/**
 * Gateway seguro Holded <-> extensión Chrome.
 *
 * - La clave API de Holded vive SOLO aquí (variable de entorno / Secret Manager).
 * - Cada petición debe llevar un access token de Google (chrome.identity) que
 *   se verifica contra Google: el usuario no puede "escribir" un correo ajeno.
 * - El correo verificado se cruza con los empleados de Holded; el cliente solo
 *   recibe SU propio registro (nunca el directorio completo).
 * - Solo se reenvían a Holded las rutas que usa la extensión (CRM y Proyectos).
 */
import { Router, json, type Request, type Response, type NextFunction } from 'express';
import { createHash } from 'crypto';
import compression from 'compression';

const HOLDED_BASE = process.env.HOLDED_BASE_URL || 'https://api.holded.com/api';

const env = {
  holdedKey: () => (process.env.HOLDED_API_KEY || '').trim(),
  clientIds: () =>
    (process.env.GOOGLE_OAUTH_CLIENT_ID || '').split(',').map(s => s.trim()).filter(Boolean),
  domains: () =>
    (process.env.ALLOWED_DOMAINS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  devEmail: () =>
    process.env.NODE_ENV !== 'production' ? (process.env.DEV_AUTH_EMAIL || '').trim().toLowerCase() : '',
};

// Rutas de Holded permitidas (todo lo demás -> 403).
const ALLOWED_PATHS: RegExp[] = [
  /^\/v2\/leads(\/[\w-]+(\/stage)?)?$/,
  /^\/v2\/funnels(\/[\w-]+)?$/,
  /^\/v2\/crm\/funnels(\/[\w-]+)?$/,
  /^\/v2\/crm\/deals(\/[\w-]+(\/(move|win|lose|reopen))?)?$/,
  /^\/v2\/leads\/[\w-]+\/(notes|tasks)(\/[\w-]+)?$/,
  /^\/v2\/contacts(\/[\w-]+)?$/,
  /^\/v2\/events$/,
  /^\/v2\/tasks(\/[\w-]+)?$/,
  /^\/v2\/projects(\/[\w-]+(\/(summary|times(\/[\w-]+)?))?)?$/,
  /^\/v2\/employees$/,
  /^\/v2\/project-times$/,
];

interface Session {
  email: string;
  expiresAt: number;
}
const sessionCache = new Map<string, Session>();

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

async function verifyGoogleToken(token: string): Promise<string> {
  const dev = env.devEmail();
  if (dev && token === 'dev') return dev;

  const key = sha(token);
  const cached = sessionCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.email;

  const r = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`
  );
  if (!r.ok) throw new HttpError(401, 'Token de Google no válido o caducado');
  const info: any = await r.json();

  const clientIds = env.clientIds();
  if (clientIds.length === 0) throw new HttpError(500, 'GOOGLE_OAUTH_CLIENT_ID no configurado');
  if (!clientIds.includes(info.aud) && !clientIds.includes(info.azp)) {
    throw new HttpError(401, 'El token no fue emitido para esta aplicación');
  }
  if (String(info.email_verified) !== 'true' || !info.email) {
    throw new HttpError(401, 'Correo de Google no verificado');
  }
  const email = String(info.email).toLowerCase();
  const domains = env.domains();
  const domain = email.split('@')[1];
  if (domains.length === 0) throw new HttpError(500, 'ALLOWED_DOMAINS no configurado');
  if (!domains.includes(domain)) throw new HttpError(403, 'Tu dominio no tiene acceso');

  const ttl = Math.min(Number(info.expires_in) || 60, 300) * 1000;
  sessionCache.set(key, { email, expiresAt: Date.now() + ttl });
  if (sessionCache.size > 5000) sessionCache.clear();
  return email;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// --- Holded (con la clave del servidor) ---

function holdedHeaders(): Record<string, string> {
  const k = env.holdedKey();
  if (!k) throw new HttpError(500, 'HOLDED_API_KEY no configurada en el servidor');
  return {
    key: k,
    Authorization: `Bearer ${k}`,
    Accept: 'application/json',
    'User-Agent': 'SegurnubeHoldedSync/3.0',
  };
}

let employeesCache: { at: number; items: any[] } | null = null;

async function loadEmployees(): Promise<any[]> {
  if (employeesCache && Date.now() - employeesCache.at < 6 * 60 * 60_000) return employeesCache.items;
  const items: any[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const url: string = `${HOLDED_BASE}/v2/employees?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const r = await holdedGet(url, 'employees');
    if (!r.ok) throw new HttpError(502, `Holded respondió ${r.status} al listar empleados`);
    const body: any = await r.json();
    const batch = Array.isArray(body) ? body : body.items || [];
    items.push(...batch);
    if (!body.has_more || !body.cursor || body.cursor === cursor) break;
    cursor = body.cursor;
  }
  employeesCache = { at: Date.now(), items };
  return items;
}

async function findEmployee(email: string): Promise<any | null> {
  const list = await loadEmployees();
  return (
    list.find(e => String(e.email || e.mainEmail || '').toLowerCase() === email) || null
  );
}

// --- Rate limit mínimo por usuario ---
const hits = new Map<string, { n: number; reset: number }>();
function rateLimit(email: string) {
  const now = Date.now();
  const h = hits.get(email);
  if (!h || h.reset < now) {
    hits.set(email, { n: 1, reset: now + 60_000 });
    return;
  }
  if (++h.n > 300) throw new HttpError(429, 'Demasiadas peticiones, espera un minuto');
}


// --- Caché compartida y contador de llamadas -----------------------------------
// Holded cobra por llamada (30.000/mes incluidas). Todos los usuarios comparten estas
// cachés, así que una recarga la paga el servidor UNA vez para toda la empresa.
// Política: stale-while-revalidate (se sirve lo que hay y se refresca en segundo plano).
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const usage = { day: '', today: 0, month: '', monthTotal: 0, byKind: {} as Record<string, number> };
function countCall(kind: string) {
  const d = new Date().toISOString();
  if (usage.day !== d.slice(0, 10)) { usage.day = d.slice(0, 10); usage.today = 0; }
  if (usage.month !== d.slice(0, 7)) { usage.month = d.slice(0, 7); usage.monthTotal = 0; usage.byKind = {}; }
  usage.today++; usage.monthTotal++;
  usage.byKind[kind] = (usage.byKind[kind] || 0) + 1;
}
// Tope diario de seguridad (por defecto 1.500/día ≈ 33.000/mes en 22 días laborables).
const dailyLimit = () => Number(process.env.DAILY_CALL_LIMIT) || 1500;

async function holdedGet(url: string, kind: string): Promise<globalThis.Response> {
  countCall(kind);
  let r = await fetch(url, { headers: holdedHeaders() });
  if (r.status === 429) {
    await sleep(1000);
    countCall(kind);
    r = await fetch(url, { headers: holdedHeaders() });
  }
  return r;
}

async function fetchAllPages(path: string, query: URLSearchParams, kind: string, maxPages = 60, limit = 200): Promise<any[]> {
  const items: any[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams(query);
    q.set('limit', String(limit));
    if (cursor) q.set('cursor', cursor);
    const r = await holdedGet(`${HOLDED_BASE}${path}?${q.toString()}`, kind);
    if (!r.ok) {
      if (page === 0) throw new HttpError(502, `Holded respondió ${r.status}`);
      console.warn(`[gateway] ${kind} truncado en página ${page}`);
      break;
    }
    const body: any = await r.json();
    const batch: any[] = Array.isArray(body) ? body : body.items || [];
    let added = 0;
    for (const it of batch) {
      const id = it && it.id;
      if (id == null) { items.push(it); added++; continue; }
      if (!seen.has(id)) { seen.add(id); items.push(it); added++; }
    }
    if (Array.isArray(body) || !added || !body.has_more || !body.cursor || body.cursor === cursor) break;
    cursor = body.cursor;
  }
  return items;
}

interface SharedCache<T> { data: T | null; at: number; loading: Promise<T> | null; }
function makeShared<T>(ttlMs: number, load: () => Promise<T>, kind: string) {
  const c: SharedCache<T> = { data: null, at: 0, loading: null };
  const refresh = () => {
    if (!c.loading) {
      if (usage.today >= dailyLimit()) {
        console.warn(`[gateway] tope diario alcanzado, sin refrescar ${kind}`);
        return c.data ? Promise.resolve(c.data) : Promise.reject(new HttpError(429, 'Límite diario de llamadas a Holded alcanzado'));
      }
      c.loading = load().then(d => { c.data = d; c.at = Date.now(); return d; })
        .finally(() => { c.loading = null; });
    }
    return c.loading;
  };
  return {
    /** force: ignora el TTL (el llamante ya limita la frecuencia). */
    async get(force = false): Promise<{ data: T; at: number }> {
      const fresh = c.data && Date.now() - c.at < ttlMs;
      if (c.data && !force && !fresh) { refresh().catch(() => {}); return { data: c.data, at: c.at }; } // stale: responde ya
      if (c.data && !force) return { data: c.data, at: c.at };
      const d = await refresh();
      return { data: d, at: c.at };
    },
    /** Marca como caducada: la próxima lectura devuelve lo cacheado y refresca detrás. */
    expire() { c.at = 0; },
    /** Descarta lo cacheado: la próxima lectura espera a Holded (tras crear/editar). */
    invalidate() { c.data = null; c.at = 0; },
    peek: () => c.data,
    patch(fn: (d: T) => T) { if (c.data) c.data = fn(c.data); },
    age: () => (c.data ? Date.now() - c.at : null),
  };
}

// Proyectos: solo activos (0) y completados (1), sin archivados. ~3 llamadas.
const projectsCache = makeShared<any[]>(60 * 60_000, async () => {
  const [active, completed] = await Promise.all([
    fetchAllPages('/v2/projects', new URLSearchParams({ status: 'active' }), 'projects'),
    fetchAllPages('/v2/projects', new URLSearchParams({ status: 'completed' }), 'projects'),
  ]);
  return [...active, ...completed].filter(p => !p.archived);
}, 'projects');

// Tareas. Holded admite status=open|done pero NO filtra por asignado, así que:
//  - índice de ABIERTAS (lo que se usa a diario): ~unas pocas llamadas, caché compartida 3 h.
//  - índice de COMPLETADAS: solo se carga si alguien pide verlas (~25 llamadas), caché 12 h.
//  - completadas de UN proyecto: 1 llamada, caché 30 min.
const TASKS_TTL = Number(process.env.TASKS_TTL_MIN || 180) * 60_000;
const slim = (t: any) => {
  const { description, ...r } = t || {};
  return { ...r, comments: Array.isArray(t?.comments) ? t.comments.length : t?.comments };
};
const loadTasks = (status: 'open' | 'done', extra?: Record<string, string>) => async () =>
  (await fetchAllPages('/v2/tasks', new URLSearchParams({ status, ...(extra || {}) }), 'tasks', 300)).map(slim);
const openTasksCache = makeShared<any[]>(TASKS_TTL, loadTasks('open'), 'tasks-open');
const doneTasksCache = makeShared<any[]>(12 * 60 * 60_000, loadTasks('done'), 'tasks-done');
const doneByProject = new Map<string, ReturnType<typeof makeShared<any[]>>>();
function doneForProject(pid: string) {
  let c = doneByProject.get(pid);
  if (!c) {
    if (doneByProject.size > 300) doneByProject.clear();
    c = makeShared<any[]>(30 * 60_000, loadTasks('done', { project_id: pid }), 'tasks-done-project');
    doneByProject.set(pid, c);
  }
  return c;
}
const CLOSED = new Set(['done', 'verified']); // estados que Holded agrupa como "done"
const isClosed = (t: any) => CLOSED.has(String(t?.status));

// Embudos CRM v2 (1 llamada, 30 min): llevan etapas, miembros y motivos de pérdida.
const funnelsCache = makeShared<any[]>(30 * 60_000, () => fetchAllPages('/v2/crm/funnels', new URLSearchParams(), 'funnels', 5), 'funnels');
let lastForced = 0; // el botón "Actualizar" solo fuerza una recarga completa cada 10 min


interface AuthedRequest extends Request {
  userEmail?: string;
  employee?: any;
}

async function requireUser(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    if (!m) throw new HttpError(401, 'Falta autenticación');
    const email = await verifyGoogleToken(m[1]);
    rateLimit(email);
    const employee = await findEmployee(email);
    if (!employee) {
      throw new HttpError(403, 'Tu correo no está dado de alta como empleado en Holded');
    }
    req.userEmail = email;
    req.employee = employee;
    next();
  } catch (e: any) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error('[gateway]', e);
    res.status(status).json({ message: status === 500 ? 'Error interno' : e.message });
  }
}

export function createGateway(): Router {
  const router = Router();
  router.use(compression());
  router.use(json({ limit: '1mb' }));

  // Perfil del propio usuario (único dato de empleados que sale del servidor).
  router.get('/me', requireUser, (req: AuthedRequest, res) => {
    const e = req.employee;
    res.json({
      email: req.userEmail,
      name: e.full_name || e.fullName || `${e.name || ''} ${e.last_name || ''}`.trim(),
      employeeId: e.id,
      holdedUserId: e.holded_user_id || e.holdedUserId || e.id,
    });
  });

  // Consumo de llamadas del servidor a Holded (solo contadores, sin datos).
  router.get('/usage', requireUser, (_req, res) => {
    res.json({
      day: usage.day, today: usage.today, dailyLimit: dailyLimit(),
      month: usage.month, monthTotal: usage.monthTotal, byKind: usage.byKind,
      tasksCacheAgeMin: (openTasksCache.age() ?? -60000) / 60000,
      note: 'Contadores en memoria de esta instancia; el total oficial está en Holded.',
    });
  });

  // Proxy a Holded con clave del servidor.
  router.use('/holded', requireUser, async (req: AuthedRequest, res) => {
    try {
      const path = req.path;
      if (!ALLOWED_PATHS.some(rx => rx.test(path))) {
        return res.status(403).json({ message: 'Ruta no permitida' });
      }

      // Empleados: solo el propio registro, nunca el directorio.
      if (path === '/v2/employees') {
        if (req.method !== 'GET') return res.status(405).json({ message: 'Método no permitido' });
        return res.json({ items: [req.employee], has_more: false });
      }

      const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      const query = new URLSearchParams(qs.replace(/^\?/, ''));
      const isGet = req.method === 'GET';
      const noCursor = !query.get('cursor');
      const myIds = new Set<string>(
        [req.employee?.id, req.employee?.holded_user_id, req.employee?.holdedUserId].filter(Boolean).map(String)
      );

      // Proyectos: activos y completados no archivados (caché compartida 1 h).
      if (isGet && path === '/v2/projects' && noCursor) {
        const { data, at } = await projectsCache.get(query.get('refresh') === '1' && Date.now() - lastForced > 600_000);
        const st = query.get('status');
        const want = st === 'active' ? 0 : st === 'completed' ? 1 : null;
        const items = want === null ? data : data.filter(p => Number(p.status) === want);
        return res.json({ items, has_more: false, cursor: null, cached_at: at });
      }

      // Tareas: el servidor filtra por proyecto / asignado / estado sobre el índice compartido.
      //   include_done=1 -> añade completadas (de un proyecto: 1 llamada; globales: carga perezosa)
      if (isGet && path === '/v2/tasks' && noCursor) {
        const force = query.get('refresh') === '1' && Date.now() - lastForced > 600_000;
        if (force) lastForced = Date.now();
        const pid = query.get('project_id');
        const mine = query.get('mine') === '1';
        // Compatibilidad: las versiones antiguas de la extensión piden /v2/tasks sin parámetros y esperan también las completadas.
        const legacy = !query.has('slim') && !query.has('mine') && !query.has('include_done') && !query.has('only_done') && !query.has('project_id');
        const wantDone = legacy || query.get('include_done') === '1';
        const onlyDone = query.get('only_done') === '1';
        const [{ data: open, at }, { data: projects }] = await Promise.all([openTasksCache.get(force), projectsCache.get()]);
        let pool: any[] = onlyDone ? [] : open;
        if (wantDone || onlyDone) {
          const done = pid ? (await doneForProject(pid).get()).data : (await doneTasksCache.get()).data;
          pool = onlyDone ? done : [...pool, ...done];
        }
        const live = new Set(projects.map(p => String(p.id)));
        const items = pool.filter(t => {
          if (pid ? String(t.project_id) !== pid : !live.has(String(t.project_id))) return false;
          if (mine && !(Array.isArray(t.assigned_to) && t.assigned_to.some((a: any) => myIds.has(String(a?.id ?? a))))) return false;
          return true;
        });
        return res.json({ items, has_more: false, cursor: null, cached_at: at });
      }

      // Embudos CRM v2 (caché compartida 30 min)
      if (isGet && path === '/v2/crm/funnels' && noCursor) {
        const { data } = await funnelsCache.get();
        return res.json({ items: data, has_more: false, cursor: null });
      }

      const hasBody = !['GET', 'HEAD', 'DELETE'].includes(req.method);
      const isWrite = hasBody || req.method === 'DELETE';
      if (isWrite && usage.today >= dailyLimit() * 1.2) {
        return res.status(429).json({ message: 'Límite diario de llamadas a Holded alcanzado' });
      }

      // Tiempos: cada usuario solo puede imputar a su propio nombre.
      if (hasBody && /^\/v2\/(projects\/[\w-]+\/times|project-times)(\/|$)/.test(path)) {
        const b = req.body;
        if (!b || typeof b !== 'object' || Array.isArray(b)) {
          return res.status(400).json({ message: 'Registro de tiempo no válido' });
        }
        const asked = [b.user_id, b.userId].filter(v => v !== undefined && v !== null && v !== '');
        if (asked.some(v => !myIds.has(String(v)))) {
          return res.status(403).json({ message: 'Solo puedes registrar tiempo a tu nombre' });
        }
        delete b.userId;
        if (asked.length > 0 || req.method === 'POST') {
          b.user_id = String(req.employee.holded_user_id || req.employee.holdedUserId || req.employee.id);
        }
      }

      countCall(isWrite ? 'write' : 'proxy');
      // Los listados de ventanas de tiempo pasan tal cual (una página por llamada, máx. 100).
      if (isGet && /^\/v2\/(project-times|crm\/deals)$/.test(path) && !(Number(query.get('limit')) > 0)) {
        query.set('limit', '100');
      }
      const finalQs = isGet ? `?${query.toString()}` : qs;
      const upstream = await fetch(`${HOLDED_BASE}${path}${finalQs === '?' ? '' : finalQs}`, {
        method: req.method,
        headers: {
          ...holdedHeaders(),
          ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        },
        body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
      });
      const text = await upstream.text();

      // Un 401 de Holded es un problema de la clave del servidor, no de la sesión del usuario:
      // si se reenviara tal cual, la extensión cerraría la sesión.
      if (upstream.status === 401) {
        console.error('[gateway] Holded rechaza HOLDED_API_KEY (401)');
        return res.status(502).json({
          message: 'Holded ha rechazado la clave del servidor. Avisa al administrador; tu sesión sigue activa.',
        });
      }

      // Una escritura mantiene las cachés al día sin volver a recorrer Holded.
      if (isWrite && upstream.ok) {
        let body: any = null;
        try { body = JSON.parse(text); } catch { /* sin cuerpo */ }
        if (/^\/v2\/tasks/.test(path)) {
          const idFromPath = path.split('/')[3];
          const place = (nt: any) => {
            const id = String(nt.id);
            const without = (d: any[]) => d.filter(t => String(t.id) !== id);
            const merge = (d: any[]) => (d.some(t => String(t.id) === id) ? d.map(t => (String(t.id) === id ? { ...t, ...nt } : t)) : [nt, ...d]);
            const closed = isClosed(nt);
            openTasksCache.patch(d => (closed ? without(d) : merge(d)));
            doneTasksCache.patch(d => (closed ? merge(d) : without(d)));
            doneByProject.get(String(nt.project_id))?.patch(d => (closed ? merge(d) : without(d)));
          };
          if (req.method === 'DELETE' && idFromPath) {
            for (const c of [openTasksCache, doneTasksCache, ...doneByProject.values()]) c.patch(d => d.filter(t => String(t.id) !== idFromPath));
          } else if (body && typeof body === 'object' && body.id && body.project_id) {
            place(slim(body));
          } else if (req.method === 'PUT' && idFromPath && req.body && typeof req.body === 'object') {
            // Holded no devolvió la tarea: se aplican a la caché los campos enviados (0 llamadas extra)
            const known = [openTasksCache, doneTasksCache, ...doneByProject.values()].flatMap(c => c.peek() || []).find(t => String(t.id) === idFromPath);
            const patch: any = {};
            for (const k of ['name', 'priority', 'status', 'due_date', 'start_date', 'assigned_to', 'list_id']) if (k in req.body) patch[k] = req.body[k];
            if (known) place({ ...known, ...patch });
            else openTasksCache.expire();
          } else {
            openTasksCache.expire(); // alta sin cuerpo útil: se refrescará detrás, sin bloquear
          }
        } else if (/^\/v2\/projects\/?[\w-]*$/.test(path)) {
          projectsCache.invalidate();
        } else if (/^\/v2\/crm\/funnels/.test(path)) {
          funnelsCache.invalidate();
        }
      }
      res
        .status(upstream.status)
        .type(upstream.headers.get('content-type') || 'application/json')
        .send(text);
    } catch (e: any) {
      const status = e instanceof HttpError ? e.status : 502;
      console.error('[gateway] proxy error', e?.message);
      res.status(status).json({ message: e instanceof HttpError ? e.message : 'Error al comunicar con Holded' });
    }
  });

  return router;
}
