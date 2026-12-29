import { isAuthorizedForTenant, getCurrentLabsUser } from '@/lib/labs/auth';
import { createTest, getExperimentMeta } from '@/lib/labs/experiments';
import { getUserById } from '@/lib/labs/users';
import { labsReadOnlyResponse } from '@/lib/labs/readOnly';

export async function POST(req, { params }) {
  const { tenant, id } = await params;
  const readOnly = labsReadOnlyResponse(tenant);
  if (readOnly) return readOnly;
  if (!(await isAuthorizedForTenant(tenant))) {
    return Response.json({ error: 'No autorizado.' }, { status: 401 });
  }
  const user = await getCurrentLabsUser(tenant);
  if (!user) return Response.json({ error: 'No autorizado.' }, { status: 401 });

  const meta = await getExperimentMeta(tenant, id);
  if (!meta) return Response.json({ error: 'Experimento no encontrado.' }, { status: 404 });

  const isSupervisorOnProject = user.role === 'Supervisor' && meta.supervisorIds?.includes(user.id);
  if (user.role !== 'Director' && !isSupervisorOnProject) {
    return Response.json({ error: 'Solo el Director o un Supervisor asignado a este proyecto puede crear pruebas.' }, { status: 403 });
  }

  const { name, icon, fields, registradorIds } = await req.json();
  const ids = Array.isArray(registradorIds) ? registradorIds : [];
  const registradores = await Promise.all(ids.map((rid) => getUserById(tenant, rid)));
  const validRegistradorIds = registradores.filter((u) => u?.role === 'Registrador').map((u) => u.id);

  try {
    const test = await createTest(tenant, id, { name, icon, fields, registradorIds: validRegistradorIds });
    return Response.json({ ok: true, test });
  } catch (err) {
    return Response.json({ error: err.message || 'No se pudo crear la prueba.' }, { status: 400 });
  }
}
