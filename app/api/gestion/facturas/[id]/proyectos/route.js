import { apiUsuario } from '@/lib/gestion/auth';
import { guardarReparto } from '@/lib/gestion/reparto';

// Reparto confirmado de una factura entre proyectos. Body: { partes: [{ proyecto_id, monto }] }
// (monto en centavos, moneda de la factura; la suma debe ser el total).
export async function PUT(req, { params }) {
  const { usuario, error } = await apiUsuario();
  if (error) return error;
  const { id } = await params;
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'Body inválido.' }, { status: 400 }); }
  try {
    return Response.json(await guardarReparto(Number(id), body.partes, usuario.id));
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
