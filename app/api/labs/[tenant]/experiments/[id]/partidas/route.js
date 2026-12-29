import { isAuthorizedForTenant, getCurrentLabsUser } from '@/lib/labs/auth';
import { getExperimentMeta, addPartida, projectInactiveMessage } from '@/lib/labs/experiments';
import { labsReadOnlyResponse } from '@/lib/labs/readOnly';

// Crear una partida: Director, o Supervisor asignado a este proyecto.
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
    return Response.json({ error: 'Solo el Director o un Supervisor asignado a este proyecto puede crear partidas.' }, { status: 403 });
  }
  const inactiveMsg = projectInactiveMessage(meta);
  if (inactiveMsg) return Response.json({ error: inactiveMsg }, { status: 409 });

  const { etapa, descripcion, cantidad, unidad, precioUnitario, proveedor, comentarios } = await req.json();
  try {
    const partida = await addPartida(tenant, id, { etapa, descripcion, cantidad, unidad, precioUnitario, proveedor, comentarios });
    return Response.json({ ok: true, partida });
  } catch (err) {
    return Response.json({ error: err.message || 'No se pudo crear la partida.' }, { status: 400 });
  }
}
