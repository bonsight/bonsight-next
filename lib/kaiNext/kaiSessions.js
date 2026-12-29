import { Redis } from '@upstash/redis';
import { listDevMeetings, getDevMeeting, getMeetingTranscript, durationFromTranscript } from '@/lib/kaiNext/devMeetings';

// Grabaciones de Kai: una sesión por cada vez que el bot estuvo en una reunión.
//
// En una reunión que se repite, meeting.kai se reutiliza: cada sesión nueva pisa el análisis y la
// transcripción de la anterior, y de esa solo queda un resumen en kai.history. Por eso cada sesión
// procesada se guarda también aparte (archiveKaiSession), y la pantalla «Grabaciones» lista:
//   1. la sesión vigente de cada reunión (meeting.kai), que es la que se puede editar
//      (crear tareas, aceptar conocimiento);
//   2. las archivadas;
//   3. lo que quede solo en kai.history (sesiones anteriores a este archivo: solo resumen).
//
// Keys:
//   kainext:{tenant}:kai-sessions          hash botId → resumen chico (para la lista)
//   kainext:{tenant}:kai-session:{botId}   sesión completa (análisis + transcripción)
const kv = new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN });
const indexKey = (tenant) => `kainext:${tenant}:kai-sessions`;
const sessionKey = (tenant, botId) => `kainext:${tenant}:kai-session:${botId}`;

const LIVE_STATUSES = ['joining_call', 'in_waiting_room', 'in_call_not_recording', 'in_call_recording', 'paused', 'call_ended', 'processing'];

// Sesión completa a partir de la reunión y su meeting.kai (la del bot `botId`).
function sessionFromMeeting(meeting, kai, botId) {
  return {
    botId,
    meetingId: meeting.id,
    title: meeting.title,
    tipo: meeting.tipo ?? null,
    projectId: meeting.projectId ?? null,
    projectName: meeting.projectName ?? null,
    meetLink: meeting.meetLink ?? null,
    fromUrl: !!meeting.fromUrl,
    attendees: meeting.attendees ?? [],
    createdByName: meeting.createdByName ?? null,
    createdByEmail: meeting.createdByEmail ?? null,
    joinAt: kai.joinAt ?? meeting.start ?? null,
    status: kai.status ?? null,
    error: kai.error ?? null,
    retryAt: kai.retryAt ?? null,
    recordedAt: kai.recordedAt ?? null,
    processedAt: kai.processedAt ?? null,
    conversationStartedAt: kai.conversationStartedAt ?? null,
    emailedAt: kai.emailedAt ?? null,
    analysis: kai.analysis ?? null,
    analysisLite: kai.analysisLite ?? null,
    transcript: typeof kai.transcript === 'string' ? kai.transcript : null,
    durationSec: kai.durationSec ?? null,
    speakers: kai.speakers ?? [],
    driveUrl: kai.driveUrl ?? null,
    pauses: kai.pauses ?? [],
  };
}

// Lo que necesita la lista: sin transcripción ni detalle del análisis.
function slim(session) {
  const a = session.analysis;
  return {
    botId: session.botId,
    meetingId: session.meetingId,
    title: session.title,
    tipo: session.tipo,
    projectId: session.projectId,
    projectName: session.projectName,
    fromUrl: !!session.fromUrl,
    at: session.recordedAt || session.joinAt || session.processedAt || null,
    status: session.status,
    error: session.error,
    retryAt: session.retryAt ?? null,
    // Con el análisis completo se cuenta; desde la lista de reuniones viene solo analysisLite.
    ...(a ? {
      summary: a.summary || session.summary || '',
      noSpeech: !!a.noSpeech,
      substantive: !!a.hasSubstantiveContent,
      decisions: a.decisions?.length ?? 0,
      tasks: a.tasks?.filter((t) => t.status !== 'dismissed').length ?? 0,
      pendingTasks: a.tasks?.filter((t) => t.status === 'pending').length ?? 0,
      knowledge: a.knowledge?.length ?? 0,
    } : {
      summary: session.analysisLite?.summary || session.summary || '',
      noSpeech: !!session.analysisLite?.noSpeech,
      substantive: session.analysisLite ? !!session.analysisLite.hasSubstantiveContent : null,
      decisions: session.analysisLite?.decisions ?? 0,
      tasks: session.analysisLite?.tasks ?? 0,
      pendingTasks: session.analysisLite?.pendingTasks ?? 0,
      knowledge: session.analysisLite?.knowledge ?? 0,
    }),
    speakers: session.speakers ?? [],
    durationSec: session.durationSec ?? durationFromTranscript(session.transcript),
    pauses: session.pauses?.length ?? 0,
    hasRecording: !!(session.driveUrl || (session.status === 'done' && session.botId)),
    summaryOnly: !!session.summaryOnly,
  };
}

