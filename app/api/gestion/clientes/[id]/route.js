import { apiUsuario } from '@/lib/gestion/auth';
import { actualizarCliente } from '@/lib/gestion/consultas';

// Edita los datos propios de Gestión del cliente (los de Wave —razón social, id— no se tocan).
export async function PATCH(req, { params }) {
  const { usuario, error } = await apiUsuario();
  if (error) return error;
  const { id } = await params;
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'Body inválido.' }, { status: 400 }); }
  try {
    return Response.json({ ok: true, cambios: await actualizarCliente(Number(id), body, usuario.id) });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
