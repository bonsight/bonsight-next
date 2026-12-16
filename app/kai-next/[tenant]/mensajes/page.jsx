import { redirect, notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { getTenantMeta } from '@/lib/kai/tenants';
import { getCurrentTeamUser } from '@/lib/team/auth';
import { getCurrentTenantUser } from '@/lib/kai/tenantAuth';
import { kaiNextBasePath } from '@/lib/kaiNext/paths';
import KaiNextMensajes from '../KaiNextMensajes';

export async function generateMetadata({ params }) {
  const { tenant } = await params;
  const meta = await getTenantMeta(tenant);
  return { title: meta ? `Mensajes · ${meta.name}` : 'Mensajes', robots: { index: false, follow: false } };
}

// Mensajes entre personas del equipo (lib/kaiNext/teamChat.js). Para todo el que entra a Kai Next;
// cada conversación la ven solo sus participantes.
export default async function KaiNextMensajesPage({ params }) {
  const { tenant } = await params;
  const meta = await getTenantMeta(tenant);
  if (!meta) notFound();
  const basePath = kaiNextBasePath((await headers()).get('host') ?? '');
  const [rawTeamUser, tenantUser] = await Promise.all([getCurrentTeamUser(), getCurrentTenantUser(tenant)]);
  const teamUser = tenantUser ? null : rawTeamUser;
  if (!teamUser && !(tenantUser?.access?.kaiNext)) redirect(`${basePath}/${tenant}`);
  return (
    <KaiNextMensajes
      tenant={tenant}
      tenantName={meta.name}
      basePath={basePath}
      userName={teamUser?.name ?? teamUser?.username ?? tenantUser?.name ?? 'Equipo Bonsight'}
      userHandle={teamUser?.username ?? tenantUser?.email ?? ''}
      isTeamUser={!!teamUser}
    />
  );
}
