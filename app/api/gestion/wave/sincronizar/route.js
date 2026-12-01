import { apiUsuario } from '@/lib/gestion/auth';
import { syncWave } from '@/lib/gestion/wave';

export const maxDuration = 300;

// Botón «Sincronizar» de Finanzas: trae de Wave clientes, facturas y pagos (solo lectura).
export async function POST() {
  const { usuario, error } = await apiUsuario();
  if (error) return error;
  try {
    return Response.json(await syncWave({ usuarioId: usuario.id }));
  } catch (err) {
    console.error('[gestion] wave:', err.message);
    return Response.json({ error: `No se pudo sincronizar con Wave: ${err.message}. Puedes reintentar más tarde.` }, { status: 502 });
  }
}
