import { Redis } from '@upstash/redis';
import { Readable } from 'node:stream';
import { createBot, cancelBot, getBot, botStatus, recordingMedia, botCallWindow, fetchTranscriptText, kaiCameraImage, outputVideo, pauseRecording, resumeRecording, sendChatMessage } from '@/lib/kaiNext/recall';
import { getDevMeeting, updateDevMeeting } from '@/lib/kaiNext/devMeetings';
import { getProjectMeta, addEvent, ensureProjectSubfolder } from '@/lib/kaiNext/projects';
import { getDriveConfig, ensureSubfolder, uploadStream } from '@/lib/kaiNext/projectsDrive';
import { analyzeMeetingTranscript } from '@/lib/kai/meetingAnalysis';
import { setKaiBotAttendee, isKaiBotEmail } from '@/lib/kai/calendar';
import { getTenantMeta } from '@/lib/kai/tenants';
import { sendMilestone, tenantUrl } from '@/lib/kaiNext/notifications';
import { escapeHtml } from '@/lib/labs/emailTemplates';
import { trackMeetingUsage } from '@/lib/kai/usage';
import { archiveKaiSession, archiveIfMissing, getArchivedSession } from '@/lib/kaiNext/kaiSessions';
import { friendlySessionError, isNoRecording, NOT_ADMITTED, NOT_TRANSCRIBED } from '@/lib/kaiNext/sessionErrors';

// Kai como integrante de la reunión (Recall.ai, ver lib/kaiNext/recall.js):
// 1. Al agendar con "Sumar a Kai", se programa un bot para la hora de inicio.
// 2. Recall avisa por webhook cada cambio de estado (app/api/webhooks/recall/route.js).
// 3. Al terminar (bot.done): transcripción por persona → análisis (resumen, decisiones, tareas,
//    conocimiento) → se guarda en la reunión, en la Historia del proyecto, el video va al Drive
//    y el resumen se manda por correo a los invitados.
// 4. Si la reunión se repite, se programa el bot de la próxima.
//
// meeting.kai = { enabled, botId, status, joinAt, error, analysis, transcript, speakers,
//                 driveFileId, driveUrl, processedAt, emailedAt }
const kv = new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN });
const botKey = (botId) => `kainext:recall-bot:${botId}`;

export const KAI_STATUS_LABEL = {
  scheduled: 'Programado',
  joining_call: 'Entrando',
  in_waiting_room: 'En sala de espera',
  in_call_not_recording: 'En la reunión',
  in_call_recording: 'Grabando',
  paused: 'No está grabando',
  call_ended: 'Reunión terminada',
  processing: 'Procesando',
  done: 'Listo',
  fatal: 'No pudo entrar',
  error: 'Error',
};

// Próxima ocurrencia de una reunión repetida, a partir de `after` (misma hora).
export function nextOccurrence(meeting, after = new Date()) {
  const r = meeting.recurrence;
  if (!r) return null;
  const start = new Date(meeting.start);
  const d = new Date(start);
  for (let i = 0; i < 400 && d <= after; i++) {
    if (r.freq === 'WEEKLY') d.setUTCDate(d.getUTCDate() + 7 * (r.interval || 1));
    else if (r.freq === 'MONTHLY') d.setUTCMonth(d.getUTCMonth() + (r.interval || 1));
    else if (r.freq === 'MONTHLY_WEEKDAY') {
      // n-ésimo día de la semana del mes siguiente (ej. 2do martes).
      const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, d.getUTCHours(), d.getUTCMinutes()));
      const offset = (r.weekday - next.getUTCDay() + 7) % 7;
      next.setUTCDate(1 + offset + 7 * ((r.ordinal || 1) - 1));
      d.setTime(next.getTime());
    } else return null;
  }
  return d > after ? d.toISOString() : null;
}

// Versión de la configuración con que se crea el bot (createBot en recall.js). Recall guarda la
// configuración al crear el bot, así que los ya agendados no toman los cambios: al subir este
// número, upgradeScheduledBots los vuelve a crear. 2 = comandos del chat, «No está grabando» y
// no irse a los 2 s de quedarse solo (2026-12-10).
export const KAI_BOT_VERSION = 2;

