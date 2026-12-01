// Tool de solo lectura para que el chat general de Kai Next pueda responder sobre el módulo
// Proyectos — hasta ahora esa sección no tenía ninguna tool (ver agentShared.js), así que el
// chat no podía ver nada de lo que vive ahí (ni los de "desarrollo" ni los "seguimiento"/"civil"/"experimental"), aunque sea el mismo tenant/sesión.
// Respeta la misma visibilidad por persona que ya usa la página de Proyectos
// (listProjectsForPerson) — no por chequeo aparte, para no divergir del criterio real de acceso.
import { STATUS_COLUMNS, listTasks as listDevStoreTasks } from '@/lib/kaiNext/devStore';
import { listProjectsForPerson, getProject, resolveProjectAccessLevel } from '@/lib/kaiNext/projects';
import { listTenantUsers } from '@/lib/kai/tenantUsers';

export const QUERY_PROJECTS_TOOL = {
  name: 'query_projects',
  description: 'Consulta los Proyectos de Kai Next (desarrollo, seguimiento, obra civil, experimental) visibles para la persona que está chateando. Sin project_name devuelve la lista de proyectos con su estado, avance, cuántas tareas hay por columna (Backlog, Por hacer, En curso, etc) y el total de horas estimadas vs. horas reales registradas. Con project_name trae el detalle de tareas de ese proyecto puntual (responsable, mini proyecto, descripción, fechas, si está vencida, prioridad, horas estimadas y reales de cada una), incluidas las que están en Backlog — en proyectos de Seguimiento/Civil, "miniProyecto" y "descripcion" ya vienen tal cual están guardados, no hace falta inferirlos. Úsala para preguntas de status de proyectos, horas estimadas/cumplidas, análisis de backlog, tareas pendientes o vencidas, carga de trabajo por responsable, etc.',
  input_schema: {
    type: 'object',
    properties: {
      project_name: { type: 'string', description: 'Nombre (o parte del nombre) de un proyecto puntual para traer el detalle de sus tareas. Si se omite, devuelve la lista de todos los proyectos visibles con su resumen.' },
    },
  },
};

const today = () => new Date().toISOString().slice(0, 10);

function statusLabel(id) {
  return STATUS_COLUMNS.find((c) => c.id === id)?.name ?? id ?? 'Sin estado';
}

// Seguimiento/Civil guardan el estado como id ('todo', 'doing'…): al chat le llega el nombre en
// español, igual que en la pantalla, para que no lo repita en inglés interno («(doing)»).
const TRACKING_STATUS = { backlog: 'Backlog', todo: 'Por hacer', doing: 'Haciendo', review: 'En revisión', done: 'Terminado' };
const trackingStatus = (id) => TRACKING_STATUS[id] ?? id ?? 'Sin estado';

function summarizeByStatus(labels) {
  const counts = {};
  for (const l of labels) counts[l] = (counts[l] ?? 0) + 1;
  return counts;
}

async function loadDesarrolloTasks(tenant, meta) {
  return listDevStoreTasks(tenant, meta.id);
}

function devTaskRow(t) {
  const vencida = t.status !== 'Done' && !!t.dueDate && t.dueDate < today();
  return {
    tarea: t.title,
    estado: statusLabel(t.status),
    responsable: t.responsableName,
    colaboradores: (t.colaboradores ?? []).map((c) => c.name),
    creada: t.startDate,
    vence: t.dueDate,
    vencida,
    prioridad: t.priority,
    iniciativa: t.iniciativaName,
    horasEstimadas: t.estimatedHours ?? null,
    horasReales: t.actualHours ?? null,
  };
}

