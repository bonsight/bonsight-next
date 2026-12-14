import { Redis } from '@upstash/redis';
import { isCapabilityAllowed } from '@/lib/kaiNext/capabilities';
import { empresaAllows, getEmpresaScope } from '@/lib/kaiNext/empresas';
import { getTenantUserById } from '@/lib/kai/tenantUsers';
import { getDriveConfig, ensureSubfolder, uploadFile, trashFile, shareWithDomain, downloadFileBase64 } from '@/lib/kaiNext/projectsDrive';
import { FASE_OPTIONS, getRoadmap as getDevRoadmap, listTasks as listDevStoreTasks, hasDevData, clearDevData } from '@/lib/kaiNext/devStore';

// Proyectos de Kai Next — inspirado en el producto Proyectos de Labs (`lib/labs/experiments.js`,
// internamente "Experiment" ahí) pero con datos y roster PROPIOS: no son los mismos registros
// de Labs (que vive bajo su propio roster/login separado), sino una reimplementación bajo el
// tenant/roster que ya comparten Kai y Aria (lib/kai/tenantUsers.js). Namespace `kainext:`
// porque "Proyectos" no existe en Kai Legacy bajo ninguna forma (ver criterio en
// lib/kaiNext/capabilities.js / analyses.js: kai: = ya existía en Legacy, kainext: = nuevo).
//
// Fase 1 (actual): solo projectKind='seguimiento' — Tareas + Historia, sin presupuesto/IA/Drive.
// Fases siguientes amplían este mismo archivo con tests/executions/feedback/reports/
// metaHistory/documents/partidas/gastos, mismo patrón que experiments.js.
const kv = new Redis({
  url: process.env.KV_REST_API_URL,
  token: process.env.KV_REST_API_TOKEN,
});

const projectsIndexKey = (tenant) => `kainext:${tenant}:projects`;
const projectMetaKey = (tenant, id) => `kainext:${tenant}:project:${id}:meta`;
const tasksKey = (tenant, id) => `kainext:${tenant}:project:${id}:tasks`;
const eventsKey = (tenant, id) => `kainext:${tenant}:project:${id}:events`;
const partidasKey = (tenant, id) => `kainext:${tenant}:project:${id}:partidas`;
const gastosKey = (tenant, id) => `kainext:${tenant}:project:${id}:gastos`;
const documentsKey = (tenant, id) => `kainext:${tenant}:project:${id}:documents`;
const gruposKey = (tenant, id) => `kainext:${tenant}:project:${id}:grupos`;
const tipologiasKey = (tenant, id) => `kainext:${tenant}:project:${id}:tipologias`;
const testsKey = (tenant, id) => `kainext:${tenant}:project:${id}:tests`;
const executionsKey = (tenant, id) => `kainext:${tenant}:project:${id}:executions`;
// Traídos de Labs (lib/labs/experiments.js) con el mismo formato, para que la migración copie
// tal cual: feedback/comentarios por ítem, reportes con aprobación y el resumen de IA por rol.
const feedbackKey = (tenant, id) => `kainext:${tenant}:project:${id}:feedback`;
const reportsKey = (tenant, id) => `kainext:${tenant}:project:${id}:reports`;
const summaryKey = (tenant, id, role) => `kainext:${tenant}:project:${id}:summary:${role}`;

// 'civil' y 'seguimiento' comparten Cronograma — 'civil' suma Presupuesto encima (fases
// siguientes). 'experimental' no tiene tareas, tiene Pruebas/Ejecuciones (fase siguiente).
export const TASK_TRACKING_KINDS = ['civil', 'seguimiento'];
// 'desarrollo' es distinto a los otros 3: su contenido (Iniciativas/Épicas/Tareas) vive en
// Notion, no acá — ver lib/kaiNext/projectsNotion.js. El registro de acá es solo un puntero.
export const PROJECT_KINDS = ['experimental', 'civil', 'seguimiento', 'desarrollo'];
export const PROJECT_STATUSES = ['activo', 'pausado', 'completado'];

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function taskResponsables(task) {
  return Array.isArray(task?.responsables) ? task.responsables : [];
}

// Cada persona va en un solo grupo: quien es responsable o colaborador no queda además en copia.
function cleanCopia(enCopia, responsables) {
  const own = new Set(Array.isArray(responsables) ? responsables : []);
  return [...new Set((Array.isArray(enCopia) ? enCopia : []).filter((x) => typeof x === 'string' && !own.has(x)))];
}

// Quiénes se sumaron a una tarea entre dos versiones: el nuevo Responsable (responsables[0]),
// Colaboradores nuevos y personas nuevas En copia. Para avisarles (lib/kaiNext/notifications.js).
export function taskPeopleDiff(prev, next) {
  const before = new Set([...(prev?.responsables ?? []), ...(prev?.enCopia ?? [])]);
  const added = [];
  const resp = next?.responsables ?? [];
  if (resp[0] && resp[0] !== prev?.responsables?.[0]) added.push({ id: resp[0], role: 'responsable' });
  for (const id of resp.slice(1)) if (!before.has(id)) added.push({ id, role: 'colaborador' });
  for (const id of next?.enCopia ?? []) if (!before.has(id)) added.push({ id, role: 'copia' });
  return added;
}

// Personas relacionadas con una tarea: quien la creó, responsable, colaboradores y en copia.
export function taskRelatedIds(task) {
  return [...new Set([task?.createdBy, ...taskResponsables(task), ...(task?.enCopia ?? [])].filter(Boolean))];
}

