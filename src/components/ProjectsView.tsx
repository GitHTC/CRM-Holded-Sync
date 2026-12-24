import React, { useState, useEffect, useMemo } from 'react';
import {
  EMPTY_SETTINGS, PROJECT_STATUS_LABEL, isDoneStatus, optionLabel, parseHoldedNumber, projectsService, statusForKind,
  type Project, type ProjectUser, type Task, type TaskInput, type TaskSettings, type TimeEntry,
} from '../services/projects';
import { useAppContext } from '../context/AppContext';
import { Spinner } from './Spinner';
import { 
  Play, 
  Square, 
  CheckCircle2, 
  Calendar, 
  Clock, 
  Search, 
  Star, 
  Plus, 
  FolderPlus, 
  AlertCircle, 
  FileText,
  TrendingUp,
  Edit2,
  CheckSquare,
  Check,
  Filter,
  ChevronDown
} from 'lucide-react';
import { cn } from '../lib/utils';
import { startOfDay } from 'date-fns';
import { es } from 'date-fns/locale';
import { formatSafeDate, isDateBefore, toDateInputValue } from '../lib/dateUtils';
import { stripHtml, sanitizeHtml } from '../lib/format';
import { ProjectSummaryModal } from './ProjectSummaryModal';
import { ProjectTimesModal } from './ProjectTimesModal';
import { ProjectModal } from './ProjectModal';
import { TaskModal } from './TaskModal';
import { TimeEntryModal } from './TimeEntryModal';
import { DailyHoursModal } from './DailyHoursModal';

