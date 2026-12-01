import { apiUsuario } from '@/lib/gestion/auth';
import { clasificar } from '@/lib/gestion/consultas';

// Confirmar sugerencias o asignar categoría a varios movimientos (bandeja «Por clasificar»).
// Body: { ids: number[], categoriaId?: string, usarSugerida?: boolean }
export async function POST(req) {
  const { usuario, error } = await apiUsuario();
  if (error) return error;
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: 'Body inválido.' }, { status: 400 }); }
  if (!body.usarSugerida && !body.categoriaId) return Response.json({ error: 'Falta la categoría.' }, { status: 400 });
  const r = await clasificar({ ids: body.ids, categoriaId: body.categoriaId ?? null, usarSugerida: !!body.usarSugerida, usuarioId: usuario.id });
  return Response.json(r);
}
