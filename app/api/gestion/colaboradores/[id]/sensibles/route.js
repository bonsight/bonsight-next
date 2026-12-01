import { apiUsuario } from '@/lib/gestion/auth';
import { query, audit } from '@/lib/gestion/db';
import { descifrar } from '@/lib/gestion/cifrado';

// Revelar DNI y datos bancarios: solo Founder, y cada vez queda en auditoría (spec 3.1).
export async function POST(req, { params }) {
  const { usuario, error } = await apiUsuario({ roles: ['founder'] });
  if (error) return error;
  const { id } = await params;
  const row = (await query('SELECT nombre, sensibles_cifrado FROM colaboradores WHERE id = $1', [Number(id)])).rows[0];
  if (!row?.sensibles_cifrado) return Response.json({ error: 'No hay datos guardados.' }, { status: 404 });
  try {
    const datos = descifrar(row.sensibles_cifrado);
    await audit({ query }, { usuarioId: usuario.id, entidad: 'colaborador', entidadId: id, accion: 'revelar', despues: { campos: Object.keys(datos).filter((k) => datos[k]) } });
    return Response.json({ datos });
  } catch (err) {
    console.error('[gestion] descifrar:', err.message);
    return Response.json({ error: 'No se pudieron descifrar (¿falta GESTION_ENCRYPTION_KEY?).' }, { status: 500 });
  }
}