export function ProjectsView() {
  const { holdedApiKey, holdedUserId, activeTask, setActiveTask, startTime, setStartTime } = useAppContext();
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [settings, setSettings] = useState<TaskSettings>(EMPTY_SETTINGS);
  const [users, setUsers] = useState<ProjectUser[]>([]);
  const [taskTimes, setTaskTimes] = useState<Record<string, number>>({});
  const [allTimesList, setAllTimesList] = useState<TimeEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedStatus, setSelectedStatus] = useState<string>('all');

  // Time tracking state
  const [elapsed, setElapsed] = useState<number>(0);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  // Search and View Mode
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'all' | 'mine' | 'favorites'>('mine');
  const [showCompleted, setShowCompleted] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Tareas completadas: NO vienen en la carga diaria (solo abiertas). Se piden bajo demanda.
  const [doneMine, setDoneMine] = useState<Task[] | null>(null);
  const [doneByProject, setDoneByProject] = useState<Record<string, Task[]>>({});
  const [loadingDone, setLoadingDone] = useState<string | null>(null);
  const [favoriteTaskIds, setFavoriteTaskIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('holdedSync_favoriteTasks') || '[]');
    } catch {
      return [];
    }
  });

  // Modal States
  const [summaryProject, setSummaryProject] = useState<Project | null>(null);
  const [timesProject, setTimesProject] = useState<Project | null>(null);
  const [projectModal, setProjectModal] = useState<{ project: Project | null } | null>(null);
  const [taskModal, setTaskModal] = useState<{ task: Task | null; projectId: string } | null>(null);
  const [timeModal, setTimeModal] = useState<Task | null>(null);
  const [isDailyHoursOpen, setIsDailyHoursOpen] = useState(false);

  useEffect(() => {
    localStorage.setItem('holdedSync_favoriteTasks', JSON.stringify(favoriteTaskIds));
  }, [favoriteTaskIds]);

  const toggleFavorite = (taskId: string) => {
    setFavoriteTaskIds(prev => 
      prev.includes(taskId) ? prev.filter(id => id !== taskId) : [...prev, taskId]
    );
  };

  const todayStr = toDateInputValue(new Date());

  const flash = (message: string) => {
    setSaveSuccess(message);
    setTimeout(() => setSaveSuccess(null), 4000);
  };

  // Tiempos: NO se cargan al abrir. Solo al abrir "Horas por día" (rango reciente) y
  // se mantienen al día localmente al imputar o borrar (sin volver a pedir nada).
  const [timesLoaded, setTimesLoaded] = useState(false);
  const loadTimesOnDemand = async (force = false) => {
    if (!holdedApiKey || (timesLoaded && !force)) return;
    try {
      const entries = await projectsService.getRecentTimes(holdedApiKey);
      const byTask: Record<string, number> = {};
      entries.forEach(t => { if (t.taskId) byTask[t.taskId] = (byTask[t.taskId] || 0) + t.duration; });
      setAllTimesList(entries);
      setTaskTimes(byTask);
      setTimesLoaded(true);
    } catch (e: any) {
      setError('No se pudieron cargar los tiempos: ' + e.message);
    }
  };
  const refreshTimesOnly = () => loadTimesOnDemand(true);
  const addLocalTime = (entry: TimeEntry) => {
    setAllTimesList(prev => [entry, ...prev]);
    if (entry.taskId) setTaskTimes(prev => ({ ...prev, [entry.taskId!]: (prev[entry.taskId!] || 0) + entry.duration }));
    flash('Tiempo registrado en Holded');
  };

  // 1 llamada de proyectos + 1 de tareas, ambas servidas por la caché compartida del gateway
  // (no consumen cuota de Holded salvo cuando la caché caduca).
  const loadData = async (forceRefresh = false) => {
    if (!holdedApiKey) return;
    try {
      if (projects.length === 0) setLoading(true);
      setError(null);
      const [projectsData, tasksData, settingsData, usersData] = await Promise.all([
        projectsService.getProjects(holdedApiKey, forceRefresh),
        projectsService.getTasks(holdedApiKey, { refresh: forceRefresh }),
        projectsService.getTaskSettings(holdedApiKey),
        projectsService.getUsers(holdedApiKey)
      ]);
      setProjects(projectsData);
      setTasks(tasksData);
      setSettings(settingsData);
      setUsers(usersData);
    } catch (err: any) {
      setError(err.message || 'Error al cargar los datos de Proyectos');
    } finally {
      setLoading(false);
    }
  };
  // Tras guardar: el gateway ya tiene sus cachés al día; las completadas se vuelven a pedir si hacen falta
  const reload = async () => {
    setDoneMine(null);
    setDoneByProject({});
    await loadData();
  };

  useEffect(() => {
    loadData();
  }, [holdedApiKey]);

  // «Mostrar completadas» en Mis tareas: se cargan una sola vez (caché del gateway)
  useEffect(() => {
    if (!(viewMode === 'mine' && showCompleted) || doneMine !== null || !holdedApiKey) return;
    setLoadingDone('mine');
    projectsService.getTasks(holdedApiKey, { mine: true, onlyDone: true })
      .then(setDoneMine)
      .catch(e => { setDoneMine([]); setError('No se pudieron cargar las tareas completadas: ' + e.message); })
      .finally(() => setLoadingDone(null));
  }, [viewMode, showCompleted, holdedApiKey, doneMine]);

  const loadDoneForProject = async (projectId: string) => {
    if (!holdedApiKey || doneByProject[projectId]) return;
    setLoadingDone(projectId);
    try {
      const r = await projectsService.getTasks(holdedApiKey, { projectId, onlyDone: true });
      setDoneByProject(prev => ({ ...prev, [projectId]: r }));
    } catch (e: any) {
      setError('No se pudieron cargar las tareas completadas: ' + e.message);
    } finally {
      setLoadingDone(null);
    }
  };

  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (activeTask && startTime) {
      interval = setInterval(() => {
        setElapsed(Math.floor((Date.now() - startTime) / 1000));
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [activeTask, startTime]);

  const handleStartTimer = (taskId: string) => {
    if (activeTask && activeTask !== taskId) {
      alert("Por favor detén el temporizador actual primero.");
      return;
    }
    setActiveTask(taskId);
    setStartTime(Date.now());
    setElapsed(0);
    setSaveSuccess(null);
  };

  const handleStopTimer = async (taskId: string, projectId: string) => {
    if (!holdedApiKey || !startTime || !holdedUserId) return;
    const seconds = Math.floor((Date.now() - startTime) / 1000);
    const reset = () => { setActiveTask(null); setStartTime(null); };
    if (seconds < 60 && !window.confirm('Has registrado menos de 1 minuto. ¿Quieres guardarlo de todos modos?')) return reset();

    const date = toDateInputValue(new Date());
    const description = 'Tiempo registrado con el cronómetro';
    setSaving(true);
    try {
      const { id } = await projectsService.addTime(holdedApiKey, { projectId, taskId, date, seconds: Math.max(1, seconds), description });
      addLocalTime({ id, projectId, taskId, userId: holdedUserId, date, duration: seconds, description, status: 'submitted', returnNote: null, billed: false });
      reset();
    } catch (err: any) {
      // El cronómetro sigue en marcha para no perder el tiempo
      alert('No se pudo guardar el tiempo; el cronómetro sigue en marcha. ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  // Cambio rápido desde la lista: se ve al momento y se deshace si Holded lo rechaza
  const handleQuickChange = async (task: Task, input: TaskInput, message: string) => {
    const closed = input.status ? isDoneStatus(settings, input.status) : task.closed;
    const next: Task = { ...task, ...(input.status ? { status: input.status, closed } : {}), ...('priority' in input ? { priority: input.priority ?? null } : {}) };
    const replace = (t: Task) => {
      const swap = (list: Task[]) => list.map(x => (x.id === t.id ? t : x));
      setTasks(swap);
      setDoneMine(prev => prev && swap(prev));
      setDoneByProject(prev => (prev[t.projectId] ? { ...prev, [t.projectId]: swap(prev[t.projectId]) } : prev));
    };
    replace(next);
    try {
      await projectsService.updateTask(holdedApiKey, task.id, input);
      flash(message);
    } catch (err: any) {
      replace(task);
      alert('Holded no ha aceptado el cambio: ' + err.message);
    }
  };

  const handleCompleteTaskQuick = (task: Task) => {
    const status = statusForKind(settings, task.closed ? 'todo' : 'done');
    if (!status) return alert('No se han podido leer los estados de tarea de Holded.');
    void handleQuickChange(task, { status }, task.closed ? 'Tarea reabierta' : 'Tarea completada en Holded');
  };

  const formatTime = (totalSeconds: number) => {
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  };

  const todayUserSeconds = useMemo(() => {
    return allTimesList.reduce((acc, t) => (t.userId === holdedUserId && t.date === todayStr ? acc + t.duration : acc), 0);
  }, [allTimesList, todayStr, holdedUserId]);

  const formatShortDuration = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    if (h === 0 && m === 0) return '0m';
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  };

  const statusOptions = [{ id: 'all', label: 'Todos' }, ...Object.entries(PROJECT_STATUS_LABEL).map(([id, label]) => ({ id, label }))];

  const today = startOfDay(new Date());

  const projectMap = useMemo(() => {
    return Object.fromEntries(projects.map(p => [p.id, p])) as Record<string, Project>;
  }, [projects]);

  // Tasks for 'all' mode
  const searchedTasks = tasks.filter(t => {
    if (searchQuery.trim()) {
      return t.name.toLowerCase().includes(searchQuery.toLowerCase());
    }
    return true;
  });

  // Mis tareas: asignadas a mí (el ID de usuario de Holded), de proyectos activos/completados
  // «Mis tareas»: sin las de proyectos completados (los archivados no llegan del gateway).
  const activeProjectIds = useMemo(
    () => new Set(projects.filter(p => p.status !== 'completed').map(p => p.id)),
    [projects]
  );

  const myTasksList = useMemo(() => {
    const me = String(holdedUserId || '');
    const q = searchQuery.trim().toLowerCase();
    const due = (t: Task) => t.dueDate || '9999';
    const seen = new Set<string>();
    const pool = [...tasks, ...(showCompleted && doneMine ? doneMine : [])]
      .filter(t => (seen.has(t.id) ? false : (seen.add(t.id), true)));
    return pool
      .filter(t => t.assigneeIds.includes(me))
      .filter(t => activeProjectIds.has(t.projectId))
      .filter(t => showCompleted || !t.closed)
      .filter(t => !q || String(t.name || '').toLowerCase().includes(q))
      .sort((a, b) => due(a).localeCompare(due(b)));
  }, [tasks, doneMine, holdedUserId, showCompleted, searchQuery, activeProjectIds]);

  // Favorite tasks for 'favorites' mode
  const favoriteTasksList = useMemo(() => {
    return tasks.filter(t => {
      if (!favoriteTaskIds.includes(t.id)) return false;
      if (searchQuery.trim()) {
        return t.name.toLowerCase().includes(searchQuery.toLowerCase());
      }
      return true;
    });
  }, [tasks, favoriteTaskIds, searchQuery]);

  const projectsWithTasks = projects.map(p => {
    return {
      ...p,
      myTasks: [...searchedTasks, ...(doneByProject[p.id] || []).filter(d => !searchedTasks.some(t => t.id === d.id))].filter(t => t.projectId === p.id)
    };
  });

  const filteredProjects = projectsWithTasks.filter(p => {
    if (selectedStatus !== 'all' && p.status !== selectedStatus) return false;
    if (!searchQuery.trim()) return true;
    const projectMatches = p.name?.toLowerCase().includes(searchQuery.toLowerCase());
    const hasMatchingTasks = p.myTasks.length > 0;
    return projectMatches || hasMatchingTasks;
  });

  const renderTaskItem = (task: Task, showProjectBadge = false) => {
    const isTracking = activeTask === task.id;
    const isDone = task.closed;
    const taskProjectId = task.projectId;
    const projectName = projectMap[taskProjectId]?.name;
    const canLogTime = projectMap[taskProjectId]?.modules.includes('time');
    const priority = settings.priorities.find(p => p.id === task.priority);
    const status = settings.statuses.find(s => s.id === task.status);
    const estimated = parseHoldedNumber(task.estimatedHours);

    return (
      <div 
        key={task.id} 
        className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between transition-colors ${
          isTracking ? 'bg-blue-50/40' : isDone ? 'bg-gray-50/40 opacity-75' : 'hover:bg-gray-50/60'
        }`}
      >
        <div className="flex-1 pr-4 min-w-0">
          <div className="flex items-center gap-2 mb-1.5 flex-wrap">
            {/* Checkbox Quick Done */}
            <button
              onClick={() => handleCompleteTaskQuick(task)}
              className={`w-4.5 h-4.5 rounded-md flex items-center justify-center border transition-colors ${
                isDone 
                  ? 'bg-green-500 border-green-600 text-white' 
                  : 'border-gray-300 hover:border-blue-500 text-transparent'
              }`}
              title={isDone ? "Marcar como pendiente" : "Marcar como completada"}
            >
              <Check size={12} strokeWidth={3} />
            </button>

            {/* Favorite Star */}
            <button
              onClick={() => toggleFavorite(task.id)}
              className={`transition-colors flex-shrink-0 ${favoriteTaskIds.includes(task.id) ? 'text-amber-400 hover:text-amber-500' : 'text-gray-300 hover:text-gray-400'}`}
              title={favoriteTaskIds.includes(task.id) ? "Quitar de favoritos" : "Añadir a favoritos"}
            >
              <Star size={15} fill={favoriteTaskIds.includes(task.id) ? "currentColor" : "none"} />
            </button>

            {/* Project Badge if in Favorites view */}
            {showProjectBadge && projectName && (
              <span className="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded-md flex items-center gap-1 shrink-0">
                <FolderPlus size={11} className="text-blue-500" />
                {projectName}
              </span>
            )}

            {task.parentName && (
              <span className="text-[10px] text-gray-500 bg-gray-100 px-2 py-0.5 rounded-md truncate max-w-[180px]" title={`Subtarea de ${task.parentName}`}>↳ {stripHtml(task.parentName)}</span>
            )}

            <select
              value={task.status}
              onChange={e => handleQuickChange(task, { status: e.target.value }, 'Estado de la tarea actualizado')}
              className="text-[10px] font-bold px-1.5 py-0.5 rounded-md border border-gray-200 bg-white text-gray-600 cursor-pointer max-w-[130px]"
              style={status?.color ? { borderColor: status.color } : undefined}
              title="Cambiar estado"
            >
              {!status && <option value={task.status}>{task.status}</option>}
              {settings.statuses.map(o => <option key={o.id} value={o.id}>{optionLabel(o)}</option>)}
            </select>
            <select
              value={task.priority || ''}
              onChange={e => handleQuickChange(task, { priority: e.target.value || null }, 'Prioridad de la tarea actualizada')}
              className="text-[10px] font-bold px-1.5 py-0.5 rounded-md border border-gray-200 bg-white text-gray-600 cursor-pointer max-w-[130px]"
              style={priority?.color ? { borderColor: priority.color } : undefined}
              title="Cambiar prioridad"
            >
              <option value="">Sin prioridad</option>
              {settings.priorities.map(o => <option key={o.id} value={o.id}>{optionLabel(o)}</option>)}
            </select>
            {task.tags.map(id => (
              <span key={id} className="text-[10px] font-medium text-gray-500 bg-white border border-gray-200 px-1.5 py-0.5 rounded">#{optionLabel(settings.tags.find(t => t.id === id), id)}</span>
            ))}
          </div>

          <h4 className={`font-bold text-sm leading-tight mb-1.5 ${
            isDone ? 'line-through text-gray-400' : isTracking ? 'text-blue-600' : 'text-gray-800'
          }`}>
            {stripHtml(task.name || '')}
          </h4>

          <div className="flex items-center gap-4 text-xs">
            {task.dueDate ? (
              <span className={`flex items-center gap-1.5 font-medium ${
                isDateBefore(task.dueDate, today) && !isDone ? 'text-red-500 font-semibold' : 'text-gray-400'
              }`}>
                <Calendar size={13} />
                {formatSafeDate(task.dueDate, 'd MMM yyyy', { locale: es }, 'Sin fecha')}
              </span>
            ) : (
              <span className="text-gray-400 flex items-center gap-1.5">
                <Calendar size={13} /> Sin fecha
              </span>
            )}

            {estimated !== null && <span className="text-gray-400">Est. {estimated.toLocaleString('es-ES')} h</span>}
            {task.subtaskCounts.total > 0 && <span className="text-gray-400">{task.subtaskCounts.total - task.subtaskCounts.open}/{task.subtaskCounts.total} subtareas</span>}

            {isTracking ? (
              <div className="text-blue-600 font-mono font-bold flex items-center gap-1 animate-pulse">
                ⏱ {formatTime((taskTimes[task.id] || 0) + elapsed)}
              </div>
            ) : taskTimes[task.id] ? (
              <div className="text-gray-500 font-mono font-medium flex items-center gap-1">
                ⏱ {formatTime(taskTimes[task.id])}
              </div>
            ) : null}
          </div>
        </div>
        
        {/* Task Control Buttons */}
        <div className="flex-shrink-0 mt-4 sm:mt-0 sm:pl-4 flex justify-end items-center sm:border-l sm:border-gray-100 gap-2">
          {/* Edit Task */}
          <button
            onClick={() => setTaskModal({ task, projectId: task.projectId })}
            className="w-8 h-8 rounded-xl bg-white border border-gray-200 text-gray-400 hover:text-gray-700 hover:bg-gray-50 flex items-center justify-center transition-colors shadow-2xs"
            title="Editar tarea"
          >
            <Edit2 size={13} />
          </button>

          {/* Manual Time */}
          <button
            onClick={() => setTimeModal(task)}
            disabled={saving || !canLogTime}
            className="w-8 h-8 rounded-xl bg-white border border-gray-200 text-gray-500 flex items-center justify-center hover:bg-gray-50 hover:border-gray-300 transition-colors shadow-2xs disabled:opacity-50"
            title={canLogTime ? 'Añadir tiempo manualmente' : 'Este proyecto no tiene activado el módulo de tiempo en Holded'}
          >
            <Clock size={14} />
          </button>

          {/* Timer Toggle */}
          {isTracking ? (
            <button
              onClick={() => handleStopTimer(task.id, taskProjectId)}
              disabled={saving}
              className="w-8 h-8 rounded-xl bg-red-500 text-white flex items-center justify-center hover:bg-red-600 transition-colors shadow-xs disabled:opacity-50"
              title="Detener tiempo"
            >
              {saving ? <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : <Square size={14} fill="currentColor" />}
            </button>
          ) : (
            <button
              onClick={() => handleStartTimer(task.id)}
              disabled={activeTask !== null || saving || isDone || !canLogTime}
              className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center hover:bg-blue-700 transition-colors shadow-xs disabled:opacity-40 disabled:bg-gray-200 disabled:text-gray-400"
              title="Iniciar cronómetro"
            >
              <Play size={14} fill="currentColor" className="ml-0.5" />
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderProjectGroup = (project: Project & { myTasks: Task[] }) => {
    const groupTasks = project.myTasks;
    const doneCount = project.summary.done_tasks;

    return (
      <div key={project.id} className="mb-6 bg-white border border-gray-100 rounded-2xl overflow-hidden shadow-xs hover:shadow-md transition-all">
        {/* Project Header */}
        <div className="bg-gray-50/70 border-b border-gray-100 px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-500 shrink-0"></span>
              <h3 className="text-sm font-bold text-gray-800 truncate">
                {project.name}
              </h3>
              <span className="text-[10px] font-semibold text-gray-600 bg-white border border-gray-200 px-2 py-0.5 rounded-md">{PROJECT_STATUS_LABEL[project.status] || project.status}</span>
              {project.client?.name && <span className="text-[11px] text-gray-500 truncate">{project.client.name}</span>}
              {project.modules.includes('billing') && (
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded-md">
                  Facturable
                </span>
              )}
              {project.tags.map((tag: string, i: number) => (
                <span key={i} className="text-[10px] font-medium text-gray-500 bg-white border border-gray-200 px-1.5 py-0.5 rounded">
                  #{tag}
                </span>
              ))}
            </div>
            {project.description && stripHtml(project.description).length > 0 && (
              <div
                className="text-xs text-gray-500 mt-1 pl-5 max-w-2xl line-clamp-2 [&_p]:inline [&_ul]:list-disc [&_ul]:pl-4"
                title={stripHtml(project.description)}
                dangerouslySetInnerHTML={{ __html: sanitizeHtml(project.description) }}
              />
            )}
          </div>

          {/* Project Action Bar */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {/* View Summary Modal Button */}
            <button
              onClick={() => setSummaryProject(project)}
              className="bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-xs"
              title="Ver avance y resumen económico"
            >
              <TrendingUp size={14} className="text-blue-600" />
              <span className="hidden sm:inline">Resumen</span>
            </button>

            {/* View Project Times Button */}
            <button
              onClick={() => setTimesProject(project)}
              className="bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-xs"
              title="Ver registros de tiempo del proyecto"
            >
              <Clock size={14} className="text-indigo-600" />
              <span className="hidden sm:inline">Tiempos</span>
            </button>

            {/* Edit Project Button */}
            <button
              onClick={() => setProjectModal({ project })}
              className="bg-white border border-gray-200 text-gray-600 hover:bg-gray-50 px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-xs"
              title="Editar configuración del proyecto"
            >
              <Edit2 size={13} />
              <span className="hidden sm:inline">Editar</span>
            </button>

            {/* Add Task */}
            <button
              onClick={() => setTaskModal({ task: null, projectId: project.id })}
              className="bg-blue-600 text-white hover:bg-blue-700 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs"
            >
              <Plus size={14} />
              <span>Añadir Tarea</span>
            </button>
          </div>
        </div>
        
        {/* Task List */}
        {groupTasks.length === 0 ? (
          <div className="p-8 text-center bg-gray-50/20">
            <FileText size={32} className="mx-auto text-gray-200 mb-2.5" />
            <p className="font-bold text-xs text-gray-500 uppercase tracking-wider mb-1">No hay tareas en este proyecto</p>
            <p className="text-xs text-gray-400 mb-4 max-w-xs mx-auto">Crea una tarea para empezar a registrar y monitorizar tu tiempo de trabajo.</p>
            <button
              onClick={() => setTaskModal({ task: null, projectId: project.id })}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 text-white hover:bg-blue-700 rounded-xl text-xs font-bold transition-all shadow-xs"
            >
              <Plus size={14} />
              Crear primera tarea
            </button>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {groupTasks.map(task => renderTaskItem(task, false))}
          </div>
        )}
        {doneCount > 0 && !doneByProject[project.id] && (
          <button
            onClick={() => loadDoneForProject(project.id)}
            disabled={loadingDone === project.id}
            className="w-full py-2 text-[11px] font-bold text-gray-500 hover:text-blue-600 hover:bg-gray-50 border-t border-gray-100 disabled:opacity-50"
          >
            {loadingDone === project.id ? 'Cargando…' : `Ver ${doneCount} tarea${doneCount === 1 ? '' : 's'} completada${doneCount === 1 ? '' : 's'}`}
          </button>
        )}
      </div>
    );
  };

  if (loading && projects.length === 0) return <Spinner />;

  return (
    <div className="p-4 pb-2 bg-gray-50 min-h-full">
      {/* Header Toolbar */}
      <div className="mb-6 space-y-4">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h2 className="text-lg font-bold text-gray-800 tracking-tight flex items-center gap-2">
              Proyectos y Tareas
            </h2>
            <p className="text-xs text-gray-400 mt-0.5 font-medium">Control económico, tiempos y tareas sincronizados</p>
          </div>
          
          <div className="flex items-center gap-2.5 w-full sm:w-auto flex-wrap">
            <button
              onClick={() => setProjectModal({ project: null })}
              className="bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2 shadow-2xs shrink-0"
            >
              <FolderPlus size={15} className="text-blue-600" /> Nuevo proyecto
            </button>
            <button
              onClick={() => { setIsDailyHoursOpen(true); }}
              className="bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all shadow-2xs shrink-0"
              title="Consultar horas imputadas por día"
            >
              <Clock size={15} className="text-blue-600" />
              <span>Horas por día</span>
              {todayUserSeconds > 0 && (
                <span className="bg-blue-50 text-blue-700 text-[10px] font-mono px-1.5 py-0.5 rounded-md border border-blue-100 font-bold">
                  {formatShortDuration(todayUserSeconds)} hoy
                </span>
              )}
            </button>
            
            <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-gray-200 shadow-2xs ml-auto sm:ml-0">
              <button 
                onClick={() => setViewMode('mine')}
                className={cn("px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1", viewMode === 'mine' ? "bg-blue-600 text-white shadow-xs" : "text-gray-500 hover:bg-gray-50")}
              >
                <CheckSquare size={14} />
                Mis tareas
              </button>
              <button 
                onClick={() => setViewMode('all')}
                className={cn("px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1", viewMode === 'all' ? "bg-blue-600 text-white shadow-xs" : "text-gray-500 hover:bg-gray-50")}
              >
                Proyectos
              </button>
              <button 
                onClick={() => setViewMode('favorites')}
                className={cn("px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1", viewMode === 'favorites' ? "bg-blue-600 text-white shadow-xs" : "text-gray-500 hover:bg-gray-50")}
              >
                <Star size={14} fill={viewMode === 'favorites' ? "currentColor" : "none"} />
                Favoritas
              </button>
            </div>
          </div>
        </div>

        {/* Filtro por estado del proyecto */}
        {viewMode === 'all' && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1 mr-1 shrink-0">
              <Filter size={12} />
              Estado:
            </span>
            {statusOptions.map(opt => (
              <button
                key={opt.id}
                onClick={() => setSelectedStatus(opt.id)}
                className={cn(
                  "px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all",
                  selectedStatus === opt.id
                    ? "bg-gray-800 text-white shadow-xs"
                    : "bg-white border border-gray-200 text-gray-600 hover:bg-gray-50"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
        
        {/* Search Bar */}
        <div className="relative w-full">
          <Search size={16} className="absolute left-3 top-3 text-gray-400" />
          <input 
            type="text" 
            placeholder={viewMode === 'favorites' ? "Buscar en tareas favoritas..." : viewMode === 'mine' ? "Buscar en mis tareas..." : "Buscar proyectos o tareas..."} 
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-white border border-gray-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 shadow-2xs"
          />
        </div>
      </div>

      {saveSuccess && (
        <div className="bg-green-50 border border-green-100 text-green-800 px-4 py-3 rounded-xl flex items-center gap-2 mb-6 shadow-xs animate-in slide-in-from-top-2 duration-300">
          <CheckCircle2 size={18} className="text-green-500 shrink-0" />
          <span className="text-xs font-bold">{saveSuccess}</span>
        </div>
      )}

      {error && (
        <div className="p-4 mb-6 bg-red-50 border border-red-200 rounded-2xl text-red-700 flex items-start gap-3 shadow-xs">
          <AlertCircle className="shrink-0 text-red-500 mt-0.5" />
          <div className="flex-1">
            <h3 className="font-bold text-xs uppercase tracking-wider">Error de sincronización</h3>
            <p className="text-xs mt-0.5 text-red-600">{error}</p>
          </div>
          <button onClick={() => loadData()} className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-semibold transition-colors">
            Reintentar
          </button>
        </div>
      )}
      
      {viewMode === 'mine' ? (
        /* MIS TAREAS: lista al estilo de Holded (sin columnas de proyecto ni responsable) */
        <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden shadow-xs">
          <div className="bg-gray-50/80 px-4 py-3 border-b border-gray-100 flex items-center justify-between gap-3 flex-wrap">
            <h3 className="text-xs font-bold uppercase tracking-wider text-gray-700">
              Tareas asignadas a mí ({myTasksList.length})
            </h3>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showCompleted}
                  onChange={(e) => setShowCompleted(e.target.checked)}
                  className="w-3.5 h-3.5 accent-blue-600"
                />
                Mostrar completadas
              </label>
              <button
                onClick={async () => { setRefreshing(true); await loadData(true); setRefreshing(false); }}
                disabled={refreshing}
                className="px-2.5 py-1 rounded-lg border border-gray-200 bg-white text-[11px] font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                title="Vuelve a leer las tareas de Holded (como máximo una vez cada 10 minutos para toda la empresa)"
              >
                {refreshing ? 'Actualizando…' : 'Actualizar'}
              </button>
            </div>
          </div>
          <div className="hidden sm:grid grid-cols-[1fr_150px_90px_44px] gap-3 px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-gray-400 border-b border-gray-100">
            <span>Nombre</span><span>Fechas</span><span>Prioridad</span><span></span>
          </div>
          {loadingDone === 'mine' && <div className="px-4 py-2 text-[11px] text-gray-400">Cargando tareas completadas…</div>}
          {myTasksList.length === 0 ? (
            <div className="text-center py-14 text-gray-500">
              <CheckSquare size={36} className="mx-auto text-gray-300 mb-2" />
              <p className="font-bold text-sm text-gray-700">No tienes tareas asignadas{showCompleted ? '' : ' pendientes'}</p>
              {!showCompleted && <p className="text-xs text-gray-400 mt-1">Activa «Mostrar completadas» para ver también las cerradas.</p>}
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {myTasksList.map(task => {
                const done = task.closed;
                const priority = settings.priorities.find(p => p.id === task.priority);
                const canLogTime = projectMap[task.projectId]?.modules.includes('time');
                const overdue = task.dueDate && !done && isDateBefore(task.dueDate, today);
                return (
                  <div key={task.id} className="grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_150px_90px_44px] gap-x-3 gap-y-1 px-4 py-3 items-center hover:bg-gray-50/60">
                    <div className="flex items-center gap-2 min-w-0">
                      <button onClick={() => setTaskModal({ task, projectId: task.projectId })} className={`text-left text-sm font-semibold truncate hover:text-blue-600 ${done ? 'line-through text-gray-400' : 'text-gray-800'}`} title={stripHtml(task.name || '')}>
                        {stripHtml(task.name)}
                      </button>
                      <span className="text-[11px] text-gray-400 truncate shrink">{projectMap[task.projectId]?.name}</span>
                    </div>
                    <div className={`hidden sm:flex items-center gap-1.5 text-xs font-medium ${overdue ? 'text-red-500 font-semibold' : 'text-gray-500'}`}>
                      <Calendar size={13} />
                      {task.startDate || task.dueDate
                        ? `${task.startDate ? formatSafeDate(task.startDate, 'd MMM', { locale: es }, '') : ''}${task.startDate && task.dueDate ? ' → ' : ''}${task.dueDate ? formatSafeDate(task.dueDate, 'd MMM', { locale: es }, '') : ''}`
                        : 'Sin fecha'}
                    </div>
                    <span className="hidden sm:inline-block w-fit max-w-full truncate text-[10px] font-bold px-2 py-0.5 rounded-md border border-gray-200 text-gray-600" style={priority?.color ? { borderColor: priority.color } : undefined}>{optionLabel(priority, '—')}</span>
                    <button
                      onClick={() => setTimeModal(task)}
                      disabled={!canLogTime}
                      className="w-8 h-8 rounded-xl bg-white border border-gray-200 text-gray-500 flex items-center justify-center hover:bg-gray-50 hover:border-gray-300 transition-colors shadow-2xs disabled:opacity-50 justify-self-end"
                      title={canLogTime ? 'Imputar tiempo' : 'Este proyecto no tiene activado el módulo de tiempo en Holded'}
                    >
                      <Clock size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : viewMode === 'favorites' ? (
        /* VISTA EXCLUSIVA DE TAREAS FAVORITAS (SIN AGRUPAR POR PROYECTO) */
        favoriteTasksList.length === 0 ? (
          <div className="text-center py-16 text-gray-500 bg-white rounded-2xl border border-dashed border-gray-200 shadow-xs max-w-md mx-auto">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-500 flex items-center justify-center mx-auto mb-3">
              <Star size={24} fill="currentColor" />
            </div>
            <p className="font-bold text-sm text-gray-800">No tienes tareas favoritas</p>
            <p className="text-xs text-gray-400 mt-1.5 max-w-xs mx-auto leading-relaxed">
              Marca las tareas que realizas habitualmente con la estrella para tenerlas reunidas en esta lista y poder imputar tiempo rápidamente sin navegar por proyectos.
            </p>
            <button 
              onClick={() => setViewMode('all')}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 text-white hover:bg-blue-700 rounded-xl text-xs font-bold transition-all shadow-xs"
            >
              Ver todas las tareas
            </button>
          </div>
        ) : (
          <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden shadow-xs">
            <div className="bg-gray-50/80 px-5 py-3.5 border-b border-gray-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Star size={16} className="text-amber-500" fill="currentColor" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-700">
                  Tareas habituales y frecuentes ({favoriteTasksList.length})
                </h3>
              </div>
              <span className="text-[11px] text-gray-400">
                Acceso rápido para registrar tiempos sin proyectos
              </span>
            </div>
            <div className="divide-y divide-gray-100">
              {favoriteTasksList.map(task => renderTaskItem(task, true))}
            </div>
          </div>
        )
      ) : (
        /* VISTA POR PROYECTOS */
        filteredProjects.length === 0 ? (
          <div className="text-center py-16 text-gray-500 bg-white rounded-2xl border border-dashed border-gray-200 shadow-xs max-w-md mx-auto">
            <FolderPlus size={44} className="mx-auto text-gray-300 mb-3" />
            <p className="font-bold text-sm text-gray-700">No se encontraron proyectos</p>
            <p className="text-xs text-gray-400 mt-1 max-w-xs mx-auto">
              {selectedStatus !== 'all' 
                ? 'No hay proyectos en este estado. Prueba con «Todos».' 
                : 'Holded solo comparte con la extensión los proyectos visibles para toda la cuenta; los privados no aparecen.'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredProjects.map(p => renderProjectGroup(p))}
          </div>
        )
      )}

      {taskModal && (
        <TaskModal
          task={taskModal.task} projectId={taskModal.projectId}
          projects={projects} settings={settings} users={users}
          onClose={() => setTaskModal(null)}
          onSaved={message => { flash(message); void reload(); }}
        />
      )}
      {timeModal && (
        <TimeEntryModal
          projectId={timeModal.projectId} taskId={timeModal.id} title={stripHtml(timeModal.name)} defaultDate={todayStr}
          onClose={() => setTimeModal(null)} onSaved={addLocalTime}
        />
      )}
      {summaryProject && <ProjectSummaryModal project={summaryProject} users={users} onClose={() => setSummaryProject(null)} />}
      {timesProject && (
        <ProjectTimesModal
          project={timesProject} tasks={[...tasks, ...(doneByProject[timesProject.id] || [])]} users={users}
          onClose={() => setTimesProject(null)} onChanged={() => { if (timesLoaded) void refreshTimesOnly(); }}
        />
      )}
      {projectModal && (
        <ProjectModal
          project={projectModal.project} users={users}
          onClose={() => setProjectModal(null)}
          onSaved={message => { flash(message); void reload(); }}
        />
      )}

      {/* Modal de Horas Imputadas por Día */}
      <DailyHoursModal
        isOpen={isDailyHoursOpen}
        onClose={() => setIsDailyHoursOpen(false)}
        times={allTimesList}
        projects={projects}
        tasks={tasks}
        currentUserId={holdedUserId}
        employees={users}
        onRefresh={refreshTimesOnly}
        onDeleteTime={async (timeId) => {
          await projectsService.deleteTime(holdedApiKey, timeId);
          setAllTimesList(prev => prev.filter(t => t.id !== timeId));
        }}
      />
    </div>
  );
}