export async function scheduleKai(tenant, meeting, { joinAt } = {}) {
  if (!meeting.meetLink) throw new Error('La reunión no tiene enlace de Meet: Kai no tiene dónde entrar.');
  const tenantMeta = await getTenantMeta(tenant).catch(() => null);
  const when = joinAt ?? (new Date(meeting.start) > new Date() ? meeting.start : nextOccurrence(meeting) ?? meeting.start);
  const botName = `Kai · ${tenantMeta?.name || tenant}`;
  const bot = await createBot({
    meetingUrl: meeting.meetLink,
    joinAt: when,
    botName,
    metadata: { tenant, meetingId: meeting.id },
  });
  await kv.set(botKey(bot.id), { tenant, meetingId: meeting.id, botName }, { ex: 60 * 60 * 24 * 60 });
  // La cuenta del bot queda invitada (sin avisar a nadie) para entrar sin sala de espera.
  if (meeting.calendarEventId) {
    try { await setKaiBotAttendee(meeting.calendarEventId, true); } catch (err) { console.error('[kai-bot] invitar cuenta del bot:', err.message); }
  }
  // Pausas e inicio de conversación son de cada sesión: no se arrastran a la siguiente (lo de la
  // sesión anterior ya quedó archivado, ver lib/kaiNext/kaiSessions.js).
  const kai = {
    ...(meeting.kai ?? {}), enabled: true, botId: bot.id, botVersion: KAI_BOT_VERSION, status: 'scheduled', joinAt: when, error: null,
    paused: false, pauses: [], conversationStartedAt: null, conversationStartedRel: null,
  };
  await updateDevMeeting(tenant, meeting.id, { kai });
  return kai;
}

export async function unscheduleKai(tenant, meeting, { keepEnabled = false } = {}) {
  if (meeting?.kai?.botId && !['done', 'processing'].includes(meeting.kai.status)) await cancelBot(meeting.kai.botId);
  if (!keepEnabled && meeting?.calendarEventId) {
    try { await setKaiBotAttendee(meeting.calendarEventId, false); } catch (err) { console.error('[kai-bot] sacar cuenta del bot:', err.message); }
  }
  if (meeting?.id) {
    await updateDevMeeting(tenant, meeting.id, { kai: { ...(meeting.kai ?? {}), enabled: keepEnabled, botId: keepEnabled ? meeting.kai?.botId : null, status: keepEnabled ? meeting.kai?.status : null } });
  }
}

// Bots agendados con una configuración vieja (botVersion < KAI_BOT_VERSION): se cancelan y se crean
// de nuevo a la misma hora. Se llama al abrir Reuniones y desde el cron diario; como mucho una vez
// cada 10 min por tenant. Los que entran en menos de 3 min no se tocan.
export async function upgradeScheduledBots(tenant) {
  if (!process.env.RECALL_API_KEY) return [];
  const lock = await kv.set(`kainext:${tenant}:bot-upgrade-lock`, Date.now(), { nx: true, ex: 600 });
  if (!lock) return [];
  const { listDevMeetings } = await import('@/lib/kaiNext/devMeetings');
  const soon = Date.now() + 3 * 60 * 1000;
  const done = [];
  for (const m of await listDevMeetings(tenant)) {
    const k = m.kai;
    if (!k?.enabled || !k.botId || k.status !== 'scheduled' || (k.botVersion ?? 1) >= KAI_BOT_VERSION) continue;
    if (!(new Date(k.joinAt).getTime() > soon)) continue;
    try {
      // Primero el bot nuevo y después se cancela el viejo: si algo falla, la reunión nunca queda
      // sin bot.
      const kai = await scheduleKai(tenant, m, { joinAt: k.joinAt });
      await cancelBot(k.botId).catch((err) => console.error(`[kai-bot] cancelar bot viejo ${k.botId}:`, err.message));
      done.push({ meetingId: m.id, title: m.title, from: k.botId, to: kai.botId });
    } catch (err) {
      console.error(`[kai-bot] actualizar bot ${tenant}/${m.id}:`, err.message);
    }
  }
  if (done.length) console.log(`[kai-bot] ${tenant}: ${done.length} bots actualizados a v${KAI_BOT_VERSION}`);
  return done;
}

// Reagendar: el bot viejo se cancela y se programa uno nuevo para el nuevo horario.
export async function rescheduleKai(tenant, meeting) {
  if (!meeting?.kai?.enabled) return null;
  await unscheduleKai(tenant, meeting, { keepEnabled: true });
  return scheduleKai(tenant, await getDevMeeting(tenant, meeting.id));
}

export async function lookupBot(botId) {
  return kv.get(botKey(botId));
}