export async function getArchivedSession(tenant, botId) {
  return botId ? kv.get(sessionKey(tenant, botId)) : null;
}

// Se llama al terminar de procesar una sesión (con o sin conversación, o con error).
export async function archiveKaiSession(tenant, meeting, botId) {
  if (!meeting?.kai || !botId) return;
  const transcript = await getMeetingTranscript(tenant, meeting);
  const session = { ...sessionFromMeeting(meeting, meeting.kai, botId), transcript, durationSec: durationFromTranscript(transcript) ?? meeting.kai.durationSec ?? null };
  await kv.set(sessionKey(tenant, botId), session);
  await kv.hset(indexKey(tenant), { [botId]: slim(session) });
}

// Las acciones sobre el análisis vigente (crear tarea, aceptar conocimiento…) también se reflejan
// en la copia archivada, para que no quede con estados viejos cuando la reunión se repita.
export async function syncArchivedAnalysis(tenant, botId, analysis) {
  if (!botId || !analysis) return;
  const session = await kv.get(sessionKey(tenant, botId));
  if (!session) return;
  const next = { ...session, analysis };
  await kv.set(sessionKey(tenant, botId), next);
  await kv.hset(indexKey(tenant), { [botId]: slim(next) });
}

// Sesiones procesadas antes de que existiera este archivo: si la reunión vuelve a ocurrir, su
// análisis se pisaría. Se archiva justo antes (ver processKaiRecording).
export async function archiveIfMissing(tenant, meeting, botId) {
  if (!botId || !meeting?.kai?.analysis) return;
  if (await kv.exists(sessionKey(tenant, botId))) return;
  await archiveKaiSession(tenant, meeting, botId);
}

// Sesión vigente de una reunión: la que procesó (processedBotId) o la que está en curso.
function liveSessions(meeting) {
  const kai = meeting.kai;
  if (!kai) return [];
  const out = [];
  const now = Date.now();
  const inProgress = kai.botId && LIVE_STATUSES.includes(kai.status);
  // Mientras procesa una sesión nueva, processedBotId ya apunta a ella pero el análisis todavía es
  // el de la anterior: no se mezclan.
  const processingNew = kai.status === 'processing';
  if (kai.processedBotId && !processingNew && (kai.analysis || kai.analysisLite || kai.error || kai.processedAt)) {
    // Si el bot vigente es otro (la próxima sesión, o una que falló), esta es la última buena: sin
    // el estado ni el error del bot vigente.
    const own = kai.processedBotId === kai.botId;
    out.push({ ...sessionFromMeeting(meeting, kai, kai.processedBotId), status: own ? kai.status : 'done', ...(own ? {} : { error: null }), current: true });
  }
  if (inProgress && kai.botId !== kai.processedBotId) {
    out.push({ ...sessionFromMeeting(meeting, { ...kai, analysis: null, transcript: null, speakers: [], driveUrl: null, recordedAt: null, processedAt: null }, kai.botId), current: true, live: true });
  } else if (inProgress && processingNew) {
    out.push({ ...sessionFromMeeting(meeting, { ...kai, analysis: null, transcript: null, speakers: [], driveUrl: null, processedAt: null }, kai.botId), current: true, live: true });
  }
  // No pudo entrar (y no se reprogramó): también es una vez que Kai intentó sumarse.
  if (kai.botId && kai.status === 'fatal' && new Date(kai.joinAt || meeting.start).getTime() < now) {
    out.push({ ...sessionFromMeeting(meeting, { ...kai, analysis: null, transcript: null }, kai.botId), current: true });
  }
  return out;
}

