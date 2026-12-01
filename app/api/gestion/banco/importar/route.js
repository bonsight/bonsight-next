import { apiUsuario } from '@/lib/gestion/auth';
import { importarExtractoBofa } from '@/lib/gestion/banco';

export const maxDuration = 120;

// Subida del extracto CSV de Bank of America. FormData: archivo (File), cuenta (nombre exacto).
export async function POST(req) {
  const { usuario, error } = await apiUsuario();
  if (error) return error;
  const form = await req.formData().catch(() => null);
  const archivo = form?.get('archivo');
  const cuenta = String(form?.get('cuenta') ?? '');
  if (!archivo || typeof archivo === 'string') return Response.json({ error: 'Falta el archivo.' }, { status: 400 });
  if (archivo.size > 5 * 1024 * 1024) return Response.json({ error: 'El archivo es demasiado grande (máx. 5 MB).' }, { status: 400 });
  try {
    const r = await importarExtractoBofa({ text: await archivo.text(), cuentaNombre: cuenta, archivo: archivo.name, usuarioId: usuario.id });
    return Response.json(r);
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