// Quién está en la llamada (avisos en vivo de Recall, ver /api/webhooks/recall/participants).
// Mientras hay una sola persona, Kai muestra "Esperando que empiece la reunión"; cuando se suma la
// segunda, cambia a "Tomando notas" y guarda ese segundo de la grabación: el análisis ignora lo
// que se habló antes (la espera). Si nunca llega el aviso, todo sigue como antes.
const peopleKey = (botId) => `kainext:recall-bot:${botId}:people`;
const startedKey = (botId) => `kainext:recall-bot:${botId}:started`;

export async function handleParticipantEvent(botId, event, participant, timestamp) {
  const ref = await lookupBot(botId);
  if (!ref?.tenant || !ref?.meetingId || participant?.id == null) return;
  // El propio bot puede aparecer como participante: no cuenta.
  if (ref.botName && participant.name === ref.botName) return;
  const key = peopleKey(botId);
  if (event === 'participant_events.leave') { await kv.srem(key, String(participant.id)); return; }
  if (event !== 'participant_events.join') return;
  await kv.sadd(key, String(participant.id));
  await kv.expire(key, 60 * 60 * 24);
  if ((await kv.scard(key)) < 2) return;
  // Solo la primera vez que se llega a dos personas.
  const first = await kv.set(startedKey(botId), timestamp?.relative ?? 0, { nx: true, ex: 60 * 60 * 24 * 60 });
  if (!first) return;
  // En pausa la cámara se queda en "No está grabando"; al retomar se pone la de notas.
  const image = !(await kv.get(pausedKey(botId))) && await kaiCameraImage('notes');
  if (image) await outputVideo(botId, image).catch((err) => console.error('[kai-bot] cámara:', err.message));
  const meeting = await getDevMeeting(ref.tenant, ref.meetingId);
  if (meeting?.kai?.botId === botId) {
    await updateDevMeeting(ref.tenant, ref.meetingId, {
      kai: { ...meeting.kai, conversationStartedAt: timestamp?.absolute ?? new Date().toISOString(), conversationStartedRel: timestamp?.relative ?? null },
    });
  }
}

// Comandos en el chat de la reunión: #KaiStop pausa la grabación (audio, video y transcripción) y
// #KaiActivate la retoma. Cualquiera en la llamada puede usarlos; Kai confirma en el chat y cambia
// su cámara. Lo dicho en pausa no queda grabado ni entra al resumen. Cada pausa se anota en
// meeting.kai.pauses = [{ from, to, by }].
const pausedKey = (botId) => `kainext:recall-bot:${botId}:paused`;
const STOP_CMD = /#\s*kai\s*(stop|pausa|pause)\b/i;
const START_CMD = /#\s*kai\s*(activate|activar|start|graba|resume)\b/i;
// Los mensajes del propio Kai (bienvenida y confirmaciones) también llegan como chat y nombran los
// comandos: se ignoran por nombre y, por si el nombre no calza, por cómo empiezan.
const OWN_MSG = /^(hola, soy kai|kai pausó|kai dejó|kai retomó|kai volvió|kai ya)/i;

