import { apiUsuario } from '@/lib/gestion/auth';
import { exportarMesCsv } from '@/lib/gestion/cierre';

// GET ?mes=YYYY-MM → CSV de los movimientos del mes (abre en Excel; UTF-8 con BOM).
export async function GET(req) {
  const { error } = await apiUsuario({ roles: ['founder', 'contador'] });
  if (error) return error;
  const mes = new URL(req.url).searchParams.get('mes') ?? '';
  if (!/^\d{4}-\d{2}$/.test(mes)) return Response.json({ error: 'Mes inválido.' }, { status: 400 });
  return new Response(await exportarMesCsv(mes), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="bonsight-movimientos-${mes}.csv"` },
  });
}
