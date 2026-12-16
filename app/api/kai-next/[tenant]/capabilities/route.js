import { isAuthorizedForTenant, getCurrentKaiNextAccess } from '@/lib/kaiNext/auth';
import { getCurrentTenantUser } from '@/lib/kai/tenantAuth';
import { getCurrentTeamUser } from '@/lib/team/auth';
import { getSidebarPrefs, prefsOwner } from '@/lib/kaiNext/sidebarPrefs';

// Rollout por PERSONA, no por tenant (ver lib/kaiNext/capabilities.js) — la config real vive en
// access.kaiNextSections/kaiNextCapabilities de cada tenant-user (se edita desde su fila en
// Equipo, no acá). Este endpoint solo resuelve y devuelve el acceso de QUIEN está pidiéndolo
// ahora mismo — se usa para decidir qué mostrar en la UI (nav, tiles, tools disponibles).
// También trae las preferencias del sidebar (fijados y grupos plegados, ver sidebarPrefs.js): el
// sidebar ya llama esto al cargar, así no suma otra consulta.
export async function GET(req, { params }) {
  const { tenant } = await params;
  if (!(await isAuthorizedForTenant(tenant))) {
    return Response.json({ error: 'No autorizado.' }, { status: 401 });
  }
  const [access, tenantUser, teamUser] = await Promise.all([getCurrentKaiNextAccess(tenant), getCurrentTenantUser(tenant), getCurrentTeamUser()]);
  const owner = prefsOwner({ tenantUserId: tenantUser?.id, teamUserId: tenantUser ? null : teamUser?.id });
  const sidebar = await getSidebarPrefs(tenant, owner).catch(() => ({ pins: {}, collapsed: {} }));
  // isAdmin decide si el menú muestra Admin (el equipo de Bonsight lo ve siempre por isTeamUser).
  return Response.json({ access, isAdmin: !!tenantUser?.access?.isAdmin, sidebar });
}
