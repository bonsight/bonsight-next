import { apiUsuario } from '@/lib/gestion/auth';
import { syncProyectosKai } from '@/lib/gestion/kaiSync';

// Trae de Kai los proyectos y su equipo (solo lectura sobre Kai).
export async function POST() {
  const { usuario, error } = await apiUsuario();
  if (error) return error;
  try {
    return Response.json(await syncProyectosKai({ usuarioId: usuario.id }));
  } catch (err) {
    console.error('[gestion] kai:', err.message);
    return Response.json({ error: `No se pudo leer Kai: ${err.message}` }, { status: 502 });
  }
}
