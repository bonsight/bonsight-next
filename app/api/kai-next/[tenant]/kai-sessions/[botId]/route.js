import { isAuthorizedForTenant, getCurrentKaiNextIdentity } from '@/lib/kaiNext/auth';
import { isSectionAllowed } from '@/lib/kaiNext/capabilities';
import { getKaiSession } from '@/lib/kaiNext/kaiSessions';
import { getBot, recordingMedia } from '@/lib/kaiNext/recall';
import { after } from 'next/server';
import { retryNow, isRetrying, markRetrying } from '@/lib/kaiNext/meetingBot';
import { resolveProjectAccessLevel } from '@/lib/kaiNext/projects';

// «Reintentar» corre después de responder (after()): baja la transcripción, la analiza y copia el
// video al Drive. No hace falta dejar la página abierta.
export const maxDuration = 300;

// Detalle de una grabación de Kai. ?recording=1(&t=segundos) abre el video de ESA sesión (en una
// reunión que se repite, el de /dev-meetings/{id}?recording=1 es siempre el de la última).
export async function GET(req, { params }) {
  const { tenant, botId } = await params;
  if (!(await isAuthorizedForTenant(tenant))) return Response.json({ error: 'No autorizado.' }, { status: 401 });
  const identity = await getCurrentKaiNextIdentity(tenant);
  if (!isSectionAllowed(identity.access, 'reuniones')) return Response.json({ error: 'Reuniones no está habilitado para tu usuario.' }, { status: 403 });
  if (!/^[A-Za-z0-9-]{8,64}$/.test(botId)) return Response.json({ error: 'Grabación no encontrada.' }, { status: 404 });

  const found = await getKaiSession(tenant, botId);
  if (!found) return Response.json({ error: 'Grabación no encontrada.' }, { status: 404 });
  const { session, meeting, editable } = found;

  const sp = new URL(req.url).searchParams;
  if (sp.get('recording') === '1') {
    const t = Math.max(0, Math.floor(Number(sp.get('t')) || 0));
    if (session.driveUrl) {
      const u = new URL(session.driveUrl);
      if (t) u.searchParams.set('t', String(t));
      return Response.redirect(u.toString(), 302);
    }
    try {
      const { videoUrl } = recordingMedia(await getBot(botId));
      if (!videoUrl) return Response.json({ error: 'La grabación ya no está disponible.' }, { status: 404 });
      return Response.redirect(t ? `${videoUrl}#t=${t}` : videoUrl, 302);
    } catch (err) {
      console.error('[kai-sessions] grabación:', err.message);
      return Response.json({ error: 'La grabación ya no está disponible.' }, { status: 502 });
    }
  }

  return Response.json({ retrying: await isRetrying(botId), session, meeting: meeting ? { ...meeting, kai: meeting.kai ? { ...meeting.kai, transcript: undefined } : null } : null, editable });
}

// «Reintentar»: vuelve a procesar esta grabación (si Recall todavía la tiene, guarda 7 días). Sirve
// para una sesión con error o que quedó sin resumen. Quien organizó la reunión o un Supervisor.
export async function POST(req, { params }) {
  const { tenant, botId } = await params;
  if (!(await isAuthorizedForTenant(tenant))) return Response.json({ error: 'No autorizado.' }, { status: 401 });
  const identity = await getCurrentKaiNextIdentity(tenant);
  if (!isSectionAllowed(identity.access, 'reuniones')) return Response.json({ error: 'Reuniones no está habilitado para tu usuario.' }, { status: 403 });
  if (!/^[A-Za-z0-9-]{8,64}$/.test(botId)) return Response.json({ error: 'Grabación no encontrada.' }, { status: 404 });
  const found = await getKaiSession(tenant, botId);
  if (!found?.meeting) return Response.json({ error: 'Esta grabación ya no tiene su reunión en Kai.' }, { status: 404 });
  const isOwner = !!identity.personEmail && identity.personEmail === found.meeting.createdByEmail;
  if (!isOwner && !resolveProjectAccessLevel(identity).isSupervisorLevel) {
    return Response.json({ error: 'Solo quien organizó la reunión o un Supervisor puede reintentar.' }, { status: 403 });
  }
  if (await isRetrying(botId)) return Response.json({ ok: true, retrying: true });
  const meetingId = found.meeting.id;
  await markRetrying(botId); // ya, para que la pantalla muestre «Procesando» al recargar
  after(() => retryNow(tenant, meetingId, botId));
  return Response.json({ ok: true, retrying: true }, { status: 202 });
}
