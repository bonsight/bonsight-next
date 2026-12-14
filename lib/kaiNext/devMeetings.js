import { Redis } from '@upstash/redis';

const kv = new Redis({
  url: process.env.KV_REST_API_URL,
  token: process.env.KV_REST_API_TOKEN,
});

// Reuniones de Proyecto de Desarrollo (Kai Next) — una sola lista por tenant (en la práctica
// siempre `bonsight`, el único tenant con proyectos 'desarrollo'), NO por proyecto: una reunión
// puede estar asociada a un proyecto puntual (projectId) o a ninguno (reunión general del
// equipo) — el selector de proyecto en la pantalla Meetings es opcional, no obligatorio. El
// detalle de agenda/invitados vive en el evento real de Google Calendar (fuente de verdad, ver
// lib/kai/calendar.js), acá solo se guarda lo que Calendar no modela bien: notas/decisiones
// post-reunión y links a documentación. No tiene nada que ver con lib/kai/meetings.js (historial
// de reuniones analizadas por Twilio del Kai legacy, una feature totalmente distinta).
const meetingsKey = (tenant) => `kainext:${tenant}:dev-meetings`;
// Invitados externos (no del roster de Bonsight) de reuniones tipo "Cliente" — para que la
// próxima vez que agendes algo con el mismo cliente, su email aparezca sugerido en el picker de
// asistentes en vez de tener que tipearlo de nuevo cada vez (ver AttendeePicker en
// KaiNextMeetings.jsx). Nunca se guardan externos de reuniones tipo Equipo/1:1 — a propósito,
// esas no suelen repetir invitados de la misma forma.
const externalContactsKey = (tenant) => `kainext:${tenant}:dev-meeting-contacts`;
// Eventos de Calendar que el banner de "reunión no importada" ya ofreció y la persona descartó
// con "Ignorar" — para que no vuelva a aparecer cada vez que entra a Reuniones. Por tenant, no
// por persona: si alguien del equipo ya la descartó, no tiene sentido que otro supervisor la
// siga viendo.
const dismissedImportsKey = (tenant) => `kainext:${tenant}:dev-meeting-import-dismissed`;

export async function listDismissedImports(tenant) {
  return (await kv.get(dismissedImportsKey(tenant))) ?? [];
}

export async function dismissImport(tenant, calendarEventId) {
  const existing = await listDismissedImports(tenant);
  if (existing.includes(calendarEventId)) return;
  await kv.set(dismissedImportsKey(tenant), [...existing, calendarEventId]);
}

// Invitaciones de organizadores de fuera del equipo, leídas de Calendar una vez al día (hora de
// Lima) y guardadas acá: el resto del día Reuniones las toma de Redis sin volver a Calendar.
const externalInvitesKey = (tenant, day) => `kainext:${tenant}:dev-meeting-ext-invites:${day}`;
const limaDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());

export async function getDailyExternalInvites(tenant, fetcher) {
  const key = externalInvitesKey(tenant, limaDay());
  const cached = await kv.get(key);
  if (Array.isArray(cached)) return cached;
  const fresh = await fetcher();
  await kv.set(key, fresh, { ex: 26 * 3600 });
  return fresh;
}

export async function listExternalContacts(tenant) {
  return (await kv.get(externalContactsKey(tenant))) ?? [];
}