export async function handleChatMessage(botId, participant, text, timestamp) {
  const msg = String(text ?? '').trim();
  if (!msg || OWN_MSG.test(msg)) return;
  const wantsStop = STOP_CMD.test(msg);
  const wantsStart = !wantsStop && START_CMD.test(msg);
  if (!wantsStop && !wantsStart) return;
  const ref = await lookupBot(botId);
  if (!ref?.tenant || !ref?.meetingId) return;
  if (ref.botName && participant?.name === ref.botName) return;
  const who = participant?.name || 'alguien';
  const at = timestamp?.absolute ?? new Date().toISOString();
  const say = (m) => sendChatMessage(botId, m).catch((err) => console.error('[kai-bot] chat:', err.message));
  const paused = !!(await kv.get(pausedKey(botId)));
  // La imagen de la cámara: Recall la cambia solo al pasar de grabando a no grabando (y al revés),
  // y ese cambio puede llegar justo después del nuestro. Se pone ahora y de nuevo a los 3 s.
  const camera = async (kind) => {
    const image = await kaiCameraImage(kind);
    if (!image) return;
    const send = () => outputVideo(botId, image).catch((err) => console.error('[kai-bot] cámara:', err.message));
    await send();
    await new Promise((r) => setTimeout(r, 3000));
    await send();
  };

  if (wantsStop) {
    if (paused) return say('Kai ya no está grabando. Escribe #KaiActivate para que vuelva a grabar.');
    await pauseRecording(botId);
    await kv.set(pausedKey(botId), at, { ex: 60 * 60 * 24 });
    await say(`Kai dejó de grabar (lo pidió ${who}). Lo que se diga ahora no queda grabado ni entra al resumen. Escribe #KaiActivate para que vuelva a grabar.`);
    await camera('paused');
  } else {
    if (!paused) return say('Kai ya está grabando. Escribe #KaiStop si quieres pausar.');
    await resumeRecording(botId);
    await kv.del(pausedKey(botId));
    await say(`Kai volvió a grabar (lo pidió ${who}).`);
    // Si todavía no llegó la segunda persona, vuelve a la imagen de espera.
    await camera((await kv.get(startedKey(botId))) != null ? 'notes' : 'waiting');
  }

  const meeting = await getDevMeeting(ref.tenant, ref.meetingId);
  if (meeting?.kai?.botId !== botId) return;
  const pauses = [...(meeting.kai.pauses ?? [])];
  if (wantsStop) pauses.push({ from: at, to: null, by: who });
  else if (pauses.length && !pauses[pauses.length - 1].to) pauses[pauses.length - 1] = { ...pauses[pauses.length - 1], to: at, resumedBy: who };
  await updateDevMeeting(ref.tenant, ref.meetingId, {
    kai: {
      ...meeting.kai, pauses, paused: wantsStop,
      status: ['call_ended', 'processing', 'done'].includes(meeting.kai.status) ? meeting.kai.status : (wantsStop ? 'paused' : 'in_call_recording'),
    },
  });
}

// Estado intermedio que avisa Recall (entrando, grabando, etc.).
export async function setKaiStatus(tenant, meetingId, botId, status, error = null) {
  const meeting = await getDevMeeting(tenant, meetingId);
  if (!meeting || meeting.kai?.botId !== botId) return;
  if (['processing', 'done'].includes(meeting.kai?.status) && status !== 'done') return;
  // En pausa Recall avisa "en la reunión sin grabar"; se mantiene "No está grabando".
  if (meeting.kai?.paused && status === 'in_call_not_recording') return;
  await updateDevMeeting(tenant, meetingId, { kai: { ...meeting.kai, status, error: error ? friendlySessionError(error) : null, errorDetail: error } });
}

async function copyVideoToDrive(tenant, meeting, videoUrl) {
  const config = await getDriveConfig(tenant);
  if (!config?.folderId || !videoUrl) return null;
  let folderId;
  if (meeting.projectId) {
    const meta = await getProjectMeta(tenant, meeting.projectId);
    folderId = meta ? await ensureProjectSubfolder(tenant, meta, 'reunionesFolderId', 'Reuniones') : null;
  }
  if (!folderId) folderId = await ensureSubfolder(config.folderId, 'Reuniones');
  const res = await fetch(videoUrl);
  if (!res.ok || !res.body) throw new Error(`No se pudo bajar el video (${res.status}).`);
  const day = String(meeting.kai?.joinAt || meeting.start).slice(0, 10);
  return uploadStream(folderId, { name: `${day} · ${meeting.title}.mp4`, mimeType: 'video/mp4', stream: Readable.fromWeb(res.body) });
}

const listHtml = (items) => (items.length
  ? `<ul style="margin:8px 0 0;padding-left:18px;font-size:13px;line-height:1.6;color:#5c5344;">${items.map((i) => `<li>${i}</li>`).join('')}</ul>`
  : '');
const label = (t) => `<p style="font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#8a7c68;margin:14px 0 0;">${t}</p>`;

async function emailSummary(tenant, meeting, analysis, botId = meeting.kai?.botId) {
  const people = new Map();
  for (const a of meeting.attendees ?? []) if (a.email && !isKaiBotEmail(a.email) && a.email !== 'kai@bonsight.co') people.set(a.email.toLowerCase(), a);
  if (meeting.createdByEmail) people.set(meeting.createdByEmail.toLowerCase(), { email: meeting.createdByEmail, name: meeting.createdByName });
  const recipients = [...people.values()].map((a) => ({ id: a.email, email: a.email, name: a.name || a.email, firstName: (a.name || '').split(' ')[0] || '' }));
  const decisions = analysis.decisions.map((d) => `<b>${escapeHtml(d.title)}</b>${d.reason ? ` — ${escapeHtml(d.reason)}` : ''}`);
  const tasks = analysis.tasks.map((t) => `${escapeHtml(t.task)}${t.owner ? ` <span style="color:#8a7c68;">· ${escapeHtml(t.owner)}</span>` : ''}${t.deadline ? ` <span style="color:#8a7c68;">· ${escapeHtml(t.deadline)}</span>` : ''}`);
  const bodyHtml = (decisions.length ? label('Decisiones') + listHtml(decisions) : '') + (tasks.length ? label('Tareas acordadas') + listHtml(tasks) : '');
  await sendMilestone(tenant, recipients, {
    subject: `Resumen de la reunión: ${meeting.title}`,
    title: meeting.title,
    body: analysis.summary,
    bodyHtml,
    projectName: meeting.projectName || 'Reunión',
    actionUrl: tenantUrl(tenant, `/grabaciones/${botId ?? ''}`),
    actionLabel: 'Ver en Kai →',
  });
}

