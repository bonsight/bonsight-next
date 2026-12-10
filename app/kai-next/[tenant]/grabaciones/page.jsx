import { redirect, notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { getTenantMeta } from '@/lib/kai/tenants';
import { getCurrentTeamUser } from '@/lib/team/auth';
import { getCurrentTenantUser } from '@/lib/kai/tenantAuth';
import { getCurrentKaiNextIdentity } from '@/lib/kaiNext/auth';
import { isSectionAllowed, accessFromUsers } from '@/lib/kaiNext/capabilities';
import { resolveProjectAccessLevel } from '@/lib/kaiNext/projects';
import { kaiNextBasePath } from '@/lib/kaiNext/paths';
import { listKaiSessions } from '@/lib/kaiNext/kaiSessions';
import KaiNextGrabaciones from '../KaiNextGrabaciones';

export async function generateMetadata({ params }) {
  const { tenant } = await params;
  const meta = await getTenantMeta(tenant);
  return { title: meta ? `Grabaciones · ${meta.name}` : 'Grabaciones', robots: { index: false, follow: false } };
}

// Las reuniones a las que Kai se sumó (ver lib/kaiNext/kaiSessions.js). Mismo permiso que Reuniones.
export default async function KaiNextGrabacionesPage({ params }) {
  const { tenant } = await params;
  const meta = await getTenantMeta(tenant);
  if (!meta) notFound();
  const basePath = kaiNextBasePath((await headers()).get('host') ?? '');

  const [rawTeamUser, tenantUser] = await Promise.all([getCurrentTeamUser(), getCurrentTenantUser(tenant)]);
  const teamUser = tenantUser ? null : rawTeamUser;
  if (!teamUser && !(tenantUser?.access?.kaiNext)) redirect(`${basePath}/${tenant}`);
  if (!isSectionAllowed(accessFromUsers(teamUser, tenantUser), 'reuniones')) redirect(`${basePath}/${tenant}`);

  const [sessions, identity] = await Promise.all([listKaiSessions(tenant), getCurrentKaiNextIdentity(tenant)]);

  return (
    <KaiNextGrabaciones
      tenant={tenant}
      tenantName={meta.name}
      basePath={basePath}
      userName={teamUser?.name ?? teamUser?.username ?? tenantUser?.name ?? 'Equipo Bonsight'}
      userHandle={teamUser?.username ?? tenantUser?.email ?? ''}
      isTeamUser={!!teamUser}
      canJoin={resolveProjectAccessLevel(identity).isSupervisorLevel}
      initialSessions={sessions}
    />
  );
}
