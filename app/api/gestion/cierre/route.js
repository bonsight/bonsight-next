import { apiUsuario } from '@/lib/gestion/auth';
import { marcarPaso, cerrarMes } from '@/lib/gestion/cierre';

// Body: { mes: 'YYYY-MM', accion: 'marcar' | 'cerrar', paso?, ok? }
export async function POST(req) {
  const { usuario, error } = await apiUsuario();
  if (error) return error;
  let b;
  try { b = await req.json(); } catch { return Response.json({ error: 'Body inválido.' }, { status: 400 }); }
  if (!/^\d{4}-\d{2}$/.test(b.mes ?? '')) return Response.json({ error: 'Mes inválido.' }, { status: 400 });
  try {
    if (b.accion === 'marcar') await marcarPaso(b.mes, b.paso, b.ok, usuario);
    else if (b.accion === 'cerrar') await cerrarMes(b.mes, usuario);
    else return Response.json({ error: 'Acción inválida.' }, { status: 400 });
    return Response.json({ ok: true });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