export async function listKaiSessions(tenant) {
  const [meetings, index] = await Promise.all([listDevMeetings(tenant), kv.hgetall(indexKey(tenant))]);
  const byBot = new Map();
  // 3. Solo resumen (historial de reuniones que se repiten).
  for (const m of meetings) {
    for (const h of m.kai?.history ?? []) {
      if (!h.botId || (!h.summary && !h.error && !h.processedAt)) continue;
      byBot.set(h.botId, slim({
        botId: h.botId, meetingId: m.id, title: m.title, tipo: m.tipo, projectId: m.projectId, projectName: m.projectName,
        recordedAt: null, processedAt: h.processedAt, status: h.status, error: h.error, summary: h.summary,
        driveUrl: h.driveUrl, summaryOnly: true,
      }));
    }
  }
  // 2. Archivadas.
  for (const [botId, s] of Object.entries(index ?? {})) {
    byBot.set(botId, typeof s === 'string' ? JSON.parse(s) : s);
  }
  // 1. Vigentes (ganan: son las que tienen los estados al día).
  for (const m of meetings) {
    for (const s of liveSessions(m)) byBot.set(s.botId, { ...slim(s), current: true, live: !!s.live });
  }
  return [...byBot.values()].sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
}

// Detalle de una sesión. `editable`: es la vigente de su reunión, así que las acciones de
// /dev-meetings/{id} (crear tarea, aceptar conocimiento) aplican sobre ella.
export async function getKaiSession(tenant, botId) {
  const meetings = await listDevMeetings(tenant);
  for (const m of meetings) {
    if (!liveSessions(m).some((s) => s.botId === botId)) continue;
    // La lista no trae el análisis completo: se lee la reunión con su análisis.
    const full = (await getDevMeeting(tenant, m.id)) ?? m;
    const live = liveSessions(full).find((s) => s.botId === botId);
    if (live) {
      const archived = live.live ? null : await kv.get(sessionKey(tenant, botId));
      // Vigente: lo de la reunión manda, pero las pausas quedan en la copia archivada si la
      // reunión ya se reprogramó.
      const transcript = live.live ? null : await getMeetingTranscript(tenant, full);
      return { session: { ...live, transcript, pauses: live.pauses?.length ? live.pauses : archived?.pauses ?? [] }, meeting: full, editable: !live.live && full.kai?.processedBotId === botId };
    }
  }
  const archived = await kv.get(sessionKey(tenant, botId));
  if (archived) return { session: archived, meeting: meetings.find((m) => m.id === archived.meetingId) ?? null, editable: false };
  for (const m of meetings) {
    const h = (m.kai?.history ?? []).find((x) => x.botId === botId);
    if (h) {
      return {
        session: {
          ...sessionFromMeeting(m, { joinAt: null, status: h.status, error: h.error, processedAt: h.processedAt, driveUrl: h.driveUrl, analysis: h.summary ? { summary: h.summary, hasSubstantiveContent: true } : null }, botId),
          summaryOnly: true,
        },
        meeting: m,
        editable: false,
      };
    }
  }
  return null;
}

// Reparación: una sesión archivada con error no debe llevar el análisis de otra (antes se archivaba
// con el de la sesión anterior). Deja el error, sin análisis ni transcripción.
export async function clearErrorSessionAnalysis(tenant, botId) {
  const session = await kv.get(sessionKey(tenant, botId));
  if (!session || session.status !== 'error') return false;
  const next = { ...session, analysis: null, analysisLite: null, transcript: null, speakers: [], driveUrl: null, durationSec: null, emailedAt: null };
  await kv.set(sessionKey(tenant, botId), next);
  await kv.hset(indexKey(tenant), { [botId]: slim(next) });
  return true;
}