// Transcripción → análisis, video al Drive, Historia del proyecto y correo. Lo comparten la sesión
// vigente y las pasadas (ver processPastSession). Devuelve los campos de la sesión ya procesada.
async function analyzeSession(tenant, meeting, botId, media) {
  const startedRel = await kv.get(startedKey(botId));
  // Margen de 5 s por si el saludo de quien entra se cruza con el aviso.
  const fromRelative = typeof startedRel === 'number' && startedRel > 0 ? Math.max(0, startedRel - 5) : null;
  const { text, speakers } = await fetchTranscriptText(media.transcriptUrl, { fromRelative });
  const base = { status: 'done', error: null, processedAt: new Date().toISOString(), recordedAt: media.startedAt };
  // Sin conversación (nadie habló): no es un error. Queda "Listo" sin resumen ni correo.
  if (!text.trim()) {
    return { ...base, transcript: '', speakers: [], analysis: { hasSubstantiveContent: false, summary: '', decisions: [], tasks: [], knowledge: [], contradictions: [], noSpeech: true } };
  }
  const analysis = await analyzeMeetingTranscript(tenant, {
    transcript: text,
    meetingTitle: meeting.title,
    attendees: (meeting.attendees ?? []).map((a) => a.name || a.email),
    product: 'kai-next',
  });
  let drive = null;
  try { drive = await copyVideoToDrive(tenant, { ...meeting, kai: { ...meeting.kai, joinAt: media.startedAt } }, media.videoUrl); } catch (err) { console.error('[kai-bot] video a Drive:', err.message); }
  return {
    ...base,
    analysis: { ...analysis, tasks: analysis.tasks.map((t, i) => ({ ...t, id: `t${i}`, status: 'pending' })) },
    transcript: text.slice(0, 200000), speakers,
    driveFileId: drive?.id ?? null, driveUrl: drive?.webViewLink ?? null,
  };
}

// Historia del proyecto y correo a los invitados, si hubo conversación de fondo.
async function publishSession(tenant, meeting, botId, session) {
  if (!session.analysis?.hasSubstantiveContent) return null;
  if (meeting.projectId) {
    await addEvent(tenant, meeting.projectId, {
      type: 'reunion', actor: 'Kai', title: `Kai resumió la reunión «${meeting.title}»`,
      body: session.analysis.summary, meetingId: meeting.id,
    }, { notify: false }).catch((err) => console.error('[kai-bot] historia:', err.message));
  }
  await emailSummary(tenant, meeting, session.analysis, botId);
  return new Date().toISOString();
}

// ¿Hay grabación pero la transcripción todavía no está? Entonces se espera (no es error): Recall
// avisa con transcript.done. Antes, si llegaba bot.done sin transcripción lista, se marcaba error
// «nadie lo admitió», la reunión semanal se reprogramaba y el aviso posterior se descartaba
// (pasó el 7, 14, 21 y 28 de diciembre en «Revision Avances TI y Desarrollo»).
const transcriptPending = (media) => !media.transcriptUrl && media.transcriptStatus !== 'failed' && !!media.startedAt;
const noRecordingError = (media) => (media.transcriptStatus === 'failed' ? NOT_TRANSCRIBED : NOT_ADMITTED);

// Reintentos automáticos cuando falla el procesamiento de una sesión que sí se grabó (Recall guarda
// la grabación 7 días). Cola en un sorted set (score = cuándo toca); la revisan los webhooks de
// Recall, que llegan todo el día (runDueRetries), y el cron diario de respaldo. Si se agotan, o si
// no hubo grabación, se avisa por correo a quien organizó la reunión. Lo que ve el usuario nunca
// lleva el detalle técnico (queda en errorDetail y en los logs).
const RETRY_DELAYS_MIN = [10, 60, 6 * 60];
const RETRY_QUEUE = 'kainext:kai-retry';
const attemptsKey = (botId) => `kainext:recall-bot:${botId}:attempts`;

