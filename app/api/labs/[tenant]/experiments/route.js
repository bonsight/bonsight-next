import { isAuthorizedForTenant, getCurrentLabsUser } from '@/lib/labs/auth';
import { listExperimentsForUser, createExperiment, summarizeExperiment } from '@/lib/labs/experiments';
import { getUserById } from '@/lib/labs/users';
import { labsReadOnlyResponse } from '@/lib/labs/readOnly';

export async function GET(req, { params }) {
  const { tenant } = await params;
  if (!(await isAuthorizedForTenant(tenant))) {
    return Response.json({ error: 'No autorizado.' }, { status: 401 });
  }
  const user = await getCurrentLabsUser(tenant);
  if (!user) return Response.json({ error: 'No autorizado.' }, { status: 401 });
  const experiments = await listExperimentsForUser(tenant, user);
  const enriched = await Promise.all(experiments.map((m) => summarizeExperiment(tenant, m, user.id)));
  return Response.json({ experiments: enriched });
}

export async function POST(req, { params }) {
  const { tenant } = await params;
  const readOnly = labsReadOnlyResponse(tenant);
  if (readOnly) return readOnly;
  if (!(await isAuthorizedForTenant(tenant))) {
    return Response.json({ error: 'No autorizado.' }, { status: 401 });
  }
  const user = await getCurrentLabsUser(tenant);
  if (!user) return Response.json({ error: 'No autorizado.' }, { status: 401 });
  if (user.role !== 'Director' && user.role !== 'Supervisor') {
    return Response.json({ error: 'Solo un Director o Supervisor puede crear proyectos.' }, { status: 403 });
  }

  const {
    name, purpose, hypothesis, successCriteria, supervisorIds, code, type, hasBudget, budgetAmount, budgetCurrency,
    projectKind, fechaInicioProyecto, fechaFinProyecto, tasks, partidas,
  } = await req.json();
  if (!name?.trim()) return Response.json({ error: 'El nombre es requerido.' }, { status: 400 });

  const ids = new Set(Array.isArray(supervisorIds) ? supervisorIds : []);
  // Si quien crea es Supervisor, se asegura a sí mismo en la lista — listExperimentsForUser
  // solo le muestra proyectos donde está en supervisorIds, así que sin esto se crearía un
  // proyecto que su propio creador no vuelve a ver.
  if (user.role === 'Supervisor') ids.add(user.id);
  const supervisors = await Promise.all([...ids].map((id) => getUserById(tenant, id)));
  const validSupervisorIds = supervisors.filter((u) => u?.role === 'Supervisor').map((u) => u.id);

  // Tareas iniciales (import de Excel, proyecto civil) — cada responsable tiene que ser una
  // persona activa real del roster del tenant, nunca texto libre. Una tarea puede tener más
  // de un responsable (ej. "Percy C. / Anthony M." en el Excel).
  let validTasks = [];
  if (projectKind === 'civil' && Array.isArray(tasks)) {
    const allIds = [...new Set(tasks.flatMap((t) => (Array.isArray(t.responsables) ? t.responsables : [])).filter(Boolean))];
    const responsables = await Promise.all(allIds.map((rid) => getUserById(tenant, rid)));
    const validResponsableIds = new Set(responsables.filter((u) => u && u.active !== false).map((u) => u.id));
    validTasks = tasks.map((t) => ({
      ...t,
      responsables: (Array.isArray(t.responsables) ? t.responsables : []).filter((rid) => validResponsableIds.has(rid)),
    }));
  }

  const meta = await createExperiment(tenant, {
    name, purpose, hypothesis, successCriteria, supervisorIds: validSupervisorIds,
    code, type, hasBudget, budgetAmount, budgetCurrency,
    projectKind, fechaInicioProyecto, fechaFinProyecto,
    tasks: validTasks, partidas: projectKind === 'civil' ? partidas : undefined,
  });
  return Response.json({ ok: true, meta });
}
