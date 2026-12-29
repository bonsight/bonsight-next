import { isAuthorizedForTenant, getCurrentKaiNextIdentity } from '@/lib/kaiNext/auth';
import { isSectionAllowed } from '@/lib/kaiNext/capabilities';
import { resolveProjectAccessLevel, getProjectMeta } from '@/lib/kaiNext/projects';
import { addDevMeeting, updateDevMeeting, getDevMeeting } from '@/lib/kaiNext/devMeetings';
import { scheduleKai } from '@/lib/kaiNext/meetingBot';
import { listKaiSessions } from '@/lib/kaiNext/kaiSessions';

// «Grabaciones»: las veces que Kai estuvo en una reunión (ver lib/kaiNext/kaiSessions.js).
// Mismo permiso que Reuniones: quien ve el calendario ve las grabaciones.
async function gate(tenant) {
  if (!(await isAuthorizedForTenant(tenant))) return { error: Response.json({ error: 'No autorizado.' }, { status: 401 }) };
  const identity = await getCurrentKaiNextIdentity(tenant);
  if (!isSectionAllowed(identity.access, 'reuniones')) {
    return { error: Response.json({ error: 'Reuniones no está habilitado para tu usuario.' }, { status: 403 }) };
  }
  return { identity };
}

export async function GET(req, { params }) {
  const { tenant } = await params;
  const { error } = await gate(tenant);
  if (error) return error;
  // ?meetingId=: solo las sesiones de esa reunión (el panel de una reunión que se repite busca la
  // grabación de la fecha que se abrió en el calendario).
  const meetingId = new URL(req.url).searchParams.get('meetingId');
  const sessions = await listKaiSessions(tenant);
  return Response.json({ sessions: meetingId ? sessions.filter((s) => s.meetingId === meetingId) : sessions });
}

// Plataformas a las que el bot de Recall sabe entrar.
const MEETING_HOSTS = [/^meet\.google\.com$/, /(^|\.)zoom\.us$/, /^teams\.microsoft\.com$/, /^teams\.live\.com$/, /(^|\.)webex\.com$/];
function parseMeetingUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' || !MEETING_HOSTS.some((re) => re.test(u.hostname))) return null;
  if (u.hostname === 'meet.google.com' && !/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}/.test(u.pathname)) return null;
  return u.toString();
}

// Sumar a Kai a una reunión por su link (Meet, Zoom, Teams, Webex), ahora mismo. Se crea una
// reunión en Kai sin evento de Calendar (fromUrl) para que el procesamiento al terminar
// (resumen, tareas, video al Drive, correo) funcione igual que en las agendadas.
export async function POST(req, { params }) {
  const { tenant } = await params;
  const { error, identity } = await gate(tenant);
  if (error) return error;
  if (!resolveProjectAccessLevel(identity).isSupervisorLevel) {
    return Response.json({ error: 'No tienes permiso para sumar a Kai a reuniones.' }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const meetLink = parseMeetingUrl(body.url);
  if (!meetLink) {
    return Response.json({ error: 'Ese link no parece de una reunión. Pega el link completo de Google Meet, Zoom, Teams o Webex (empieza con https://).' }, { status: 400 });
  }
  let projectId = body.projectId || null;
  let projectName = null;
  if (projectId) {
    const meta = await getProjectMeta(tenant, projectId);
    if (meta) projectName = meta.name; else projectId = null;
  }
  const now = new Date();
  const created = await addDevMeeting(tenant, {
    calendarEventId: null,
    title: String(body.title || '').trim().slice(0, 200) || 'Reunión con Kai',
    tipo: body.tipo === 'cliente' ? 'cliente' : 'equipo',
    start: now.toISOString(),
    end: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
    attendees: [],
    meetLink,
    meetOpen: false,
    projectId, projectName,
    createdBy: identity.personId ?? null,
    createdByName: identity.personName ?? null,
    createdByEmail: identity.personEmail ?? null,
  });
  await updateDevMeeting(tenant, created.id, { fromUrl: true });
  try {
    const kai = await scheduleKai(tenant, await getDevMeeting(tenant, created.id));
    return Response.json({ botId: kai.botId, meetingId: created.id });
  } catch (err) {
    await updateDevMeeting(tenant, created.id, { kai: { enabled: false, status: 'fatal', error: err.message } });
    return Response.json({ error: `Kai no pudo sumarse: ${err.message}` }, { status: 502 });
  }
}