async function handleFailure(tenant, meeting, botId, err) {
  const error = friendlySessionError(err.message);
  const fields = { error, errorDetail: err.message === error ? null : err.message, retryAt: null };
  if (!isNoRecording(error)) {
    const attempts = await kv.incr(attemptsKey(botId));
    await kv.expire(attemptsKey(botId), 8 * 24 * 3600);
    if (attempts <= RETRY_DELAYS_MIN.length) {
      const at = Date.now() + RETRY_DELAYS_MIN[attempts - 1] * 60000;
      await kv.zadd(RETRY_QUEUE, { score: at, member: `${tenant}|${meeting.id}|${botId}` });
      return { ...fields, retryAt: new Date(at).toISOString() };
    }
  }
  // Una vez por sesión.
  if (await kv.set(`kainext:recall-bot:${botId}:failmail`, 1, { nx: true, ex: 8 * 24 * 3600 })) {
    await emailFailure(tenant, meeting, botId, error).catch((e) => console.error('[kai-bot] correo de error:', e.message));
  }
  return fields;
}

async function emailFailure(tenant, meeting, botId, error) {
  const to = meeting.createdByEmail;
  if (!to) return;
  const noRecording = isNoRecording(error);
  await sendMilestone(tenant, [{ id: to, email: to, name: meeting.createdByName || to, firstName: (meeting.createdByName || '').split(' ')[0] || '' }], {
    subject: noRecording ? `Kai no pudo grabar la reunión: ${meeting.title}` : `Kai no pudo procesar la reunión: ${meeting.title}`,
    title: meeting.title,
    body: noRecording
      ? `${error} No hay resumen de esta sesión.`
      : `${error} Kai lo intentó varias veces sin éxito. Puedes reintentarlo desde Kai mientras la grabación siga disponible (7 días desde la reunión).`,
    projectName: meeting.projectName || 'Reunión',
    actionUrl: tenantUrl(tenant, `/grabaciones/${botId}`),
    actionLabel: noRecording ? 'Ver en Kai →' : 'Reintentar en Kai →',
  });
}

// Los reintentos que ya tocan. Se saca cada uno de la cola antes de procesarlo (zrem atómico), así
// dos webhooks simultáneos no procesan el mismo.
export async function runDueRetries({ limit = 2 } = {}) {
  const due = await kv.zrange(RETRY_QUEUE, 0, Date.now(), { byScore: true, offset: 0, count: limit });
  for (const member of due ?? []) {
    if (!(await kv.zrem(RETRY_QUEUE, member))) continue;
    const [tenant, meetingId, botId] = String(member).split('|');
    await retryNow(tenant, meetingId, botId);
  }
  return due?.length ?? 0;
}

// Un reintento (automático o el botón «Reintentar»). Mientras corre, la pantalla de la grabación
// muestra «Procesando» (isRetrying) en vez del error.
const retryingKey = (botId) => `kainext:recall-bot:${botId}:retrying`;
export async function retryNow(tenant, meetingId, botId) {
  await kv.set(retryingKey(botId), 1, { ex: 600 });
  try {
    await processKaiRecording(tenant, meetingId, botId, { force: true });
  } catch (err) {
    console.error('[kai-bot] reintento:', err.message);
  } finally {
    await kv.del(retryingKey(botId));
  }
}
export async function markRetrying(botId) {
  await kv.set(retryingKey(botId), 1, { ex: 600 });
}
export async function isRetrying(botId) {
  return !!(await kv.exists(retryingKey(botId)));
}