function normName(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

// Arma Tareas y Partidas iniciales (import de Excel) y linkea cada Tarea a su Partida por
// coincidencia de nombre — port directo de linkTasksToPartidas en lib/labs/experiments.js.
// El "ejecutado" de un Excel importado no tiene factura de respaldo — en vez de escribirlo
// directo en la partida (ejecutado siempre se deriva de sus gastos, ver applyGastosToPartidas),
// se crea un gasto sintético marcado `imported: true` para no perder el dato.
function linkTasksToPartidas(rawTasks, rawPartidas) {
  const now = new Date().toISOString();
  const gastos = [];
  const partidas = (Array.isArray(rawPartidas) ? rawPartidas : []).map((p) => {
    const cantidad = p.cantidad != null && p.cantidad !== '' ? Number(p.cantidad) : null;
    const precioUnitario = p.precioUnitario != null && p.precioUnitario !== '' ? Number(p.precioUnitario) : null;
    const partidaId = generateId();
    const ejecutadoImportado = p.ejecutado != null && p.ejecutado !== '' ? Number(p.ejecutado) : 0;
    if (ejecutadoImportado > 0) {
      gastos.push({
        id: generateId(),
        partidaId,
        monto: ejecutadoImportado,
        fecha: now,
        proveedor: p.proveedor || '',
        nota: 'Importado desde Excel — sin comprobante.',
        attachments: [],
        imported: true,
        createdBy: 'Importación',
        createdAt: now,
      });
    }
    return {
      id: partidaId,
      etapa: p.etapa || '',
      descripcion: p.descripcion || '',
      cantidad,
      unidad: p.unidad || '',
      precioUnitario,
      importe: p.importe != null && p.importe !== '' ? Number(p.importe) : (cantidad != null && precioUnitario != null ? cantidad * precioUnitario : 0),
      ejecutado: 0,
      proveedor: p.proveedor || '',
      comentarios: p.comentarios || '',
      origen: 'inicial',
      createdAt: now,
      updatedAt: now,
    };
  });
  const partidaByName = new Map(partidas.map((p) => [normName(p.descripcion), p.id]));

  const tasks = (Array.isArray(rawTasks) ? rawTasks : []).map((t) => ({
    id: generateId(),
    fase: t.fase || '',
    nombre: t.nombre || '',
    responsables: Array.isArray(t.responsables) ? t.responsables : [],
    fechaInicio: t.fechaInicio || null,
    fechaFin: t.fechaFin || null,
    duracionDias: t.duracionDias != null && t.duracionDias !== '' ? Number(t.duracionDias) : null,
    progreso: Number(t.progreso) >= 100 ? 100 : 0,
    status: Number(t.progreso) >= 100 ? 'done' : 'todo',
    partidaId: partidaByName.get(normName(t.nombre)) || null,
    createdAt: now,
    updatedAt: now,
  }));

  return { linkedTasks: tasks, linkedPartidas: partidas, linkedGastos: gastos };
}

// "Ejecutado" se deriva siempre de los gastos (cada uno con factura de respaldo opcional),
// nunca se guarda en la partida — así computeCivilMetrics/Breakdown/Alerts (que solo leen
// p.ejecutado) reciben partidas ya con el total correcto.
function applyGastosToPartidas(partidas, gastos) {
  const sums = new Map();
  for (const g of gastos) sums.set(g.partidaId, (sums.get(g.partidaId) || 0) + (g.monto || 0));
  return partidas.map((p) => ({ ...p, ejecutado: sums.get(p.id) || 0 }));
}

// Traduce los 3 roles jerárquicos de Labs (Director/Supervisor/Registrador) a las 2 capacidades
// que se suman en Kai Next — ver lib/kaiNext/capabilities.js. Team user = siempre Director-
// equivalente (igual que el resto de Kai Next). Vacío/ausente = sin restricción = Director-
// equivalente, mismo criterio que ya rige todo lo demás.
export function resolveProjectAccessLevel({ isTeamUser, access }) {
  const isDirectorLevel = !!isTeamUser || isCapabilityAllowed(access, 'proyectos_director');
  const isSupervisorLevel = isDirectorLevel || isCapabilityAllowed(access, 'proyectos_supervisor');
  return { isDirectorLevel, isSupervisorLevel };
}

// "Sus" tareas: las que tiene a cargo, o las que creó y todavía no tienen responsable.
export function isOwnTask(task, personId) {
  if (!personId || !task) return false;
  const responsables = taskResponsables(task);
  return responsables.includes(personId) || (!responsables.length && task.createdBy === personId);
}

// Un Team member solo borra lo que creó y todavía no empezó.
export function canDeleteOwnTask(task, personId) {
  return !!personId && task?.createdBy === personId
    && ['backlog', 'todo'].includes(task.status) && !(Number(task.actualHours) > 0);
}

// Lo que un Team member puede cambiar de sus tareas (ver [taskId]/route.js).
export const OWN_TASK_FIELDS = ['descripcion', 'fechaInicio', 'fechaFin', 'duracionDias', 'estimatedHours', 'actualHours', 'order'];

// Los tres niveles, por proyecto:
// - Director: todos los proyectos.
// - Supervisor: solo los proyectos donde está en el equipo (al crear uno queda adentro solo).
// - Team member: ve todo el proyecto donde está, pero solo incide en sus tareas y pruebas.
//
// Antes que el rol manda la empresa: si el tenant tiene empresas, nadie toca un proyecto de una
// empresa que no tiene asignada, sea cual sea su rol (ver lib/kaiNext/empresas.js).
export function isProjectMember(identity, meta) {
  if (!empresaAllows(identity?.empresaIds, meta)) return false;
  if (resolveProjectAccessLevel(identity).isDirectorLevel) return true;
  return !!identity?.personId && !!meta?.supervisorIds?.includes(identity.personId);
}

export function supervisesProject(identity, meta) {
  if (!empresaAllows(identity?.empresaIds, meta)) return false;
  const { isDirectorLevel, isSupervisorLevel } = resolveProjectAccessLevel(identity);
  if (isDirectorLevel) return true;
  return isSupervisorLevel && isProjectMember(identity, meta);
}

// Para las rutas que ya verificaron el nivel Supervisor y solo les falta confirmar que el
// proyecto sea suyo. Devuelve el mensaje de error, o null si puede.
export async function projectSupervisionError(tenant, id, identity) {
  const meta = await getProjectMeta(tenant, id);
  if (!meta) return null; // la ruta responde 404 por su cuenta
  return supervisesProject(identity, meta) ? null : 'Solo un Supervisor de este proyecto puede hacer esto.';
}

export async function listProjects(tenant) {
  const ids = await kv.zrange(projectsIndexKey(tenant), 0, -1, { rev: true });
  if (!ids.length) return [];
  const metas = await Promise.all(ids.map((id) => kv.get(projectMetaKey(tenant, id))));
  return metas.filter(Boolean);
}

// Los Directores ven todos los proyectos de sus empresas. Supervisores y Team members ven solo
// aquellos donde están asignados: en el equipo del proyecto o con una tarea o prueba a su nombre.
//
// El filtro por empresa se resuelve acá adentro a partir de personId (no lo pasa cada llamador),
// para que ninguna ruta ni tool del chat pueda olvidarlo. Quien ya lo tiene resuelto (identity)
// puede pasar empresaIds y se ahorra la lectura. personId null = equipo Bonsight = sin filtro.
export async function listProjectsForPerson(tenant, { isDirectorLevel, personId, empresaIds }) {
  const scope = empresaIds !== undefined
    ? empresaIds
    : (personId ? await getEmpresaScope(tenant, await getTenantUserById(tenant, personId)) : null);
  const all = (await listProjects(tenant)).filter((m) => empresaAllows(scope, m));
  if (isDirectorLevel) return all;
  if (!personId) return [];

  const withVisibility = await Promise.all(
    all.map(async (m) => {
      if (m.supervisorIds?.includes(personId)) return m;
      if (TASK_TRACKING_KINDS.includes(m.projectKind)) {
        const tasks = (await kv.get(tasksKey(tenant, m.id))) ?? [];
        return tasks.some((t) => taskResponsables(t).includes(personId) || t.enCopia?.includes(personId)) ? m : null;
      }
      const tests = (await kv.get(testsKey(tenant, m.id))) ?? [];
      return tests.some((t) => t.registradorIds?.includes(personId)) ? m : null;
    })
  );
  return withVisibility.filter(Boolean);
}

export async function createProject(tenant, {
  name, code, type, supervisorIds, projectKind, fechaInicioProyecto, fechaFinProyecto, tasks, partidas,
  purpose, hypothesis, clienteName, empresaId, requiresReview, successCriteria,
}) {
  const id = generateId();
  const now = Date.now();
  const kind = PROJECT_KINDS.includes(projectKind) ? projectKind : 'seguimiento';
  const isTaskTracking = TASK_TRACKING_KINDS.includes(kind);

  const { linkedTasks, linkedPartidas, linkedGastos } = isTaskTracking
    ? linkTasksToPartidas(tasks, kind === 'civil' ? partidas : [])
    : { linkedTasks: [], linkedPartidas: [], linkedGastos: [] };

  let fechaInicioFinal = fechaInicioProyecto || null;
  let fechaFinFinal = fechaFinProyecto || null;
  if (isTaskTracking && (!fechaInicioFinal || !fechaFinFinal) && linkedTasks.length) {
    const starts = linkedTasks.map((t) => t.fechaInicio).filter(Boolean).sort();
    const ends = linkedTasks.map((t) => t.fechaFin).filter(Boolean).sort();
    fechaInicioFinal = fechaInicioFinal || starts[0] || null;
    fechaFinFinal = fechaFinFinal || ends[ends.length - 1] || null;
  }

  const meta = {
    id,
    name: String(name || '').trim() || 'Proyecto sin título',
    code: code || '',
    type: type || '',
    clienteName: typeof clienteName === 'string' ? clienteName.trim() || null : null,
    supervisorIds: Array.isArray(supervisorIds) ? supervisorIds : [],
    empresaId: empresaId || null,
    projectKind: kind,
    fechaInicioProyecto: fechaInicioFinal,
    fechaFinProyecto: fechaFinFinal,
    purpose: kind === 'experimental' ? (purpose || '') : '',
    hypothesis: kind === 'experimental' ? (hypothesis || '') : '',
    successCriteria: kind === 'experimental' && Array.isArray(successCriteria) ? successCriteria : [],
    // Seguimiento con revisión: una tarea no pasa a Hecho sin que la valide un Director o un
    // Supervisor del proyecto (queda "En revisión"). Opcional por proyecto, para no cambiarle
    // el flujo a los proyectos que ya existían.
    requiresReview: kind === 'seguimiento' ? !!requiresReview : false,
    status: 'activo',
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
  };
  await Promise.all([
    kv.set(projectMetaKey(tenant, id), meta),
    kv.zadd(projectsIndexKey(tenant), { score: now, member: id }),
    kv.set(tasksKey(tenant, id), linkedTasks),
    kv.set(eventsKey(tenant, id), []),
    kv.set(partidasKey(tenant, id), linkedPartidas),
    kv.set(gastosKey(tenant, id), linkedGastos),
    kv.set(documentsKey(tenant, id), []),
    kv.set(testsKey(tenant, id), []),
    kv.set(executionsKey(tenant, id), []),
    kv.set(feedbackKey(tenant, id), []),
    kv.set(reportsKey(tenant, id), []),
  ]);
  return meta;
}

// Ficha de un proyecto 'desarrollo'. Su contenido (iniciativas, épicas, tareas y sprints) vive
// aparte, en lib/kaiNext/devStore.js. notionProyectoId solo queda en los migrados desde Notion.
export async function createDevProjectPointer(tenant, { name, clienteName = null, supervisorIds, status = 'activo', notionProyectoId = null, empresaId = null }) {
  const id = generateId();
  const now = Date.now();
  const meta = {
    id,
    name: String(name || '').trim() || 'Proyecto sin título',
    projectKind: 'desarrollo',
    clienteName,
    empresaId: empresaId || null,
    ...(notionProyectoId ? { notionProyectoId } : {}),
    supervisorIds: Array.isArray(supervisorIds) ? supervisorIds : [],
    status,
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
  };
  await Promise.all([
    kv.set(projectMetaKey(tenant, id), meta),
    kv.zadd(projectsIndexKey(tenant), { score: now, member: id }),
  ]);
  return meta;
}

// Qué impide borrar un proyecto (vacío = se puede). Se borra solo si no tiene tareas ni documentos;
// tampoco si tiene pruebas, partidas o gastos, para no perder datos. Si no, se inactiva.
export async function projectDeleteBlockers(tenant, meta) {
  const id = meta.id;
  if (meta.projectKind === 'desarrollo') {
    const [dev, docs] = await Promise.all([hasDevData(tenant, id), kv.get(documentsKey(tenant, id))]);
    return [dev && 'tiene iniciativas, tareas o sprints', (docs ?? []).length && 'tiene documentos'].filter(Boolean);
  }
  const [tasks, docs, tests, partidas, gastos] = await Promise.all([tasksKey, documentsKey, testsKey, partidasKey, gastosKey].map((key) => kv.get(key(tenant, id))));
  const n = (x) => (Array.isArray(x) ? x.length : 0);
  return [
    n(tasks) && `tiene ${n(tasks)} ${n(tasks) === 1 ? 'tarea' : 'tareas'}`,
    n(docs) && `tiene ${n(docs)} ${n(docs) === 1 ? 'documento' : 'documentos'}`,
    n(tests) && 'tiene pruebas',
    (n(partidas) || n(gastos)) && 'tiene partidas o gastos',
  ].filter(Boolean);
}

export async function deleteProject(tenant, meta) {
  const id = meta.id;
  const keys = [projectMetaKey, tasksKey, eventsKey, partidasKey, gastosKey, documentsKey, gruposKey, tipologiasKey, testsKey, executionsKey, feedbackKey, reportsKey].map((key) => key(tenant, id));
  keys.push(...(await kv.keys(summaryKey(tenant, id, '*')))); // resúmenes de IA por rol
  await kv.zrem(projectsIndexKey(tenant), id);
  await kv.del(...keys);
  if (meta.projectKind === 'desarrollo') await clearDevData(tenant, id);
}

export async function getProjectMeta(tenant, id) {
  return kv.get(projectMetaKey(tenant, id));
}

export async function getProject(tenant, id) {
  const [meta, tasks, events, partidasRaw, gastos, documents, tests, executions, grupos, tipologias, feedback, reports] = await Promise.all([
    kv.get(projectMetaKey(tenant, id)),
    kv.get(tasksKey(tenant, id)),
    kv.get(eventsKey(tenant, id)),
    kv.get(partidasKey(tenant, id)),
    kv.get(gastosKey(tenant, id)),
    kv.get(documentsKey(tenant, id)),
    kv.get(testsKey(tenant, id)),
    kv.get(executionsKey(tenant, id)),
    kv.get(gruposKey(tenant, id)),
    kv.get(tipologiasKey(tenant, id)),
    kv.get(feedbackKey(tenant, id)),
    kv.get(reportsKey(tenant, id)),
  ]);
  if (!meta) return null;
  const tasksList = tasks ?? [];
  const gastosList = gastos ?? [];
  const partidasList = applyGastosToPartidas(partidasRaw ?? [], gastosList);
  const civilMetrics = meta.projectKind === 'civil' ? computeCivilMetrics(tasksList, partidasList, meta) : null;
  const civilAlerts = civilMetrics ? computeCivilAlerts(tasksList, partidasList, civilMetrics) : [];
  return {
    meta, tasks: tasksList, events: events ?? [],
    partidas: partidasList, gastos: gastosList, civilMetrics, civilAlerts,
    documents: documents ?? [],
    tests: tests ?? [], executions: executions ?? [],
    grupos: grupos ?? [],
    tipologias: tipologias ?? [],
    feedback: feedback ?? [],
    reports: reports ?? [],
  };
}

// Pausar/completar bloquea de verdad la gestión (no es solo una etiqueta) — se chequea en las
// routes de tareas antes de crear/editar/eliminar, mismo criterio que projectInactiveMessage
// de Labs.
export function projectInactiveMessage(meta) {
  if (!meta.status || meta.status === 'activo') return null;
  const label = meta.status === 'pausado' ? 'pausado' : 'completado';
  return `Este proyecto está ${label} — reactivalo desde "Editar detalles" para poder gestionar tareas.`;
}

// Detalles editables por el Director. Cada cambio queda en la Historia del proyecto (quién,
// cuándo, de qué a qué) — mismo criterio que el metaHistory de Labs, pero como evento normal de
// Historia para que se vea junto con todo lo demás. empresaId: mover el proyecto a otra empresa
// (la ruta valida que exista y que quien lo mueve tenga acceso a las dos).
const DETAIL_LABELS = {
  code: 'Código', type: 'Tipo', status: 'Estado', empresaId: 'Empresa', requiresReview: 'Revisión de tareas',
  purpose: 'Propósito', hypothesis: 'Hipótesis', successCriteria: 'Criterios de éxito',
};

export function formatSuccessCriterion(c) {
  if (!c) return '';
  if (typeof c === 'string') return c;
  const op = { lt: '<', lte: '≤', gt: '>', gte: '≥', eq: '=' }[c.operator] ?? c.operator ?? '';
  return [c.label ?? c.name, op, c.value, c.unit].filter((x) => x !== undefined && x !== null && x !== '').join(' ');
}

function showDetail(field, value) {
  if (field === 'requiresReview') return value ? 'Sí' : 'No';
  if (field === 'successCriteria') return (value ?? []).map(formatSuccessCriterion).join(' · ') || '(ninguno)';
  return value === null || value === undefined || value === '' ? '(vacío)' : String(value);
}

export async function updateProjectDetails(tenant, id, { code, type, status, empresaId, requiresReview, purpose, hypothesis, successCriteria }, changedBy = null, labels = {}) {
  const meta = await kv.get(projectMetaKey(tenant, id));
  if (!meta) throw new Error('Proyecto no encontrado.');
  const next = { ...meta, updatedAt: new Date().toISOString() };
  if (code !== undefined) next.code = code ?? '';
  if (type !== undefined) next.type = type ?? '';
  if (status !== undefined && PROJECT_STATUSES.includes(status)) next.status = status;
  if (empresaId !== undefined) next.empresaId = empresaId || null;
  if (requiresReview !== undefined && meta.projectKind === 'seguimiento') next.requiresReview = !!requiresReview;
  if (meta.projectKind === 'experimental') {
    if (purpose !== undefined) next.purpose = purpose ?? '';
    if (hypothesis !== undefined) next.hypothesis = hypothesis ?? '';
    if (successCriteria !== undefined) next.successCriteria = Array.isArray(successCriteria) ? successCriteria : [];
  }
  await kv.set(projectMetaKey(tenant, id), next);

  // labels: nombres legibles que la ruta ya resolvió (ej. empresaId → nombre de la empresa).
  const changes = Object.keys(DETAIL_LABELS)
    .filter((f) => showDetail(f, meta[f]) !== showDetail(f, next[f]))
    .map((f) => ({
      field: f,
      from: labels[f]?.from ?? showDetail(f, meta[f]),
      to: labels[f]?.to ?? showDetail(f, next[f]),
    }));
  if (changes.length && changedBy) {
    await addEvent(tenant, id, {
      type: 'detalle',
      actor: changedBy,
      title: `${changedBy} cambió ${changes.map((c) => DETAIL_LABELS[c.field].toLowerCase()).join(', ')}`,
      body: changes.map((c) => `${DETAIL_LABELS[c.field]}: ${c.from} → ${c.to}`).join(' · '),
      changes,
    });
  }
  return next;
}

export async function setProjectSupervisors(tenant, id, supervisorIds) {
  const meta = await kv.get(projectMetaKey(tenant, id));
  if (!meta) throw new Error('Proyecto no encontrado.');
  const next = { ...meta, supervisorIds: Array.isArray(supervisorIds) ? supervisorIds : [], updatedAt: new Date().toISOString() };
  await kv.set(projectMetaKey(tenant, id), next);
  return next;
}

// Marca un proyecto de Desarrollo como migrado desde Notion (ver lib/kaiNext/devMigration.js).
export async function markDevMigrated(tenant, id, info = {}) {
  const meta = await kv.get(projectMetaKey(tenant, id));
  if (!meta) throw new Error('Proyecto no encontrado.');
  const next = { ...meta, devMigratedAt: new Date().toISOString(), ...info, updatedAt: new Date().toISOString() };
  await kv.set(projectMetaKey(tenant, id), next);
  return next;
}

// Repositorios de GitHub del proyecto (solo lectura para Kai). Cada uno: { fullName, branch, url }.
export async function setProjectRepos(tenant, id, repos) {
  const meta = await kv.get(projectMetaKey(tenant, id));
  if (!meta) throw new Error('Proyecto no encontrado.');
  const next = { ...meta, repos: Array.isArray(repos) ? repos : [], updatedAt: new Date().toISOString() };
  await kv.set(projectMetaKey(tenant, id), next);
  return next;
}

async function touchProject(tenant, id) {
  const now = Date.now();
  const meta = await kv.get(projectMetaKey(tenant, id));
  if (meta) await kv.set(projectMetaKey(tenant, id), { ...meta, updatedAt: new Date(now).toISOString() });
  await kv.zadd(projectsIndexKey(tenant), { score: now, member: id });
}

// Historia — se agrega desde acá, nunca se escribe a mano. Cada evento lleva el id de lo que
// tocó (taskId, testId, executionId, feedbackId, reportId…) para poder avisar por correo a quien
// corresponde y abrir el ítem desde la Historia. seenBy: quiénes ya lo vieron (novedades sin ver,
// mismo criterio que Labs).
export async function addEvent(tenant, id, event, { notify = true } = {}) {
  const events = (await kv.get(eventsKey(tenant, id))) ?? [];
  const entry = { id: generateId(), date: new Date().toISOString(), seenBy: [], ...event };
  await kv.set(eventsKey(tenant, id), [entry, ...events]);
  // Correo del hito (lib/kaiNext/notifications.js) — mismo choque único que la Historia, así
  // ningún tipo de hito se queda sin aviso. Se espera (en serverless una promesa suelta puede
  // quedar cortada al responder); notifyProjectEvent nunca tira.
  if (notify) {
    try {
      const { notifyProjectEvent } = await import('@/lib/kaiNext/notifications');
      await notifyProjectEvent(tenant, id, entry);
    } catch (err) {
      console.error(`[kai-next] no se pudo notificar el evento (${tenant}/${id}):`, err.message);
    }
  }
  return entry;
}

// Marca eventos como vistos por una persona (todos los pasados en eventIds, o todos si es null).
export async function markEventsSeen(tenant, id, personKey, eventIds = null) {
  if (!personKey) return 0;
  const events = (await kv.get(eventsKey(tenant, id))) ?? [];
  const wanted = eventIds ? new Set(eventIds) : null;
  let changed = 0;
  const next = events.map((e) => {
    if ((wanted && !wanted.has(e.id)) || e.seenBy?.includes(personKey)) return e;
    changed += 1;
    return { ...e, seenBy: [...(e.seenBy ?? []), personKey] };
  });
  if (changed) await kv.set(eventsKey(tenant, id), next);
  return changed;
}

export async function getEvents(tenant, id) {
  return (await kv.get(eventsKey(tenant, id))) ?? [];
}

// ── Tareas (Cronograma) — civil/seguimiento ─────────────────────────────────

export async function getTasksList(tenant, id) {
  return (await kv.get(tasksKey(tenant, id))) ?? [];
}

// Seguimiento vive solo en Kai: ya no se copia a Notion. Se conservan estos dos puntos de
// paso (los llaman addTask/updateTask/setTaskStatus/deleteTask) para no tocar esos flujos.
async function syncTaskToNotion(tenant, id, meta, task) {
  return task;
}

async function archiveTaskMirror() {}

export async function addTask(tenant, id, {
  fase, nombre, descripcion, prioridad, responsables, fechaInicio, fechaFin, duracionDias,
  estimatedHours, actualHours, status, tipologiaId, order, createdBy, enCopia,
}) {
  if (!nombre?.trim()) throw new Error('El nombre de la tarea es requerido.');
  const tasks = await getTasksList(tenant, id);
  const now = new Date().toISOString();
  const effectiveStatus = TASK_STATUSES.includes(status) ? status : 'todo';
  let task = {
    id: generateId(),
    fase: fase || '',
    nombre: nombre.trim(),
    descripcion: descripcion || '',
    prioridad: prioridad || null,
    // Seguimiento: responsables[0] es el Responsable y el resto, Colaboradores. enCopia ven el
    // avance, comentan y reciben avisos, sin ser dueños de la tarea (ver taskPeopleDiff).
    responsables: Array.isArray(responsables) ? responsables : [],
    enCopia: cleanCopia(enCopia, responsables),
    fechaInicio: fechaInicio || null,
    fechaFin: fechaFin || null,
    duracionDias: duracionDias != null && duracionDias !== '' ? Number(duracionDias) : null,
    estimatedHours: estimatedHours != null && estimatedHours !== '' ? Number(estimatedHours) : null,
    actualHours: actualHours != null && actualHours !== '' ? Number(actualHours) : null,
    progreso: effectiveStatus === 'done' ? 100 : 0,
    status: effectiveStatus,
    tipologiaId: tipologiaId || null,
    // Orden manual dentro de su columna (drag & drop vertical) — null = "al final".
    order: typeof order === 'number' ? order : null,
    // personId de quien la creó. Decide si un Team member puede borrarla (ver canDeleteOwnTask).
    createdBy: createdBy || null,
    notionTaskId: null,
    createdAt: now,
    updatedAt: now,
  };
  const meta = await getProjectMeta(tenant, id);
  task = await syncTaskToNotion(tenant, id, meta, task);
  await kv.set(tasksKey(tenant, id), [...tasks, task]);
  await touchProject(tenant, id);
  return task;
}

// Trae tareas antiguas (ya armadas con el formato de Seguimiento) a un proyecto, dentro de un
// mini proyecto. Idempotente: no duplica las que ya trajo (las reconoce por notionId).
export async function importSeguimientoTasks(tenant, id, incoming, grupoName) {
  const [tasks, grupos] = await Promise.all([getTasksList(tenant, id), getGruposList(tenant, id)]);
  if (grupoName && !grupos.some((g) => g.name.toLowerCase() === grupoName.toLowerCase())) {
    await addGrupo(tenant, id, { name: grupoName });
  }
  const known = new Set(tasks.map((t) => t.notionId).filter(Boolean));
  const now = new Date().toISOString();
  const fresh = incoming.filter((t) => !known.has(t.notionId)).map((t) => ({
    id: generateId(), fase: grupoName || '', duracionDias: null, tipologiaId: null, order: null,
    createdBy: null, notionTaskId: null, createdAt: now, updatedAt: now,
    ...t,
    progreso: t.status === 'done' ? 100 : 0,
  }));
  if (fresh.length) {
    await kv.set(tasksKey(tenant, id), [...tasks, ...fresh]);
    await touchProject(tenant, id);
  }
  return { added: fresh.length, skipped: incoming.length - fresh.length };
}

export async function updateTask(tenant, id, taskId, patch) {
  const tasks = await getTasksList(tenant, id);
  const idx = tasks.findIndex((t) => t.id === taskId);
  if (idx === -1) throw new Error('Tarea no encontrada.');
  const next = { ...tasks[idx] };
  for (const field of ['fase', 'nombre', 'responsables', 'fechaInicio', 'fechaFin', 'descripcion', 'prioridad', 'tipologiaId', 'miniProyectoSuggestionDismissed']) {
    if (patch[field] !== undefined) next[field] = patch[field];
  }
  if (patch.enCopia !== undefined || patch.responsables !== undefined) next.enCopia = cleanCopia(patch.enCopia ?? next.enCopia, next.responsables);
  if (patch.duracionDias !== undefined) next.duracionDias = patch.duracionDias != null && patch.duracionDias !== '' ? Number(patch.duracionDias) : null;
  if (patch.estimatedHours !== undefined) next.estimatedHours = patch.estimatedHours != null && patch.estimatedHours !== '' ? Number(patch.estimatedHours) : null;
  if (patch.actualHours !== undefined) next.actualHours = patch.actualHours != null && patch.actualHours !== '' ? Number(patch.actualHours) : null;
  if (typeof patch.order === 'number') next.order = patch.order;
  next.updatedAt = new Date().toISOString();
  const meta = await getProjectMeta(tenant, id);
  tasks[idx] = await syncTaskToNotion(tenant, id, meta, next);
  await kv.set(tasksKey(tenant, id), tasks);
  await touchProject(tenant, id);
  return tasks[idx];
}

export async function deleteTask(tenant, id, taskId) {
  const tasks = await getTasksList(tenant, id);
  const task = tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Tarea no encontrada.');
  const meta = await getProjectMeta(tenant, id);
  await archiveTaskMirror(tenant, meta, task);
  const next = tasks.filter((t) => t.id !== taskId);
  // Los comentarios de la tarea se van con ella: si no, quedarían huérfanos sin dónde mostrarse.
  const feedback = (await kv.get(feedbackKey(tenant, id))) ?? [];
  await Promise.all([
    kv.set(tasksKey(tenant, id), next),
    kv.set(feedbackKey(tenant, id), feedback.filter((f) => !(f.targetType === 'tarea' && f.targetId === taskId))),
  ]);
  await touchProject(tenant, id);
  return task;
}

// 'backlog' solo lo ofrece la UI de proyectos projectKind='seguimiento' (ver TASK_STATUSES en
// KaiNextProjects.jsx) — se permite acá a nivel de validación para no tener que pasar
// projectKind hasta este nivel; civil nunca lo manda porque su tablero no lo muestra.
// 'review' (En revisión) solo existe en proyectos con meta.requiresReview: la tarea terminada
// espera que un Director o Supervisor del proyecto la valide (ver resolveTaskStatusChange).
export const TASK_STATUSES = ['backlog', 'todo', 'doing', 'review', 'done'];
const TASK_STATUS_LABEL = { backlog: 'Backlog', todo: 'Por hacer', doing: 'Haciendo', review: 'En revisión', done: 'Terminado' };

// Qué estado queda de verdad cuando alguien pide un cambio, en un proyecto con revisión:
// - Pasar a Hecho lo hace solo quien valida (Director o Supervisor del proyecto) y que no sea
//   responsable de la tarea; si lo pide otro, queda En revisión.
// - Una tarea En revisión solo la saca a Hecho quien valida; el responsable sí puede volverla
//   a Haciendo (por ejemplo, si le falta algo).
// Devuelve { status } o { error }.
export function resolveTaskStatusChange(meta, task, requested, { canValidate, personId }) {
  if (!TASK_STATUSES.includes(requested)) return { error: 'Estado inválido.' };
  if (!meta?.requiresReview) {
    return requested === 'review' ? { status: 'done' } : { status: requested };
  }
  const isResponsible = !!personId && taskResponsables(task).includes(personId);
  const validator = canValidate && !isResponsible;
  if (requested === 'done' || requested === 'review') return { status: validator && requested === 'done' ? 'done' : 'review' };
  if (task.status === 'done' && !validator) return { error: 'Solo quien valida puede reabrir una tarea terminada.' };
  return { status: requested };
}

export async function setTaskStatus(tenant, id, taskId, status, by, order) {
  if (!TASK_STATUSES.includes(status)) throw new Error('Estado inválido.');
  const tasks = await getTasksList(tenant, id);
  const idx = tasks.findIndex((t) => t.id === taskId);
  if (idx === -1) throw new Error('Tarea no encontrada.');
  const done = status === 'done';
  const previousStatus = tasks[idx].status;
  const updated = {
    ...tasks[idx], status, progreso: done ? 100 : 0, updatedAt: new Date().toISOString(),
    ...(typeof order === 'number' ? { order } : {}),
  };
  const meta = await getProjectMeta(tenant, id);
  tasks[idx] = await syncTaskToNotion(tenant, id, meta, updated);
  await kv.set(tasksKey(tenant, id), tasks);
  const previous = previousStatus;
  await addEvent(tenant, id, {
    type: 'tarea',
    actor: by,
    title: status === 'review'
      ? `${by} envió "${tasks[idx].nombre}" a revisión`
      : previous === 'review' && status === 'done'
        ? `${by} validó "${tasks[idx].nombre}"`
        : `${by} movió "${tasks[idx].nombre}" a ${TASK_STATUS_LABEL[status]}`,
    body: '',
    taskId: tasks[idx].id,
    status,
  });
  await touchProject(tenant, id);
  return tasks[idx];
}

// ── Presupuesto (Partidas) — solo projectKind='civil' ───────────────────────

export async function getPartidasList(tenant, id) {
  return (await kv.get(partidasKey(tenant, id))) ?? [];
}

export async function addPartida(tenant, id, { etapa, descripcion, cantidad, unidad, precioUnitario, proveedor, comentarios }) {
  if (!descripcion?.trim()) throw new Error('La descripción de la partida es requerida.');
  const partidas = await getPartidasList(tenant, id);
  const now = new Date().toISOString();
  const cant = cantidad != null && cantidad !== '' ? Number(cantidad) : null;
  const precio = precioUnitario != null && precioUnitario !== '' ? Number(precioUnitario) : null;
  const partida = {
    id: generateId(),
    etapa: etapa || '',
    descripcion: descripcion.trim(),
    cantidad: cant,
    unidad: unidad || '',
    precioUnitario: precio,
    importe: cant != null && precio != null ? cant * precio : 0,
    ejecutado: 0,
    proveedor: proveedor || '',
    comentarios: comentarios || '',
    origen: 'agregada',
    createdAt: now,
    updatedAt: now,
  };
  await kv.set(partidasKey(tenant, id), [...partidas, partida]);
  await touchProject(tenant, id);
  return partida;
}

// `ejecutado` no es editable acá a propósito — se deriva siempre de los gastos.
export async function updatePartida(tenant, id, partidaId, patch) {
  const partidas = await getPartidasList(tenant, id);
  const idx = partidas.findIndex((p) => p.id === partidaId);
  if (idx === -1) throw new Error('Partida no encontrada.');
  const next = { ...partidas[idx] };
  for (const field of ['etapa', 'descripcion', 'unidad', 'proveedor', 'comentarios']) {
    if (patch[field] !== undefined) next[field] = patch[field];
  }
  for (const field of ['cantidad', 'precioUnitario']) {
    if (patch[field] !== undefined) next[field] = patch[field] != null && patch[field] !== '' ? Number(patch[field]) : null;
  }
  if (patch.cantidad !== undefined || patch.precioUnitario !== undefined) {
    next.importe = next.cantidad != null && next.precioUnitario != null ? next.cantidad * next.precioUnitario : next.importe;
  }
  next.updatedAt = new Date().toISOString();
  partidas[idx] = next;
  await kv.set(partidasKey(tenant, id), partidas);
  await touchProject(tenant, id);
  return next;
}

export async function deletePartida(tenant, id, partidaId) {
  const partidas = await getPartidasList(tenant, id);
  const next = partidas.filter((p) => p.id !== partidaId);
  if (next.length === partidas.length) throw new Error('Partida no encontrada.');
  const gastos = await getGastosList(tenant, id);
  await Promise.all([
    kv.set(partidasKey(tenant, id), next),
    kv.set(gastosKey(tenant, id), gastos.filter((g) => g.partidaId !== partidaId)),
  ]);
  await touchProject(tenant, id);
}

// ── Gastos (cada uno "respalda" lo ejecutado de su partida) ─────────────────
// Sin adjuntos/Drive todavía — eso llega en la fase de Documentos (Fase 3). Sin edición a
// propósito: si el monto está mal, se borra y se agrega de nuevo.

export async function getGastosList(tenant, id) {
  return (await kv.get(gastosKey(tenant, id))) ?? [];
}

export async function addGasto(tenant, id, { partidaId, monto, fecha, proveedor, nota, createdBy }) {
  const montoNum = monto != null && monto !== '' ? Number(monto) : NaN;
  if (!Number.isFinite(montoNum) || montoNum <= 0) throw new Error('El monto del gasto debe ser mayor a cero.');

  const [partidas, gastos] = await Promise.all([getPartidasList(tenant, id), getGastosList(tenant, id)]);
  const partida = partidas.find((p) => p.id === partidaId);
  if (!partida) throw new Error('Partida no encontrada.');

  const entry = {
    id: generateId(),
    partidaId,
    monto: montoNum,
    fecha: fecha || new Date().toISOString(),
    proveedor: proveedor || '',
    nota: nota || '',
    attachments: [],
    imported: false,
    createdBy,
    createdAt: new Date().toISOString(),
  };
  await kv.set(gastosKey(tenant, id), [entry, ...gastos]);
  await addEvent(tenant, id, {
    type: 'gasto',
    actor: createdBy,
    title: `${createdBy} agregó un gasto de ${montoNum.toLocaleString('es-PE')} en "${partida.descripcion}"`,
    partidaId,
    gastoId: entry.id,
  });
  await touchProject(tenant, id);
  return entry;
}

export async function deleteGasto(tenant, id, gastoId) {
  const gastos = await getGastosList(tenant, id);
  await kv.set(gastosKey(tenant, id), gastos.filter((g) => g.id !== gastoId));
  await touchProject(tenant, id);
}

// ── Métricas y alertas civiles — siempre calculadas, nunca escritas a mano ──

export function computeCivilMetrics(tasks, partidas, meta) {
  const totalTareas = tasks.length;
  const tareasTerminadas = tasks.filter((t) => t.progreso >= 100).length;
  const pctTareas = totalTareas ? Math.round((tareasTerminadas / totalTareas) * 100) : 0;

  const totalImporte = partidas.reduce((s, p) => s + (p.importe || 0), 0);
  const totalEjecutado = partidas.reduce((s, p) => s + (p.ejecutado || 0), 0);
  const pctFinanciero = totalImporte ? Math.round((totalEjecutado / totalImporte) * 100) : 0;

  const partidasIniciales = partidas.filter((p) => p.origen !== 'agregada');
  const partidasAgregadas = partidas.filter((p) => p.origen === 'agregada');
  const totalImportePlanificado = partidasIniciales.reduce((s, p) => s + (p.importe || 0), 0);
  const totalImporteAgregado = partidasAgregadas.reduce((s, p) => s + (p.importe || 0), 0);
  const totalEjecutadoPlanificado = partidasIniciales.reduce((s, p) => s + (p.ejecutado || 0), 0);
  const totalEjecutadoAgregado = partidasAgregadas.reduce((s, p) => s + (p.ejecutado || 0), 0);

  let pctTiempo = 0;
  if (meta.fechaInicioProyecto && meta.fechaFinProyecto) {
    const start = new Date(meta.fechaInicioProyecto).getTime();
    const end = new Date(meta.fechaFinProyecto).getTime();
    if (end > start) {
      const now = Date.now();
      const elapsed = Math.min(end, Math.max(start, now)) - start;
      pctTiempo = Math.round((elapsed / (end - start)) * 100);
    }
  }

  return {
    totalTareas, tareasTerminadas, pctTareas, totalImporte, totalEjecutado, pctFinanciero, pctTiempo,
    totalImportePlanificado, totalImporteAgregado, totalEjecutadoPlanificado, totalEjecutadoAgregado,
  };
}

export function computeCivilReportBreakdown(tasks, partidas) {
  const byEtapa = [];
  for (const p of partidas) {
    const key = p.etapa || 'Sin etapa';
    let g = byEtapa.find((x) => x.etapa === key);
    if (!g) { g = { etapa: key, importe: 0, ejecutado: 0 }; byEtapa.push(g); }
    g.importe += p.importe || 0;
    g.ejecutado += p.ejecutado || 0;
  }
  const financialByEtapa = byEtapa.map((g) => ({ ...g, pct: g.importe ? Math.round((g.ejecutado / g.importe) * 100) : 0 }));

  const byFase = [];
  for (const t of tasks) {
    const key = t.fase || 'Sin fase';
    let g = byFase.find((x) => x.fase === key);
    if (!g) { g = { fase: key, total: 0, done: 0 }; byFase.push(g); }
    g.total += 1;
    if (t.progreso >= 100) g.done += 1;
  }
  const tasksByFase = byFase.map((g) => ({ ...g, pct: g.total ? Math.round((g.done / g.total) * 100) : 0 }));

  return { financialByEtapa, tasksByFase };
}

export function computeCivilAlerts(tasks, partidas, metrics) {
  const alerts = [];
  const now = Date.now();
  for (const t of tasks) {
    if (t.progreso < 100 && t.fechaFin && new Date(t.fechaFin).getTime() < now) {
      alerts.push({ type: 'tarea_vencida', taskId: t.id, message: `"${t.nombre}" venció el ${String(t.fechaFin).slice(0, 10)} sin terminar.` });
    }
  }
  for (const p of partidas) {
    if (p.importe > 0 && p.ejecutado > p.importe) {
      alerts.push({ type: 'sobrecosto', partidaId: p.id, message: `"${p.descripcion}" — ejecutado supera lo presupuestado.` });
    }
  }
  if (metrics.totalTareas > 0 && metrics.pctTiempo - metrics.pctTareas > 25) {
    alerts.push({ type: 'desvio_cronograma', message: `${metrics.pctTiempo}% del tiempo transcurrido vs. solo ${metrics.pctTareas}% de tareas terminadas.` });
  }
  return alerts;
}

// ── Resumen enriquecido para el listado de Proyectos ────────────────────────
// Una fila por tipo de proyecto necesita datos distintos (avance físico/plan en civil, ensayos
// en experimental, actividades de la semana en seguimiento, fase/épicas en desarrollo) — todo
// sale de datos que ya existen, sin llamar a ningún modelo.
function isTaskVencida(t) {
  return t.progreso < 100 && t.fechaFin && new Date(t.fechaFin).getTime() < Date.now();
}

// "Fase actual" = la más avanzada de las 7 (ver FASE_OPTIONS) que ya tiene al menos una épica —
// mismo criterio que ya usa FaseStepper en el Roadmap (app/kai-next/[tenant]/
// KaiNextProjectDesarrollo.jsx), solo que acá se resume a un solo valor para la fila de la lista.
// "Épicas hechas" usa de proxy que su fase sea la última (Monitoreo y Cierre) — no hay un campo
// de estado explícito en la base de Épicas de Notion.
export async function summarizeDevProject(tenant, meta) {
  try {
    const [roadmap, tareas] = await Promise.all([getDevRoadmap(tenant, meta.id), listDevStoreTasks(tenant, meta.id)]);
    const epicas = roadmap.iniciativas.flatMap((i) => i.epicas);
    let faseActual = null;
    for (const fase of FASE_OPTIONS) {
      if (epicas.some((e) => e.fase === fase)) faseActual = fase;
    }
    const epicasDone = epicas.filter((e) => e.fase === FASE_OPTIONS[FASE_OPTIONS.length - 1]).length;
    return {
      kind: 'desarrollo',
      faseActual,
      faseIndex: faseActual ? FASE_OPTIONS.indexOf(faseActual) : -1,
      epicasTotal: epicas.length,
      epicasDone,
      historias: tareas.length,
      statusTag: 'en_plan',
      teamIds: [],
    };
  } catch (err) {
    console.error(`[kaiNext/projects] no se pudo resumir el proyecto de desarrollo ${meta.id}:`, err.message);
    return null;
  }
}

export async function summarizeProjectForList(tenant, meta) {
  if (meta.projectKind === 'desarrollo') return summarizeDevProject(tenant, meta);

  if (meta.projectKind === 'experimental') {
    const [tests, executions] = await Promise.all([
      kv.get(testsKey(tenant, meta.id)),
      kv.get(executionsKey(tenant, meta.id)),
    ]);
    const testsList = tests ?? [];
    const execList = executions ?? [];
    const porPrueba = testsList.map((t) => {
      const execs = execList.filter((e) => e.testId === t.id).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      return execs[execs.length - 1]?.tag ?? null;
    });
    const fallidas = porPrueba.filter((tag) => tag === 'fallo').length;
    return {
      kind: 'experimental',
      total: testsList.length,
      conEjecucion: porPrueba.filter(Boolean).length,
      porPrueba,
      statusTag: fallidas > 0 ? 'en_riesgo' : 'en_plan',
      teamIds: [...new Set(testsList.flatMap((t) => t.registradorIds ?? []))],
    };
  }

  const [tasks, partidasRaw, gastos] = await Promise.all([
    kv.get(tasksKey(tenant, meta.id)),
    kv.get(partidasKey(tenant, meta.id)),
    kv.get(gastosKey(tenant, meta.id)),
  ]);
  const tasksList = tasks ?? [];
  const teamIds = [...new Set(tasksList.flatMap((t) => t.responsables ?? []))];

  if (meta.projectKind === 'civil') {
    const partidasList = applyGastosToPartidas(partidasRaw ?? [], gastos ?? []);
    const m = computeCivilMetrics(tasksList, partidasList, meta);
    const desvio = m.pctTiempo - m.pctTareas;
    return {
      kind: 'civil',
      pctFisico: m.pctTareas,
      pctPlan: m.pctTiempo,
      hasPlan: !!(meta.fechaInicioProyecto && meta.fechaFinProyecto),
      statusTag: desvio > 25 ? 'atrasado' : desvio > 10 ? 'en_riesgo' : 'en_plan',
      teamIds,
    };
  }

  // seguimiento
  const vencidas = tasksList.filter(isTaskVencida);
  const activas = tasksList.filter((t) => t.status !== 'done');
  return {
    kind: 'seguimiento',
    total: tasksList.length,
    activas: activas.length,
    vencidas: vencidas.length,
    statusTag: vencidas.length > 0 ? 'atrasado' : 'en_plan',
    teamIds,
  };
}

// ── Documentación del proyecto — solo Director/Supervisor, no se analiza con IA, es solo
// almacenamiento + índice. Best-effort a Drive: si el tenant no conectó un repositorio o la
// subida falla, el archivo queda igual en Redis con su `data` en base64, nunca bloquea el
// guardado (mismo criterio que addProjectDocument de Labs).

// Carpeta raíz del proyecto en Drive. Se crea una sola vez y, al crearla, se comparte con los
// dominios del cliente (connection.clientDomains) — igual que Labs: sin esto, la gente del
// cliente no podría abrir las carpetas nuevas que crea Kai. Devuelve null si no hay Drive.
async function ensureProjectFolder(tenant, meta) {
  if (meta.driveFolderId) return meta.driveFolderId;
  const driveConfig = await getDriveConfig(tenant);
  if (!driveConfig?.folderId) return null;
  const projectFolderId = await ensureSubfolder(driveConfig.folderId, meta.name);
  const domains = Array.isArray(driveConfig.clientDomains) ? driveConfig.clientDomains : [];
  await Promise.all(domains.map((domain) => shareWithDomain(projectFolderId, domain).catch((err) => {
    console.error(`[kai-next] no se pudo compartir la carpeta del proyecto con ${domain}:`, err.message);
  })));
  const current = (await kv.get(projectMetaKey(tenant, meta.id))) ?? meta;
  await kv.set(projectMetaKey(tenant, meta.id), { ...current, driveFolderId: projectFolderId });
  return projectFolderId;
}

// Una subcarpeta puntual del proyecto (Documentación, Comentarios…), creada recién cuando algo
// de esa categoría se sube. Mismos nombres que Labs, así los proyectos migrados siguen usando
// sus carpetas de siempre.
export async function ensureProjectSubfolder(tenant, meta, field, label) {
  if (meta[field]) return meta[field];
  const projectFolderId = await ensureProjectFolder(tenant, meta);
  if (!projectFolderId) return null;
  const folderId = await ensureSubfolder(projectFolderId, label);
  const current = (await kv.get(projectMetaKey(tenant, meta.id))) ?? meta;
  await kv.set(projectMetaKey(tenant, meta.id), { ...current, driveFolderId: projectFolderId, [field]: folderId });
  return folderId;
}

// Perezoso — crea la carpeta "Documentación" del proyecto la primera vez que hace falta, no de
// antemano. Devuelve null si el tenant no conectó Drive, y quien llama simplemente no sube nada.
async function ensureProjectDocumentosFolder(tenant, meta) {
  return ensureProjectSubfolder(tenant, meta, 'documentosFolderId', 'Documentación');
}

// Carpeta compartida "Entregables" del proyecto (Proyecto de Desarrollo) — una sola, no por
// tarea/épica, mismo criterio que ensureProjectDocumentosFolder: cada archivo subido se nombra
// con el label que le puso quien lo sube, así no hace falta anidar una carpeta por tarea.
async function ensureProjectEntregablesFolder(tenant, meta) {
  return ensureProjectSubfolder(tenant, meta, 'entregablesFolderId', 'Entregables');
}

export async function uploadEntregableToDrive(tenant, id, { name, mimeType, data }) {
  const meta = await getProjectMeta(tenant, id);
  if (!meta) throw new Error('Proyecto no encontrado.');
  const folderId = await ensureProjectEntregablesFolder(tenant, meta);
  if (!folderId) throw new Error('Este tenant no tiene Drive conectado para Proyectos.');
  const uploaded = await uploadFile(folderId, { name, mimeType: mimeType || 'application/octet-stream', data });
  return { label: name, url: uploaded.webViewLink };
}

// ── Grupos ("mini proyectos" dentro de un Proyecto de Seguimiento) ─────────
// Le dan identidad real (nombre gestionable + fechas propias) a lo que hasta ahora era solo el
// texto libre `fase` de cada tarea — ese campo sigue siendo el join (no se migra, cero riesgo
// para las tareas existentes): una tarea "pertenece" a un grupo si su `fase` coincide con
// `grupo.name`. Renombrar un grupo cascadea ese nombre a sus tareas para que no se desenganchen.
export async function getGruposList(tenant, id) {
  return (await kv.get(gruposKey(tenant, id))) ?? [];
}

export async function addGrupo(tenant, id, { name, fechaInicio, fechaFin }) {
  if (!name?.trim()) throw new Error('El nombre es requerido.');
  const grupos = await getGruposList(tenant, id);
  if (grupos.some((g) => g.name.toLowerCase() === name.trim().toLowerCase())) {
    throw new Error('Ya existe un mini proyecto con ese nombre.');
  }
  const grupo = {
    id: generateId(),
    name: name.trim(),
    fechaInicio: fechaInicio || null,
    fechaFin: fechaFin || null,
    createdAt: new Date().toISOString(),
  };
  await kv.set(gruposKey(tenant, id), [...grupos, grupo]);
  await touchProject(tenant, id);
  return grupo;
}

export async function updateGrupo(tenant, id, grupoId, { name, fechaInicio, fechaFin }) {
  const grupos = await getGruposList(tenant, id);
  const idx = grupos.findIndex((g) => g.id === grupoId);
  if (idx === -1) throw new Error('Mini proyecto no encontrado.');
  const oldName = grupos[idx].name;
  const next = { ...grupos[idx] };
  if (name !== undefined) {
    if (!name.trim()) throw new Error('El nombre es requerido.');
    next.name = name.trim();
  }
  if (fechaInicio !== undefined) next.fechaInicio = fechaInicio || null;
  if (fechaFin !== undefined) next.fechaFin = fechaFin || null;
  grupos[idx] = next;
  await kv.set(gruposKey(tenant, id), grupos);

  if (name !== undefined && next.name !== oldName) {
    const tasks = (await kv.get(tasksKey(tenant, id))) ?? [];
    const updated = tasks.map((t) => (t.fase === oldName ? { ...t, fase: next.name } : t));
    await kv.set(tasksKey(tenant, id), updated);
  }
  await touchProject(tenant, id);
  return next;
}

// No toca las tareas que tenían este grupo como `fase` — siguen agrupadas visualmente igual
// que antes (el Gantt agrupa por el string, no por la existencia del grupo), solo dejan de
// tener una entidad gestionable detrás hasta que alguien cree un grupo con ese mismo nombre.
export async function deleteGrupo(tenant, id, grupoId) {
  const grupos = await getGruposList(tenant, id);
  await kv.set(gruposKey(tenant, id), grupos.filter((g) => g.id !== grupoId));
  await touchProject(tenant, id);
}

// ── Tipologías (clasificación de tarea, configurable por proyecto) ─────────
// A diferencia de Grupos (que se enganchan a las tareas por nombre, vía `fase`, porque ese
// campo ya existía antes de que Grupos fuera una entidad), Tipologías es un campo nuevo — la
// tarea guarda directamente el `tipologiaId`, así que renombrar una tipología no necesita
// cascadear nada a las tareas.
export async function getTipologiasList(tenant, id) {
  return (await kv.get(tipologiasKey(tenant, id))) ?? [];
}

export async function addTipologia(tenant, id, { name }) {
  if (!name?.trim()) throw new Error('El nombre es requerido.');
  const tipologias = await getTipologiasList(tenant, id);
  if (tipologias.some((t) => t.name.toLowerCase() === name.trim().toLowerCase())) {
    throw new Error('Ya existe una tipología con ese nombre.');
  }
  const tipologia = { id: generateId(), name: name.trim(), createdAt: new Date().toISOString() };
  await kv.set(tipologiasKey(tenant, id), [...tipologias, tipologia]);
  await touchProject(tenant, id);
  return tipologia;
}

export async function updateTipologia(tenant, id, tipologiaId, { name }) {
  const tipologias = await getTipologiasList(tenant, id);
  const idx = tipologias.findIndex((t) => t.id === tipologiaId);
  if (idx === -1) throw new Error('Tipología no encontrada.');
  if (!name?.trim()) throw new Error('El nombre es requerido.');
  tipologias[idx] = { ...tipologias[idx], name: name.trim() };
  await kv.set(tipologiasKey(tenant, id), tipologias);
  await touchProject(tenant, id);
  return tipologias[idx];
}

// Limpia la referencia en las tareas que la tenían asignada — a diferencia de Grupos (donde un
// nombre huérfano en `fase` sigue siendo visualmente válido), un `tipologiaId` colgante no
// resolvería a nada en el selector, así que se desasigna en vez de dejarlo roto.
export async function deleteTipologia(tenant, id, tipologiaId) {
  const tipologias = await getTipologiasList(tenant, id);
  await kv.set(tipologiasKey(tenant, id), tipologias.filter((t) => t.id !== tipologiaId));
  const tasks = await getTasksList(tenant, id);
  if (tasks.some((t) => t.tipologiaId === tipologiaId)) {
    await kv.set(tasksKey(tenant, id), tasks.map((t) => (t.tipologiaId === tipologiaId ? { ...t, tipologiaId: null } : t)));
  }
  await touchProject(tenant, id);
}

export async function getDocumentsList(tenant, id) {
  return (await kv.get(documentsKey(tenant, id))) ?? [];
}

// `taskId` es opcional: null/undefined = documento general del proyecto (lo que ya ve
// DocumentacionSection); con taskId, el documento queda asociado a esa tarea puntual y solo se
// muestra en su panel de detalle (ver TaskDetailPanel) — misma lista/carpeta de Drive para
// ambos, no hace falta duplicar nada.
export async function addProjectDocument(tenant, id, { name, mimeType, data, category, taskId, uploadedBy }) {
  if (!name?.trim()) throw new Error('El nombre del archivo es requerido.');
  if (!data) throw new Error('El archivo es requerido.');

  const [meta, documents] = await Promise.all([kv.get(projectMetaKey(tenant, id)), getDocumentsList(tenant, id)]);
  if (!meta) throw new Error('Proyecto no encontrado.');

  const doc = {
    id: generateId(),
    name: name.trim(),
    mimeType: mimeType || 'application/octet-stream',
    category: category || 'Otro',
    taskId: taskId || null,
    uploadedBy,
    data,
    driveFileId: null,
    driveUrl: null,
    createdAt: new Date().toISOString(),
  };

  try {
    const folderId = await ensureProjectDocumentosFolder(tenant, meta);
    if (folderId) {
      const uploaded = await uploadFile(folderId, { name: doc.name, mimeType: doc.mimeType, data });
      doc.driveFileId = uploaded.id;
      doc.driveUrl = uploaded.webViewLink;
      delete doc.data;
    }
  } catch (err) {
    console.error(`[kai-next] no se pudo subir documento a Drive (${tenant}/${id}):`, err.message);
  }

  await kv.set(documentsKey(tenant, id), [doc, ...documents]);
  await addEvent(tenant, id, {
    type: 'documento',
    actor: uploadedBy,
    title: `${uploadedBy} subió un documento — ${doc.name}`,
    body: doc.category,
    documentId: doc.id,
  });
  await touchProject(tenant, id);
  return doc;
}

export async function deleteProjectDocument(tenant, id, documentId) {
  const documents = await getDocumentsList(tenant, id);
  const target = documents.find((d) => d.id === documentId);
  if (target?.driveFileId) {
    // A la papelera, no bloquea el borrado del registro si Drive falla (ej. ya lo habían
    // borrado a mano) — el registro en la app es lo que de verdad importa acá.
    await trashFile(target.driveFileId).catch((err) => console.error(`[kai-next] no se pudo mover a la papelera el archivo de Drive (${tenant}/${id}/${documentId}):`, err.message));
  }
  await kv.set(documentsKey(tenant, id), documents.filter((d) => d.id !== documentId));
  await touchProject(tenant, id);
}

// ── Pruebas + Ejecuciones — solo projectKind='experimental' ─────────────────
// A diferencia de Ficha (5 preguntas fijas), cada Prueba define su propio esquema de campos —
// ver lib/kaiNext/projectContribution.js para cómo se interpreta un aporte contra esos campos.

export async function getTests(tenant, id) {
  return (await kv.get(testsKey(tenant, id))) ?? [];
}

export async function createTest(tenant, id, { name, icon, fields, registradorIds }, { createdBy = null, createdByName = null } = {}) {
  if (!name?.trim()) throw new Error('El nombre de la prueba es requerido.');
  if (!Array.isArray(fields) || !fields.length) throw new Error('La prueba necesita al menos un campo.');
  const tests = await getTests(tenant, id);
  const test = {
    id: generateId(),
    name: name.trim(),
    icon: icon || '🧪',
    fields: fields.map((f) => {
      const base = { key: f.key, label: f.label, type: f.type || 'text' };
      if (f.type === 'number' && f.operator && f.value != null && f.value !== '') {
        return { ...base, operator: f.operator, value: Number(f.value), unit: f.unit || '' };
      }
      return base;
    }),
    registradorIds: Array.isArray(registradorIds) ? registradorIds : [],
    driveFolderId: null,
    createdAt: new Date().toISOString(),
    // Quién la creó: solo esa persona (o un Director) la elimina o la mueve. Las pruebas de antes
    // de este campo no lo tienen y quedan solo para Directores.
    createdBy,
    createdByName,
  };
  await kv.set(testsKey(tenant, id), [...tests, test]);
  await touchProject(tenant, id);
  return test;
}

export function canManageTest(identity, meta, test) {
  if (!empresaAllows(identity?.empresaIds, meta)) return false;
  if (resolveProjectAccessLevel(identity).isDirectorLevel) return true;
  return !!test?.createdBy && test.createdBy === identity?.personId && supervisesProject(identity, meta);
}

// Eliminar una prueba: solo si no tiene aportes, para no perder evidencia.
export async function deleteTest(tenant, id, testId, { by }) {
  const [tests, executions] = await Promise.all([getTests(tenant, id), kv.get(executionsKey(tenant, id))]);
  const test = tests.find((t) => t.id === testId);
  if (!test) throw new Error('Prueba no encontrada.');
  const n = (executions ?? []).filter((e) => e.testId === testId).length;
  if (n) throw new Error(`No se puede eliminar: la prueba tiene ${n} aporte${n === 1 ? '' : 's'} registrado${n === 1 ? '' : 's'}. Puedes moverla a otro proyecto.`);
  await kv.set(testsKey(tenant, id), tests.filter((t) => t.id !== testId));
  await addEvent(tenant, id, { type: 'detalle', actor: by, title: `${by} eliminó la prueba «${test.name}»`, body: '' }, { notify: false });
  await touchProject(tenant, id);
  return test;
}

// Mover una prueba a otro proyecto experimental, con sus aportes y el feedback sobre ella o sus
// aportes. La carpeta de Drive no se mueve: la evidencia ya subida queda donde está, enlazada.
export async function moveTest(tenant, fromId, testId, toId, { by }) {
  if (fromId === toId) throw new Error('Elige otro proyecto.');
  const [fromTests, toTests, fromExec, toExec, fromFb, toFb] = await Promise.all([
    getTests(tenant, fromId), getTests(tenant, toId),
    kv.get(executionsKey(tenant, fromId)), kv.get(executionsKey(tenant, toId)),
    kv.get(feedbackKey(tenant, fromId)), kv.get(feedbackKey(tenant, toId)),
  ]);
  const test = fromTests.find((t) => t.id === testId);
  if (!test) throw new Error('Prueba no encontrada.');
  const movedExec = (fromExec ?? []).filter((e) => e.testId === testId);
  const ids = new Set([testId, ...movedExec.map((e) => e.id)]);
  const isMovedFb = (f) => ['prueba', 'aporte'].includes(f.targetType) && ids.has(f.targetId);
  // Las respuestas viajan con su feedback raíz.
  const rootIds = new Set((fromFb ?? []).filter(isMovedFb).map((f) => f.id));
  const movedFb = (fromFb ?? []).filter((f) => isMovedFb(f) || (f.replyTo && rootIds.has(f.replyTo)));
  const movedFbIds = new Set(movedFb.map((f) => f.id));

  await Promise.all([
    kv.set(testsKey(tenant, toId), [...toTests, test]),
    kv.set(executionsKey(tenant, toId), [...(toExec ?? []), ...movedExec]),
    kv.set(feedbackKey(tenant, toId), [...movedFb, ...(toFb ?? [])]),
  ]);
  await Promise.all([
    kv.set(testsKey(tenant, fromId), fromTests.filter((t) => t.id !== testId)),
    kv.set(executionsKey(tenant, fromId), (fromExec ?? []).filter((e) => e.testId !== testId)),
    kv.set(feedbackKey(tenant, fromId), (fromFb ?? []).filter((f) => !movedFbIds.has(f.id))),
  ]);
  const [fromMeta, toMeta] = await Promise.all([getProjectMeta(tenant, fromId), getProjectMeta(tenant, toId)]);
  const extra = movedExec.length ? ` con ${movedExec.length} aporte${movedExec.length === 1 ? '' : 's'}` : '';
  await addEvent(tenant, fromId, { type: 'detalle', actor: by, title: `${by} movió la prueba «${test.name}» a ${toMeta?.name ?? 'otro proyecto'}${extra}`, body: '' }, { notify: false });
  await addEvent(tenant, toId, { type: 'detalle', actor: by, title: `${by} trajo la prueba «${test.name}» desde ${fromMeta?.name ?? 'otro proyecto'}${extra}`, body: '' }, { notify: false });
  await Promise.all([touchProject(tenant, fromId), touchProject(tenant, toId)]);
  return { test, executions: movedExec.length };
}

// Editar nombre y criterios de aprobación. Los campos (key/label/tipo) no cambian: los aportes ya
// guardados tienen sus valores por key. El cumplimiento por campo se calcula contra el criterio
// vigente al mostrarlo; el "Resultado" de cada aporte (tag de la IA) queda como se registró.
const CRITERIA_OPS = ['>', '<', '=', '>=', '<='];
export async function updateTest(tenant, id, testId, { name, fields }, { by }) {
  const tests = await getTests(tenant, id);
  const idx = tests.findIndex((t) => t.id === testId);
  if (idx === -1) throw new Error('Prueba no encontrada.');
  const prev = tests[idx];
  const next = { ...prev };
  if (name !== undefined) {
    if (!String(name).trim()) throw new Error('El nombre de la prueba es requerido.');
    next.name = String(name).trim().slice(0, 200);
  }
  // fields = la lista completa como queda: los que no vienen se quitan (los valores ya
  // registrados en aportes se conservan, solo dejan de mostrarse), los que traen una key existente
  // se actualizan (nombre y criterio; el tipo no cambia) y los sin key son campos nuevos.
  if (Array.isArray(fields)) {
    const prevByKey = new Map(prev.fields.map((f) => [f.key, f]));
    const used = new Set();
    const slug = (label) => {
      const base = String(label).trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'campo';
      let k = base;
      for (let n = 2; used.has(k) || (prevByKey.has(k) && !fields.some((f) => f.key === k)); n++) k = `${base}_${n}`;
      return k;
    };
    const out = [];
    for (const c of fields) {
      const label = String(c?.label ?? '').trim().slice(0, 120);
      if (!label) continue;
      const old = c.key ? prevByKey.get(c.key) : null;
      const key = old ? old.key : slug(label);
      if (used.has(key)) continue;
      used.add(key);
      const type = old ? old.type : (c.type === 'number' ? 'number' : 'text');
      const base = { key, label, type };
      if (type !== 'number') { out.push(base); continue; }
      const op = CRITERIA_OPS.includes(c.operator) ? c.operator : null;
      const val = c.value === '' || c.value == null ? null : Number(c.value);
      const unit = String(c.unit ?? '').trim().slice(0, 20);
      out.push(!op || val == null || Number.isNaN(val) ? { ...base, ...(unit ? { unit } : {}) } : { ...base, operator: op, value: val, unit });
    }
    if (!out.length) throw new Error('La prueba necesita al menos un campo.');
    next.fields = out;
  }
  tests[idx] = { ...next, updatedAt: new Date().toISOString() };
  await kv.set(testsKey(tenant, id), tests);
  const changed = [next.name !== prev.name && 'nombre', JSON.stringify(next.fields) !== JSON.stringify(prev.fields) && 'campos y criterios'].filter(Boolean);
  if (changed.length) {
    await addEvent(tenant, id, { type: 'detalle', actor: by, title: `${by} editó ${changed.join(' y ')} de la prueba «${next.name}»`, body: '' }, { notify: false });
  }
  await touchProject(tenant, id);
  return tests[idx];
}

export async function setTestRegistradores(tenant, id, testId, registradorIds) {
  const tests = await getTests(tenant, id);
  const idx = tests.findIndex((t) => t.id === testId);
  if (idx === -1) throw new Error('Prueba no encontrada.');
  tests[idx] = { ...tests[idx], registradorIds: Array.isArray(registradorIds) ? registradorIds : [] };
  await kv.set(testsKey(tenant, id), tests);
  await touchProject(tenant, id);
  return tests[idx];
}

// Perezoso, igual que ensureProjectDocumentosFolder — crea "Aportes" (si hace falta) y la
// subcarpeta de la prueba adentro, recién cuando hace falta subir algo.
async function ensureTestDriveFolder(tenant, id, meta, test) {
  if (test.driveFolderId) return test.driveFolderId;
  const aportesFolderId = await ensureProjectSubfolder(tenant, meta, 'aportesFolderId', 'Aportes');
  if (!aportesFolderId) return null;
  const testFolderId = await ensureSubfolder(aportesFolderId, test.name);
  const tests = await getTests(tenant, id);
  await kv.set(testsKey(tenant, id), tests.map((t) => (t.id === test.id ? { ...t, driveFolderId: testFolderId } : t)));
  return testFolderId;
}

// Para la subida resumible de video (necesita la carpeta de Drive ANTES de que exista la
// ejecución, porque el navegador sube el archivo directo a Drive antes de mandar el aporte).
// Devuelve null si el tenant no tiene Drive conectado.
export async function getOrCreateTestDriveFolder(tenant, id, testId) {
  const [meta, tests] = await Promise.all([kv.get(projectMetaKey(tenant, id)), getTests(tenant, id)]);
  if (!meta) throw new Error('Proyecto no encontrado.');
  const test = tests.find((t) => t.id === testId);
  if (!test) throw new Error('Prueba no encontrada.');
  return ensureTestDriveFolder(tenant, id, meta, test);
}

export async function getExecutions(tenant, id) {
  return (await kv.get(executionsKey(tenant, id))) ?? [];
}

export async function addExecution(tenant, id, { testId, contributor, contributorId, values, tag, evidence, missingFields, note }) {
  const [tests, executions, meta] = await Promise.all([getTests(tenant, id), getExecutions(tenant, id), kv.get(projectMetaKey(tenant, id))]);
  const test = tests.find((t) => t.id === testId);
  if (!test) throw new Error('Prueba no encontrada.');

  const cleanEvidence = Array.isArray(evidence) ? evidence : [];
  const execution = {
    id: generateId(),
    testId,
    contributor,
    contributorId: contributorId ?? null,
    values: values || {},
    tag: tag || 'referencia',
    evidence: cleanEvidence,
    missingFields: Array.isArray(missingFields) ? missingFields : [],
    note: note || '',
    createdAt: new Date().toISOString(),
  };

  // Best-effort a Drive — los videos ya llegan subidos (ver video-upload-url, van directo del
  // navegador a Drive) con driveFileId/driveUrl, así que no se vuelven a subir acá.
  const pending = cleanEvidence.filter((att) => att.data && !att.driveFileId);
  if (pending.length && meta) {
    try {
      const folderId = await ensureTestDriveFolder(tenant, id, meta, test);
      if (folderId) {
        const datePrefix = execution.createdAt.slice(0, 10);
        const uploaded = await Promise.all(
          pending.map((att, i) => uploadFile(folderId, {
            name: `${datePrefix}_${contributor}_${(att.name || `evidencia-${i + 1}`).trim()}`,
            mimeType: att.mimeType,
            data: att.data,
          }))
        );
        const uploadedById = new Map(pending.map((att, i) => [att, { driveFileId: uploaded[i].id, driveUrl: uploaded[i].webViewLink }]));
        // Ya en Drive: la imagen se saca de Redis (queda el enlace). Antes quedaba adentro en base64
        // y los aportes de un proyecto llegaron a 4,6 MB, que se leían enteros en cada listado de
        // proyectos (2026-12-14, tráfico de Upstash).
        execution.evidence = stripUploadedAttachmentData(cleanEvidence.map((att) => (uploadedById.has(att) ? { ...att, ...uploadedById.get(att) } : att)));
      }
    } catch (err) {
      console.error(`[kai-next] no se pudo subir evidencia a Drive (${tenant}/${id}):`, err.message);
    }
  }

  await kv.set(executionsKey(tenant, id), [...executions, execution]);
  await addEvent(tenant, id, {
    type: 'aporte',
    actor: contributor,
    title: `${contributor} aportó — ${test.name}`,
    body: note || Object.entries(values || {}).map(([k, v]) => `${k}: ${v}`).join(' · '),
    testId: test.id,
    executionId: execution.id,
  });
  await touchProject(tenant, id);
  return execution;
}

export async function validateExecution(tenant, id, executionId, { by, note }) {
  const [executions, tests] = await Promise.all([getExecutions(tenant, id), getTests(tenant, id)]);
  const idx = executions.findIndex((e) => e.id === executionId);
  if (idx === -1) throw new Error('Ejecución no encontrada.');
  executions[idx] = { ...executions[idx], validatedBy: by, validatedAt: new Date().toISOString(), validationNote: note || '' };
  await kv.set(executionsKey(tenant, id), executions);

  const test = tests.find((t) => t.id === executions[idx].testId);
  await addEvent(tenant, id, {
    type: 'validacion',
    actor: by,
    title: `${by} validó una ejecución${test ? ' — ' + test.name : ''}`,
    body: note || '',
    testId: executions[idx].testId,
    executionId,
  });
  await touchProject(tenant, id);
  return executions[idx];
}

// ── Feedback / comentarios por ítem — traído de Labs (lib/labs/experiments.js: addFeedback),
// mismo formato para que la migración copie tal cual. targetType: proyecto | prueba | aporte |
// tarea | partida | reporte. replyTo: respuesta a otro feedback (hereda su target). visibility:
// 'Todo el equipo' | 'Privado a Supervisor'. Los adjuntos van a Drive (carpeta "Comentarios")
// y su base64 se saca de Redis una vez subidos, para que el array no crezca sin límite.
// dev_tarea / epica: proyectos de Desarrollo (sus tareas viven en lib/kaiNext/devStore.js).
export const FEEDBACK_TARGET_TYPES = ['proyecto', 'prueba', 'aporte', 'tarea', 'partida', 'reporte', 'dev_tarea', 'epica'];
export const FEEDBACK_VISIBILITIES = ['Todo el equipo', 'Privado a Supervisor'];

function stripUploadedAttachmentData(atts) {
  if (!Array.isArray(atts)) return atts;
  return atts.map((att) => {
    if (!att?.driveFileId || !att?.data) return att;
    const { data, previewUrl, ...rest } = att;
    return rest;
  });
}

export async function getFeedbackList(tenant, id) {
  return (await kv.get(feedbackKey(tenant, id))) ?? [];
}

export async function addFeedback(tenant, id, {
  who, whoId, whoRole, targetType, targetId, targetLabel, text, visibility, suggestion, attachments, replyTo,
}) {
  const [feedback, meta] = await Promise.all([kv.get(feedbackKey(tenant, id)), getProjectMeta(tenant, id)]);
  if (!meta) throw new Error('Proyecto no encontrado.');
  const cleanAttachments = Array.isArray(attachments) ? attachments : [];
  const entry = {
    id: generateId(),
    who,
    whoId: whoId ?? null,
    whoRole: whoRole ?? null,
    targetType: FEEDBACK_TARGET_TYPES.includes(targetType) ? targetType : 'proyecto',
    targetId: targetId ?? null,
    targetLabel: targetLabel || 'Proyecto general',
    text: String(text || '').trim(),
    visibility: FEEDBACK_VISIBILITIES.includes(visibility) ? visibility : 'Todo el equipo',
    suggestion: suggestion || null,
    attachments: cleanAttachments,
    replyTo: replyTo || null,
    createdAt: new Date().toISOString(),
  };

  const pending = cleanAttachments.filter((att) => att.data && !att.driveFileId);
  if (pending.length) {
    try {
      const folderId = await ensureProjectSubfolder(tenant, meta, 'comentariosFolderId', 'Comentarios');
      if (folderId) {
        const datePrefix = entry.createdAt.slice(0, 10);
        const uploaded = await Promise.all(pending.map((att, i) => uploadFile(folderId, {
          name: `${datePrefix}_${entry.targetLabel}_${who}_${(att.name || `adjunto-${i + 1}`).trim()}`,
          mimeType: att.mimeType,
          data: att.data,
        })));
        const byAtt = new Map(pending.map((att, i) => [att, { driveFileId: uploaded[i].id, driveUrl: uploaded[i].webViewLink }]));
        entry.attachments = stripUploadedAttachmentData(cleanAttachments.map((att) => (byAtt.has(att) ? { ...att, ...byAtt.get(att) } : att)));
      }
    } catch (err) {
      console.error(`[kai-next] no se pudo subir adjunto de comentario a Drive (${tenant}/${id}):`, err.message);
    }
  }

  const history = (feedback ?? []).map((f) => ({ ...f, attachments: stripUploadedAttachmentData(f.attachments) }));
  await kv.set(feedbackKey(tenant, id), [entry, ...history]);
  await addEvent(tenant, id, {
    type: 'feedback',
    actor: who,
    title: entry.replyTo ? `${who} respondió sobre ${entry.targetLabel}` : `${who} dejó feedback sobre ${entry.targetLabel}`,
    body: entry.text,
    feedbackId: entry.id,
    replyTo: entry.replyTo,
    targetType: entry.targetType,
    targetId: entry.targetId,
    visibility: entry.visibility,
  });
  await touchProject(tenant, id);
  return entry;
}

export async function dismissFeedbackSuggestion(tenant, id, feedbackId) {
  const feedback = (await getFeedbackList(tenant, id)).map((f) => ({ ...f, attachments: stripUploadedAttachmentData(f.attachments) }));
  const idx = feedback.findIndex((f) => f.id === feedbackId);
  if (idx === -1) throw new Error('Feedback no encontrado.');
  feedback[idx] = { ...feedback[idx], suggestion: null };
  await kv.set(feedbackKey(tenant, id), feedback);
  return feedback[idx];
}

// Qué feedback ve alguien que NO supervisa el proyecto (Team member / Registrador): el del
// proyecto en general y el de sus propias tareas, pruebas y aportes, nunca el privado — mismo
// recorte que Labs aplica al Registrador.
export function feedbackVisibleToMember(feedback, { tasks = [], tests = [], executions = [], devTasks = [] }, personId) {
  const myTasks = new Set(tasks.filter((t) => taskResponsables(t).includes(personId)).map((t) => t.id));
  const myDevTasks = new Set(devTasks.filter((t) => t.responsableId === personId || t.colaboradorIds?.includes(personId)).map((t) => t.id));
  const myTests = new Set(tests.filter((t) => t.registradorIds?.includes(personId)).map((t) => t.id));
  const myExecs = new Set(executions.filter((e) => myTests.has(e.testId) || e.contributorId === personId).map((e) => e.id));
  return feedback.filter((f) => f.visibility !== 'Privado a Supervisor' && (
    f.targetType === 'proyecto'
    || (f.targetType === 'tarea' && myTasks.has(f.targetId))
    || (f.targetType === 'dev_tarea' && myDevTasks.has(f.targetId))
    || f.targetType === 'epica'
    || (f.targetType === 'prueba' && myTests.has(f.targetId))
    || (f.targetType === 'aporte' && myExecs.has(f.targetId))
    || f.whoId === personId
  ));
}

// ── Reportes — borrador → enviado → aprobado. Lo genera (IA) y envía un Supervisor del proyecto;
// lo aprueba solo un Director. Mismo formato que Labs (kind experimental: doc; civil/seguimiento:
// metrics + breakdown + analysis). El PDF se arma bajo demanda, no se guarda.
export async function getReportsList(tenant, id) {
  return (await kv.get(reportsKey(tenant, id))) ?? [];
}

// Para el PDF de un reporte: las fotos que solo tienen enlace de Drive se bajan (hasta 12, las que
// muestra la grilla). Si una falla, se omite: el PDF sale igual.
export async function withReportPhotos(report) {
  const photos = report?.photos ?? [];
  if (!photos.some((p) => !p.data && p.driveFileId)) return report;
  let budget = 12;
  const filled = await Promise.all(photos.map(async (p) => {
    if (p.data || !p.driveFileId || !/^image\//.test(p.mimeType || 'image/') || budget-- <= 0) return p;
    try { return { ...p, data: await downloadFileBase64(p.driveFileId) }; } catch (err) {
      console.error('[kai-next] foto de reporte desde Drive:', err.message);
      return p;
    }
  }));
  return { ...report, photos: filled };
}

export async function addReportDraft(tenant, id, { kind, doc, metrics, breakdown, analysis, photos, generatedBy, generatedById, periodFrom, periodTo }) {
  const reports = await getReportsList(tenant, id);
  const entry = {
    id: generateId(),
    kind: kind === 'civil' ? 'civil' : 'experimental',
    periodFrom,
    periodTo,
    generatedBy: generatedBy || null,
    generatedById: generatedById || null,
    doc: doc || null,
    metrics: metrics || null,
    breakdown: breakdown || null,
    analysis: analysis || null,
    // Las fotos que ya están en Drive se guardan sin la imagen; el PDF las baja al generarse
    // (ver withReportPhotos).
    photos: stripUploadedAttachmentData(Array.isArray(photos) ? photos : []),
    status: 'borrador',
    createdAt: new Date().toISOString(),
  };
  await kv.set(reportsKey(tenant, id), [entry, ...reports]);
  await addEvent(tenant, id, { type: 'reporte', actor: generatedBy, title: `${generatedBy} generó un borrador de reporte`, body: '', reportId: entry.id, status: 'borrador' });
  return entry;
}

export async function updateReportDraft(tenant, id, reportId, { analysis, doc }) {
  const reports = await getReportsList(tenant, id);
  const idx = reports.findIndex((r) => r.id === reportId);
  if (idx === -1) throw new Error('Reporte no encontrado.');
  if (reports[idx].status !== 'borrador') throw new Error('Este reporte ya fue enviado: no se puede editar.');
  const next = { ...reports[idx] };
  if (next.kind === 'civil') {
    if (analysis !== undefined) next.analysis = String(analysis);
  } else if (doc && typeof doc === 'object') {
    next.doc = { ...next.doc, ...doc };
  }
  reports[idx] = next;
  await kv.set(reportsKey(tenant, id), reports);
  return next;
}

export async function submitReport(tenant, id, reportId, by) {
  const reports = await getReportsList(tenant, id);
  const idx = reports.findIndex((r) => r.id === reportId);
  if (idx === -1) throw new Error('Reporte no encontrado.');
  if (reports[idx].status !== 'borrador') throw new Error('Este reporte ya fue enviado.');
  reports[idx] = { ...reports[idx], status: 'enviado', submittedAt: new Date().toISOString(), submittedBy: by };
  await kv.set(reportsKey(tenant, id), reports);
  await addEvent(tenant, id, { type: 'reporte', actor: by, title: `${by} envió un reporte a Dirección`, body: '', reportId, status: 'enviado' });
  await touchProject(tenant, id);
  return reports[idx];
}

export async function approveReport(tenant, id, reportId, by) {
  const reports = await getReportsList(tenant, id);
  const idx = reports.findIndex((r) => r.id === reportId);
  if (idx === -1) throw new Error('Reporte no encontrado.');
  if (reports[idx].status !== 'enviado') throw new Error('Este reporte todavía no fue enviado a Dirección.');
  reports[idx] = { ...reports[idx], status: 'aprobado', approvedAt: new Date().toISOString(), approvedBy: by };
  await kv.set(reportsKey(tenant, id), reports);
  await addEvent(tenant, id, {
    type: 'reporte', actor: by, title: `${by} aprobó el reporte`,
    body: `Período ${String(reports[idx].periodFrom).slice(0, 10)} – ${String(reports[idx].periodTo).slice(0, 10)}`,
    reportId, status: 'aprobado',
  });
  await touchProject(tenant, id);
  return reports[idx];
}

// ── Resumen de IA por rol (director: titular + 5 dimensiones; supervisor: qué cambió +
// prioridades). Se guarda con su fecha y se regenera solo cuando alguien lo pide.
export async function getCachedSummary(tenant, id, role) {
  return kv.get(summaryKey(tenant, id, role));
}

export async function saveCachedSummary(tenant, id, role, data) {
  const stamped = { ...data, generatedAt: new Date().toISOString() };
  await kv.set(summaryKey(tenant, id, role), stamped);
  return stamped;
}
