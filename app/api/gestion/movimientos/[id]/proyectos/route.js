import { apiUsuario } from '@/lib/gestion/auth';
import { guardarRepartoMovimiento } from '@/lib/gestion/reparto';

// Reparto de un costo entre proyectos. Body: { partes: [{ proyecto_id, monto }] } (centavos USD).
export async function PUT(req, { params }) {
  const { usuario, error } = await apiUsuario();
  if (error) return error;
  const { id } = await params;
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'Body inválido.' }, { status: 400 }); }
  try {
    return Response.json(await guardarRepartoMovimiento(Number(id), body.partes, usuario.id));
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