// bot.done / transcript.done: todo el procesamiento. Idempotente: si ya se procesó ese bot, no hace
// nada (force: true lo rehace, ver «Reintentar» en Grabaciones). Si el bot ya no es el vigente de la
// reunión (una semanal que ya se reprogramó), se procesa como sesión pasada.
export async function processKaiRecording(tenant, meetingId, botId, { force = false } = {}) {
  let meeting = await getDevMeeting(tenant, meetingId);
  if (!meeting) return;
  if (meeting.kai?.botId !== botId) {
    const ref = await lookupBot(botId);
    if (ref?.meetingId !== meetingId) return;
    return processPastSession(tenant, meeting, botId, { force });
  }
  if (!force && ['processing', 'done'].includes(meeting.kai?.status) && meeting.kai?.processedBotId === botId) return;
  // La sesión anterior de una reunión que se repite está por pisarse: que quede archivada.
  const prevBot = meeting.kai?.processedBotId;
  if (prevBot && prevBot !== botId) await archiveIfMissing(tenant, meeting, prevBot).catch((err) => console.error('[kai-bot] archivar anterior:', err.message));
  await updateDevMeeting(tenant, meetingId, { kai: { ...meeting.kai, status: 'processing', processedBotId: botId } });

  let media = null;
  try {
    const bot = await getBot(botId);
    media = recordingMedia(bot);
    // Recall cobra el tiempo en la llamada (sala de espera incluida) haya o no transcripción:
    // se registra apenas el bot salió, una sola vez por bot (ver trackMeetingUsage).
    const callWindow = botCallWindow(bot);
    if (callWindow.completedAt) {
      await trackMeetingUsage({ tenant, botId, meetingId, title: meeting.title, ...callWindow })
        .catch((err) => console.error('[kai-bot] consumo:', err.message));
    }
    if (transcriptPending(media)) {
      // Se espera transcript.done. La semanal igual queda programada para la próxima: cuando llegue
      // la transcripción se procesa como sesión pasada (processPastSession).
      const m0 = await getDevMeeting(tenant, meetingId);
      await updateDevMeeting(tenant, meetingId, { kai: { ...m0.kai, status: 'processing', processedBotId: null, recordedAt: media.startedAt } });
      return finishRecurring(tenant, meetingId);
    }
    if (!media.transcriptUrl) throw new Error(noRecordingError(media));
    const session = { ...(await analyzeSession(tenant, meeting, botId, media)), errorDetail: null, retryAt: null };
    await kv.del(attemptsKey(botId));
    meeting = await getDevMeeting(tenant, meetingId);
    const kai = { ...meeting.kai, ...session };
    await updateDevMeeting(tenant, meetingId, { kai });
    const emailedAt = await publishSession(tenant, meeting, botId, session);
    if (emailedAt) await updateDevMeeting(tenant, meetingId, { kai: { ...kai, emailedAt } });
  } catch (err) {
    console.error(`[kai-bot] ${tenant}/${meetingId}:`, err.message);
    const m = await getDevMeeting(tenant, meetingId);
    const failure = await handleFailure(tenant, m, botId, err);
    // La sesión que falló se archiva sola, con su error y sin análisis (antes se archivaba con el
    // resumen de la sesión anterior, y el panel mostraba ese resumen como si fuera de esta fecha).
    await archiveKaiSession(tenant, { ...m, kai: { ...m.kai, status: 'error', ...failure, analysis: null, analysisLite: null, durationSec: null, transcript: '', speakers: [], driveUrl: null, driveFileId: null, processedAt: new Date().toISOString(), recordedAt: media?.startedAt ?? null, emailedAt: null } }, botId)
      .catch((e) => console.error('[kai-bot] archivar:', e.message));
    // La reunión sigue mostrando la última sesión buena (su processedBotId), si había una.
    await updateDevMeeting(tenant, meetingId, { kai: { ...m.kai, status: 'error', ...failure, processedBotId: m.kai?.analysis && prevBot ? prevBot : botId } });
    return finishRecurring(tenant, meetingId);
  }

  // Copia de esta sesión (lista y detalle en «Grabaciones»), antes de que la próxima la pise.
  await archiveKaiSession(tenant, await getDevMeeting(tenant, meetingId), botId).catch((err) => console.error('[kai-bot] archivar:', err.message));
  await finishRecurring(tenant, meetingId);
}

