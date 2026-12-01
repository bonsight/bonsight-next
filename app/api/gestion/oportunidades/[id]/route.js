import { apiUsuario } from '@/lib/gestion/auth';
import { actualizarOportunidad } from '@/lib/gestion/consultas';

// Mover de etapa y editar el seguimiento de una oportunidad (auditado).
export async function PATCH(req, { params }) {
  const { usuario, error } = await apiUsuario({ roles: ['founder', 'comercial'] });
  if (error) return error;
  const { id } = await params;
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'Body inválido.' }, { status: 400 }); }
  try {
    return Response.json({ ok: true, cambios: await actualizarOportunidad(Number(id), body, usuario.id) });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
