import { isAuthorizedForTenant, getCurrentLabsUser } from '@/lib/labs/auth';
import { getExperimentMeta, updatePartida, projectInactiveMessage } from '@/lib/labs/experiments';
import { labsReadOnlyResponse } from '@/lib/labs/readOnly';

// Editar los datos de una partida (etapa, descripción, cantidad, precio, etc.) — NO el
// ejecutado, que ahora se deriva de sus gastos (ver .../gastos). Director, o Supervisor
// asignado a este proyecto.
export async function PATCH(req, { params }) {
  const { tenant, id, partidaId } = await params;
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
    return Response.json({ error: 'Solo el Director o un Supervisor asignado a este proyecto puede editar partidas.' }, { status: 403 });
  }
  const inactiveMsg = projectInactiveMessage(meta);
  if (inactiveMsg) return Response.json({ error: inactiveMsg }, { status: 409 });

  const patch = await req.json();
  try {
    const partida = await updatePartida(tenant, id, partidaId, patch);
    return Response.json({ ok: true, partida });
  } catch (err) {
    return Response.json({ error: err.message || 'No se pudo actualizar la partida.' }, { status: 400 });
  }
}
