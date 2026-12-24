import { useEffect, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { parseHoldedNumber, projectsService, type Project, type ProjectUser } from '../services/projects';
import { Spinner } from './Spinner';
import { ErrorBox, Modal } from './ui';

const money = (v: string | null | undefined) => {
  const n = parseHoldedNumber(v);
  return n === null ? '—' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(n);
};
const hours = (v: string | null | undefined) => `${(parseHoldedNumber(v) ?? 0).toLocaleString('es-ES', { maximumFractionDigits: 2 })} h`;
const ROLE: Record<string, string> = { admin: 'Administrador', manager: 'Responsable', member: 'Miembro' };

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-gray-50 border border-gray-100 rounded-xl p-3">
      <span className="text-[10px] text-gray-400 font-semibold uppercase block mb-1">{label}</span>
      <span className="text-sm font-bold text-gray-800 font-mono">{value}</span>
    </div>
  );
}

export function ProjectSummaryModal({ project: listed, users, onClose }: { project: Project; users: ProjectUser[]; onClose: () => void }) {
  const { holdedApiKey } = useAppContext();
  const [project, setProject] = useState(listed);
  const [economics, setEconomics] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const hasBilling = listed.modules.includes('billing');

  useEffect(() => {
    const fail = (e: any) => setError(e.message);
    Promise.all([
      projectsService.getProject(holdedApiKey, listed.id).then(setProject).catch(fail),
      // Holded responde con un error si el proyecto no tiene facturación: no se pide
      hasBilling ? projectsService.getProjectSummary(holdedApiKey, listed.id).then(setEconomics).catch(fail) : null,
    ]).finally(() => setLoading(false));
  }, [holdedApiKey, listed.id, hasBilling]);

  const { total_tasks: total, done_tasks: done } = project.summary;
  const progress = total > 0 ? Math.round((done / total) * 100) : 0;
  const p = economics?.profitability;
  const s = economics?.economic_status;

  return (
    <Modal title="Resumen del proyecto" subtitle={project.name} icon={<TrendingUp size={18} />} onClose={onClose} wide>
      <div className="p-6 overflow-y-auto space-y-6">
        {error && <ErrorBox>{error}</ErrorBox>}
        <section className="space-y-3">
          <div className="flex justify-between text-xs font-bold text-gray-700"><h4>Avance de las tareas</h4><span>{progress} %</span></div>
          <div className="w-full bg-blue-100/60 rounded-full h-2.5 overflow-hidden"><div className="bg-blue-600 h-2.5" style={{ width: `${progress}%` }} /></div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Stat label="Tareas" value={total} />
            <Stat label="Pendientes" value={Math.max(0, total - done)} />
            <Stat label="Horas imputadas" value={hours(project.summary.hours)} />
            <Stat label="Horas estimadas" value={hours(project.summary.estimated_hours)} />
          </div>
        </section>

        {loading ? <Spinner /> : !hasBilling ? (
          <p className="text-xs text-gray-500 bg-gray-50 rounded-xl p-3">Este proyecto no tiene activada la facturación, así que Holded no da datos económicos. Puedes activarla desde «Editar».</p>
        ) : economics && (
          <>
            <section>
              <h4 className="text-xs font-bold text-gray-700 mb-3">Situación económica (sin impuestos)</h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Stat label="Presupuestado" value={money(s?.quoted)} />
                <Stat label="Facturado" value={money(s?.billed)} />
                <Stat label="Cobrado" value={money(s?.collected)} />
                <Stat label="Pendiente de cobro" value={money(s?.remaining)} />
              </div>
            </section>
            <section>
              <h4 className="text-xs font-bold text-gray-700 mb-3">Rentabilidad</h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Stat label="Ventas" value={money(p?.sales)} />
                <Stat label="Gastos (compras)" value={money(p?.expenses?.documents)} />
                <Stat label="Coste de horas" value={money(p?.expenses?.personnel)} />
                <Stat label="Beneficio" value={money(p?.profit)} />
              </div>
            </section>
          </>
        )}

        {project.members.length > 0 && (
          <section>
            <h4 className="text-xs font-bold text-gray-700 mb-2">Equipo</h4>
            <ul className="divide-y divide-gray-100 border border-gray-100 rounded-xl">
              {project.members.map(m => (
                <li key={m.user_id} className="p-3 flex justify-between text-xs">
                  <span className="font-semibold text-gray-800">{users.find(u => u.id === m.user_id)?.name || 'Usuario'}</span>
                  <span className="text-gray-500">{ROLE[m.role] || m.role}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
}