export async function rememberExternalContacts(tenant, contacts) {
  if (!contacts?.length) return;
  const existing = await listExternalContacts(tenant);
  const byEmail = new Map(existing.map((c) => [c.email, c]));
  for (const c of contacts) {
    if (!c.email) continue;
    byEmail.set(c.email, { email: c.email, name: c.name || c.email });
  }
  await kv.set(externalContactsKey(tenant), [...byEmail.values()]);
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// Transcripción de Kai, fuera de la lista: antes cada reunión la llevaba adentro (kai.transcript,
// hasta 200 KB) y la lista de bonsight llegó a 2,2 MB. Como casi todo lee la lista entera (cada
// refresco de Reuniones, cada aviso de Recall, cada acción), eso gastó los 50 GB de tráfico del plan
// de Upstash en 11 días y la base se suspendió (2026-12-11). Ahora cada transcripción va en su
// propia clave y solo se lee al abrir el detalle de una grabación (ver getMeetingTranscript).
const transcriptKey = (tenant, meetingId) => `kainext:${tenant}:dev-meeting-transcript:${meetingId}`;

// "[1:03:12] Nombre: texto" → segundos entre la primera y la última intervención.
export function durationFromTranscript(transcript) {
  if (!transcript) return null;
  const all = [...String(transcript).matchAll(/^\[(\d+(?::\d{2}){1,2})\]/gm)];
  if (!all.length) return null;
  const sec = (x) => x.split(':').map(Number).reduce((acc, n) => acc * 60 + n, 0);
  return sec(all[all.length - 1][1]) - sec(all[0][1]);
}

// Análisis de Kai (resumen, decisiones, tareas, conocimiento: ~400 KB entre todas las reuniones de
// bonsight) también va aparte: en la lista queda solo un resumen corto con conteos (analysisLite),
// lo que necesitan la lista de Reuniones y la de Grabaciones. getDevMeeting lo vuelve a juntar,
// así que el panel de una reunión y sus acciones no cambian.
const analysisKey = (tenant, meetingId) => `kainext:${tenant}:dev-meeting-analysis:${meetingId}`;

export function analysisLite(a) {
  if (!a) return null;
  return {
    summary: String(a.summary || '').slice(0, 400),
    hasSubstantiveContent: !!a.hasSubstantiveContent,
    noSpeech: !!a.noSpeech,
    decisions: a.decisions?.length ?? 0,
    tasks: a.tasks?.filter((t) => t.status !== 'dismissed').length ?? 0,
    pendingTasks: a.tasks?.filter((t) => t.status === 'pending').length ?? 0,
    knowledge: a.knowledge?.length ?? 0,
  };
}

// Una reunión lista para guardar en la lista: sin transcripción ni análisis adentro (se mueven a
// sus claves si vienen). Si no vienen, se deja lo que ya había guardado.
async function splitHeavy(tenant, m) {
  if (!m.kai) return m;
  let kai = m.kai;
  if (typeof kai.transcript === 'string' && kai.transcript) {
    const { transcript, ...rest } = kai;
    await kv.set(transcriptKey(tenant, m.id), transcript);
    kai = { ...rest, transcriptStored: true, durationSec: durationFromTranscript(transcript) };
  } else if (kai.transcript === '' || kai.transcript === null) {
    // Vacía o null: la sesión no tuvo conversación; se borra la guardada para no mostrar la anterior.
    const { transcript, ...rest } = kai;
    if (rest.transcriptStored) await kv.del(transcriptKey(tenant, m.id));
    kai = { ...rest, transcriptStored: false, durationSec: null };
  }
  if (kai.analysis && typeof kai.analysis === 'object') {
    const { analysis, ...rest } = kai;
    await kv.set(analysisKey(tenant, m.id), analysis);
    kai = { ...rest, analysisStored: true, analysisLite: analysisLite(analysis) };
  } else if (kai.analysis === null) {
    const { analysis, ...rest } = kai;
    if (rest.analysisStored) await kv.del(analysisKey(tenant, m.id));
    kai = { ...rest, analysisStored: false, analysisLite: null };
  }
  return kai === m.kai ? m : { ...m, kai };
}

// Única forma de guardar la lista.
async function saveMeetings(tenant, meetings) {
  const out = [];
  for (const m of meetings) out.push(await splitHeavy(tenant, m));
  await kv.set(meetingsKey(tenant), out);
}

// Reunión con su análisis completo (para el panel, las acciones y el procesamiento).
async function withAnalysis(tenant, m) {
  if (!m?.kai?.analysisStored || m.kai.analysis) return m;
  const analysis = await kv.get(analysisKey(tenant, m.id));
  return { ...m, kai: { ...m.kai, analysis: analysis ?? null } };
}

export async function getMeetingTranscript(tenant, meeting) {
  if (!meeting?.kai) return null;
  if (typeof meeting.kai.transcript === 'string') return meeting.kai.transcript;
  return meeting.kai.transcriptStored ? (await kv.get(transcriptKey(tenant, meeting.id))) ?? null : null;
}

// Una vez, para lo ya guardado: respalda la lista (30 días) y saca transcripciones y análisis.
export async function compactDevMeetings(tenant) {
  const meetings = (await kv.get(meetingsKey(tenant))) ?? [];
  const inline = meetings.filter((m) => typeof m.kai?.transcript === 'string' || (m.kai?.analysis && typeof m.kai.analysis === 'object')).length;
  if (!inline) return { inline: 0 };
  await kv.set(`${meetingsKey(tenant)}:backup-${new Date().toISOString().slice(0, 16).replace(':', '')}`, meetings, { ex: 60 * 60 * 24 * 30 });
  await saveMeetings(tenant, meetings);
  return { inline };
}

export async function listDevMeetings(tenant, { projectId } = {}) {
  const meetings = (await kv.get(meetingsKey(tenant))) ?? [];
  const filtered = projectId ? meetings.filter((m) => m.projectId === projectId) : meetings;
  return filtered.sort((a, b) => (a.start < b.start ? 1 : -1));
}

export async function getDevMeeting(tenant, meetingId) {
  const meetings = (await kv.get(meetingsKey(tenant))) ?? [];
  return withAnalysis(tenant, meetings.find((m) => m.id === meetingId) ?? null);
}

export async function addDevMeeting(tenant, meeting) {
  const entry = {
    id: generateId(),
    calendarEventId: meeting.calendarEventId,
    title: meeting.title,
    tipo: meeting.tipo || 'equipo',
    recurrence: meeting.recurrence ?? null, // { freq: 'WEEKLY'|'MONTHLY', interval } | null
    start: meeting.start,
    end: meeting.end,
    attendees: meeting.attendees ?? [],
    meetLink: meeting.meetLink ?? null,
    meetOpen: !!meeting.meetOpen, // Meet con acceso abierto (reuniones con Kai, ver lib/kai/meet.js)
    notes: '',
    documentLinks: [],
    proposals: [], // { id, date, startTime, duration, proposedById, proposedByName, createdAt } — ver addProposal/removeProposal
    projectId: meeting.projectId ?? null,
    projectName: meeting.projectName ?? null,
    createdAt: new Date().toISOString(),
    createdBy: meeting.createdBy ?? null,
    createdByName: meeting.createdByName ?? null,
    createdByEmail: meeting.createdByEmail ?? null, // para avisarle por mail si alguien propone otro horario
  };
  const meetings = (await kv.get(meetingsKey(tenant))) ?? [];
  await saveMeetings(tenant, [...meetings, entry]);
  return entry;
}

// Para "Proponer otra hora" — reemplaza los campos que vienen de Calendar (título/tipo/horario/
// invitados/recurrencia/proyecto), deja notes/documentLinks/createdAt/createdBy intactos (eso no
// tiene nada que ver con reprogramar).
export async function updateDevMeeting(tenant, meetingId, patch) {
  const meetings = (await kv.get(meetingsKey(tenant))) ?? [];
  const next = meetings.map((m) => (m.id === meetingId ? { ...m, ...patch } : m));
  await saveMeetings(tenant, next);
  return next.find((m) => m.id === meetingId) ?? null;
}

// Para quien NO organizó la reunión: "proponer otra hora" nunca toca el evento real ni el
// registro guardado — solo deja una propuesta pendiente que el organizador ve al abrir el panel
// de detalle y decide si aceptar (ahí sí se reprograma de verdad, ver acceptProposal en la ruta
// propose/route.js) o rechazar.
export async function addProposal(tenant, meetingId, proposal) {
  const entry = { id: generateId(), ...proposal, createdAt: new Date().toISOString() };
  const meetings = (await kv.get(meetingsKey(tenant))) ?? [];
  const next = meetings.map((m) => (m.id === meetingId ? { ...m, proposals: [...(m.proposals ?? []), entry] } : m));
  await saveMeetings(tenant, next);
  return entry;
}

export async function removeProposal(tenant, meetingId, proposalId) {
  const meetings = (await kv.get(meetingsKey(tenant))) ?? [];
  const next = meetings.map((m) => (m.id === meetingId ? { ...m, proposals: (m.proposals ?? []).filter((p) => p.id !== proposalId) } : m));
  await saveMeetings(tenant, next);
}

export async function updateDevMeetingNotes(tenant, meetingId, { notes, documentLinks }) {
  const meetings = (await kv.get(meetingsKey(tenant))) ?? [];
  const next = meetings.map((m) => (m.id === meetingId
    ? { ...m, notes: notes ?? m.notes, documentLinks: documentLinks ?? m.documentLinks }
    : m));
  await saveMeetings(tenant, next);
  return next.find((m) => m.id === meetingId) ?? null;
}

export async function removeDevMeeting(tenant, meetingId) {
  const meetings = (await kv.get(meetingsKey(tenant))) ?? [];
  const target = meetings.find((m) => m.id === meetingId);
  await saveMeetings(tenant, meetings.filter((m) => m.id !== meetingId));
  await kv.del(transcriptKey(tenant, meetingId), analysisKey(tenant, meetingId));
  return target ?? null;
}
