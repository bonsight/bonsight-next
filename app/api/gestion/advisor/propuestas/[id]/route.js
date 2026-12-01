import { apiUsuario } from '@/lib/gestion/auth';
import { resolverPropuesta } from '@/lib/gestion/advisor';

// Confirmar o descartar una propuesta de Advisor. Body: { accion: 'confirmar' | 'descartar' }
export async function POST(req, { params }) {
  const { usuario, error } = await apiUsuario({ roles: ['founder', 'comercial'] });
  if (error) return error;
  const { id } = await params;
  let b;
  try { b = await req.json(); } catch { return Response.json({ error: 'Body inválido.' }, { status: 400 }); }
  if (!['confirmar', 'descartar'].includes(b.accion)) return Response.json({ error: 'Acción inválida.' }, { status: 400 });
  try {
    return Response.json(await resolverPropuesta({ id, accion: b.accion, usuario }));
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
