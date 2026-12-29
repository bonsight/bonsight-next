import { sendAllOverdueDigests } from '@/lib/kaiNext/overdueDigest';
import { upgradeScheduledBots, runDueRetries } from '@/lib/kaiNext/meetingBot';
import { listTenantSlugs } from '@/lib/kai/tenants';

// Cron diario de Vercel (vercel.json): resumen de tareas vencidas y que vencen hoy, por persona.
// Vercel manda `Authorization: Bearer $CRON_SECRET` cuando esa variable existe en el proyecto;
// sin ella, solo se acepta el user-agent del cron de Vercel. Igual es inofensivo dispararlo dos
// veces: cada tenant se envía una sola vez por día (ver lib/kaiNext/overdueDigest.js).
export const maxDuration = 300;

export async function GET(req) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get('authorization');
  const fromVercelCron = (req.headers.get('user-agent') || '').startsWith('vercel-cron');
  if (secret ? auth !== `Bearer ${secret}` : !fromVercelCron) {
    return Response.json({ error: 'No autorizado.' }, { status: 401 });
  }
  const results = await sendAllOverdueDigests();
  // De paso, bots de Kai agendados con configuración vieja (ver upgradeScheduledBots).
  const bots = {};
  for (const slug of await listTenantSlugs().catch(() => [])) {
    bots[slug] = (await upgradeScheduledBots(slug).catch(() => [])).length;
  }
  // Respaldo de los reintentos de sesiones de Kai, por si no llegó ningún webhook de Recall.
  const retries = await runDueRetries({ limit: 3 }).catch(() => 0);
  return Response.json({ ok: true, results, bots, retries });
}
