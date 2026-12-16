import { isAuthorizedForTenant } from '@/lib/kaiNext/auth';
import { getCurrentTenantUser } from '@/lib/kai/tenantAuth';
import { getCurrentTeamUser } from '@/lib/team/auth';
import { updateSidebarPrefs, prefsOwner } from '@/lib/kaiNext/sidebarPrefs';

// Fijar/desfijar elementos o plegar/desplegar un grupo del sidebar (ver lib/kaiNext/sidebarPrefs.js).
// Body: { group: 'proyectos'|'chats'|'mensajes', pins?: string[], collapsed?: boolean }
export async function POST(req, { params }) {
  const { tenant } = await params;
  if (!(await isAuthorizedForTenant(tenant))) return Response.json({ error: 'No autorizado.' }, { status: 401 });
  const [tenantUser, teamUser] = await Promise.all([getCurrentTenantUser(tenant), getCurrentTeamUser()]);
  const owner = prefsOwner({ tenantUserId: tenantUser?.id, teamUserId: tenantUser ? null : teamUser?.id });
  const body = await req.json().catch(() => ({}));
  try {
    return Response.json({ sidebar: await updateSidebarPrefs(tenant, owner, body) });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