// Sesión pasada de una reunión que se repite (su bot ya no es el vigente): se procesa sin tocar el
// bot programado para la próxima. Si es la más reciente que se grabó, pasa a ser la que muestra el
// panel de la reunión (y donde se crean sus tareas); si no, queda solo en Grabaciones.
async function processPastSession(tenant, meeting, botId, { force = false } = {}) {
  const archived = await getArchivedSession(tenant, botId);
  if (!force && archived?.status === 'done' && archived.analysis) return;
  const lock = await kv.set(`kainext:recall-bot:${botId}:processing`, 1, { nx: true, ex: 600 });
  if (!lock) return;
  try {
    const media = recordingMedia(await getBot(botId));
    if (transcriptPending(media)) return; // todavía no: llegará transcript.done
    const sessionMeeting = { ...meeting, kai: { ...meeting.kai, ...(archived ?? {}), botId, pauses: archived?.pauses ?? [] } };
    let session;
    try {
      if (!media.transcriptUrl) throw new Error(noRecordingError(media));
      session = { ...(await analyzeSession(tenant, sessionMeeting, botId, media)), errorDetail: null, retryAt: null };
      await kv.del(attemptsKey(botId));
    } catch (err) {
      console.error(`[kai-bot] ${tenant}/${meeting.id} (sesión pasada ${botId}):`, err.message);
      // Sin nada de otra sesión: ni el extracto del análisis, ni la transcripción vigente de la reunión.
      const failure = await handleFailure(tenant, meeting, botId, err);
      session = { status: 'error', ...failure, recordedAt: media.startedAt ?? null, processedAt: new Date().toISOString(), analysis: null, analysisLite: null, transcript: '', speakers: [], driveUrl: null, driveFileId: null, durationSec: null };
    }
    const fresh = await getDevMeeting(tenant, meeting.id);
    // ¿Es la más reciente grabada? Entonces es la vigente del panel (sin tocar el bot programado).
    const newer = session.status === 'done' && (!fresh.kai?.recordedAt || Date.parse(session.recordedAt) >= Date.parse(fresh.kai.recordedAt) || fresh.kai?.processedBotId === botId);
    const history = (fresh.kai?.history ?? []).map((h) => (h.botId === botId
      ? { ...h, status: session.status, processedAt: session.processedAt ?? h.processedAt, summary: session.analysis?.summary ?? h.summary ?? null, driveUrl: session.driveUrl ?? h.driveUrl ?? null, error: session.error ?? null }
      : h));
    const keep = { botId: fresh.kai?.botId, status: fresh.kai?.status, joinAt: fresh.kai?.joinAt, enabled: fresh.kai?.enabled, botVersion: fresh.kai?.botVersion, paused: fresh.kai?.paused, pauses: fresh.kai?.pauses };
    if (newer) {
      await updateDevMeeting(tenant, meeting.id, { kai: { ...fresh.kai, ...session, ...keep, processedBotId: botId, history, emailedAt: null } });
    } else {
      await updateDevMeeting(tenant, meeting.id, { kai: { ...fresh.kai, history } });
    }
    const emailedAt = session.status === 'done' ? await publishSession(tenant, fresh, botId, session) : null;
    if (newer && emailedAt) {
      const m2 = await getDevMeeting(tenant, meeting.id);
      await updateDevMeeting(tenant, meeting.id, { kai: { ...m2.kai, emailedAt } });
    }
    // Copia en Grabaciones con los datos de ESTA sesión.
    await archiveKaiSession(tenant, { ...fresh, kai: { ...sessionMeeting.kai, ...session, emailedAt: emailedAt ?? null } }, botId)
      .catch((err) => console.error('[kai-bot] archivar:', err.message));
  } finally {
    await kv.del(`kainext:recall-bot:${botId}:processing`);
  }
}

// Reunión que se repite: Kai queda programado para la próxima.
async function finishRecurring(tenant, meetingId) {
  const fresh = await getDevMeeting(tenant, meetingId);
  if (fresh?.recurrence && fresh.kai?.enabled) {
    // La próxima es después de la sesión que acaba de terminar, no después de «ahora»: si una
    // reunión empezó antes de hora y se procesó antes de su hora de inicio, «ahora» todavía caía
    // antes de esa misma sesión y se mandaba otro bot a una reunión ya terminada (pasó el 10/12).
    const sessionAt = Date.parse(fresh.kai.joinAt || '') || 0;
    const next = nextOccurrence(fresh, new Date(Math.max(Date.now(), sessionAt + 60 * 60 * 1000)));
    if (next) {
      try { await scheduleKai(tenant, { ...fresh, kai: { ...fresh.kai, history: [...(fresh.kai.history ?? []), summaryForHistory(fresh.kai)] } }, { joinAt: next }); } catch (err) { console.error('[kai-bot] próxima:', err.message); }
    }
  }
}

// Al reprogramar una reunión repetida, lo de la sesión anterior queda en `history`.
function summaryForHistory(kai) {
  return { botId: kai.botId, status: kai.status, processedAt: kai.processedAt, summary: kai.analysis?.summary ?? null, driveUrl: kai.driveUrl ?? null, error: kai.error ?? null };
}
