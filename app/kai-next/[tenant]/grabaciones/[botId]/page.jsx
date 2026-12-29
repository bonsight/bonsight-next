import { redirect, notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { getTenantMeta } from '@/lib/kai/tenants';
import { getCurrentTeamUser } from '@/lib/team/auth';
import { getCurrentTenantUser } from '@/lib/kai/tenantAuth';
import { getCurrentKaiNextIdentity } from '@/lib/kaiNext/auth';
import { isSectionAllowed, accessFromUsers } from '@/lib/kaiNext/capabilities';
import { resolveProjectAccessLevel } from '@/lib/kaiNext/projects';
import { kaiNextBasePath } from '@/lib/kaiNext/paths';
import { getKaiSession } from '@/lib/kaiNext/kaiSessions';
import { isRetrying } from '@/lib/kaiNext/meetingBot';
import KaiNextGrabacion from '../../KaiNextGrabacion';

export async function generateMetadata({ params }) {
  const { tenant, botId } = await params;
  const found = /^[A-Za-z0-9-]{8,64}$/.test(botId) ? await getKaiSession(tenant, botId).catch(() => null) : null;
  return { title: found ? `${found.session.title} · Grabaciones` : 'Grabación', robots: { index: false, follow: false } };
}

// Detalle de una grabación de Kai: resumen, decisiones, tareas, conocimiento, transcripción y pausas.
export default async function KaiNextGrabacionPage({ params }) {
  const { tenant, botId } = await params;
  const meta = await getTenantMeta(tenant);
  if (!meta) notFound();
  const basePath = kaiNextBasePath((await headers()).get('host') ?? '');

  const [rawTeamUser, tenantUser] = await Promise.all([getCurrentTeamUser(), getCurrentTenantUser(tenant)]);
  const teamUser = tenantUser ? null : rawTeamUser;
  if (!teamUser && !(tenantUser?.access?.kaiNext)) redirect(`${basePath}/${tenant}`);
  if (!isSectionAllowed(accessFromUsers(teamUser, tenantUser), 'reuniones')) redirect(`${basePath}/${tenant}`);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(botId)) notFound();

  const [found, identity, retrying] = await Promise.all([getKaiSession(tenant, botId), getCurrentKaiNextIdentity(tenant), isRetrying(botId).catch(() => false)]);
  if (!found) notFound();
  // Mismo criterio que las acciones de /dev-meetings/{id}: quien organizó o un Supervisor.
  const isOwner = !!identity.personEmail && identity.personEmail === found.meeting?.createdByEmail;
  const canAct = isOwner || resolveProjectAccessLevel(identity).isSupervisorLevel;
  const canManage = found.editable && canAct;

  return (
    <KaiNextGrabacion
      tenant={tenant}
      tenantName={meta.name}
      basePath={basePath}
      userName={teamUser?.name ?? teamUser?.username ?? tenantUser?.name ?? 'Equipo Bonsight'}
      userHandle={teamUser?.username ?? tenantUser?.email ?? ''}
      userEmail={teamUser?.email ?? tenantUser?.email ?? null}
      isTeamUser={!!teamUser}
      botId={botId}
      initial={{ ...found, retrying, meeting: found.meeting ? { ...found.meeting, kai: found.meeting.kai ? { ...found.meeting.kai, transcript: undefined } : null } : null }}
      canManage={canManage}
      canRetry={canAct && !!found.meeting}
    />
  );
}