function trackingTaskRow(t, peopleById) {
  const done = t.status === 'done';
  const vencida = !done && !!t.fechaFin && t.fechaFin < today();
  return {
    tarea: t.nombre,
    estado: trackingStatus(t.status),
    // Mini proyecto real de la tarea — antes no viajaba acá, así que el chat no tenía forma de
    // saber a cuál pertenece cada una y terminaba inventando categorías propias por keyword en
    // vez de reportar el dato real que ya existe en Redis (ver `fase` en lib/kaiNext/projects.js).
    miniProyecto: t.fase || null,
    descripcion: t.descripcion || null,
    responsables: (t.responsables ?? []).map((id) => peopleById.get(id) ?? id),
    inicio: t.fechaInicio ?? null,
    vence: t.fechaFin ?? null,
    vencida,
    prioridad: t.prioridad ?? null,
    horasEstimadas: t.estimatedHours ?? null,
    horasReales: t.actualHours ?? null,
  };
}

const sumHours = (tasks, key) => {
  const sum = tasks.reduce((acc, t) => acc + (Number(t[key]) || 0), 0);
  return sum > 0 ? sum : null;
};

async function buildProjectSummary(tenant, meta, peopleById) {
  const base = { name: meta.name, kind: meta.projectKind, status: meta.status };
  if (meta.projectKind === 'desarrollo') {
    const tasks = await loadDesarrolloTasks(tenant, meta);
    const notDone = tasks.filter((t) => t.status !== 'Done');
    return {
      ...base,
      totalTareas: tasks.length,
      porEstado: summarizeByStatus(tasks.map((t) => statusLabel(t.status))),
      vencidas: notDone.filter((t) => t.dueDate && t.dueDate < today()).length,
      horasEstimadas: sumHours(tasks, 'estimatedHours'),
      horasReales: sumHours(tasks, 'actualHours'),
    };
  }
  if (meta.projectKind === 'seguimiento' || meta.projectKind === 'civil') {
    const { tasks } = await getProject(tenant, meta.id);
    const list = tasks ?? [];
    const notDone = list.filter((t) => t.status !== 'done');
    return {
      ...base,
      totalTareas: list.length,
      porEstado: summarizeByStatus(list.map((t) => trackingStatus(t.status))),
      vencidas: notDone.filter((t) => t.fechaFin && t.fechaFin < today()).length,
      horasEstimadas: sumHours(list, 'estimatedHours'),
      horasReales: sumHours(list, 'actualHours'),
    };
  }
  // experimental: no tiene tareas en el mismo sentido (usa Pruebas/Ejecuciones), queda con el resumen base.
  return base;
}

export async function executeQueryProjectsTool(input, { tenant, identity }) {
  const level = resolveProjectAccessLevel(identity);
  const projects = await listProjectsForPerson(tenant, { ...level, personId: identity.personId, empresaIds: identity.empresaIds });
  if (!projects.length) return { error: 'No hay proyectos visibles para esta persona en Kai Next.' };

  const projectName = input?.project_name?.trim().toLowerCase();
  if (!projectName) {
    const peopleById = new Map((await listTenantUsers(tenant)).map((p) => [p.id, p.name || p.email]));
    const projectsSummary = await Promise.all(projects.map((m) => buildProjectSummary(tenant, m, peopleById)));
    return { projects: projectsSummary };
  }

  const meta = projects.find((p) => p.name?.toLowerCase().includes(projectName));
  if (!meta) return { error: `No encontré ningún proyecto visible que coincida con "${input.project_name}".` };

  if (meta.projectKind === 'desarrollo') {
    const tasks = await loadDesarrolloTasks(tenant, meta);
    return { project: meta.name, kind: meta.projectKind, tasks: tasks.map(devTaskRow) };
  }
  if (meta.projectKind === 'seguimiento' || meta.projectKind === 'civil') {
    const peopleById = new Map((await listTenantUsers(tenant)).map((p) => [p.id, p.name || p.email]));
    const { tasks } = await getProject(tenant, meta.id);
    return { project: meta.name, kind: meta.projectKind, tasks: (tasks ?? []).map((t) => trackingTaskRow(t, peopleById)) };
  }
  return { project: meta.name, kind: meta.projectKind, error: 'Este tipo de proyecto no tiene tareas en el mismo formato (es experimental: usa Pruebas/Ejecuciones).' };
}
