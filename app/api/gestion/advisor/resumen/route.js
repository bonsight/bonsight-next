import { apiUsuario, gBase } from '@/lib/gestion/auth';
import { query } from '@/lib/gestion/db';
import { preguntarAdvisor } from '@/lib/gestion/advisor';

export const maxDuration = 120;
const TODOS = ['founder', 'comercial', 'lider', 'contador'];

// Lunes de la semana actual (hora de Chile) como YYYY-MM-DD.
function lunes() {
  const hoy = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date()) + 'T12:00:00Z');
  hoy.setUTCDate(hoy.getUTCDate() - ((hoy.getUTCDay() + 6) % 7));
  return hoy.toISOString().slice(0, 10);
}

const PEDIDO = `Prepara mi resumen del lunes para la semana que empieza el {semana}. Dos partes cortas:
1. **La semana pasada:** cobros que entraron, pagos importantes, cambios en el pipeline y actividad comercial (solo lo que veas en los datos).
2. **Esta semana:** seguimientos que tocan o están atrasados, facturas por cobrar, obligaciones y renovaciones próximas, y lo que esté sin clasificar.
Termina con las 3 cosas más importantes para hacer, en orden. Máximo unas 200 palabras, con enlaces al origen.`;

// GET → resumen de esta semana (lo genera si no existe). POST → lo regenera.
async function obtener(usuario, regenerar) {
  const semana = lunes();
  if (!regenerar) {
    const ya = (await query('SELECT texto, creado_en FROM advisor_resumenes WHERE usuario_id = $1 AND semana = $2', [usuario.id, semana])).rows[0];
    if (ya) return { semana, texto: ya.texto, creado_en: ya.creado_en };
  }
  const r = await preguntarAdvisor({ usuario, mensaje: PEDIDO.replace('{semana}', semana), pantalla: 'Dirección (resumen del lunes)', base: await gBase() });
  await query(`INSERT INTO advisor_resumenes (usuario_id, semana, texto) VALUES ($1, $2, $3)
    ON CONFLICT (usuario_id, semana) DO UPDATE SET texto = EXCLUDED.texto, creado_en = now()`, [usuario.id, semana, r.texto]);
  return { semana, texto: r.texto, creado_en: new Date().toISOString() };
}

export async function GET() {
  const { usuario, error } = await apiUsuario({ roles: TODOS });
  if (error) return error;
  try { return Response.json(await obtener(usuario, false)); } catch (err) { console.error('[resumen]', err.message); return Response.json({ error: 'No se pudo preparar el resumen.' }, { status: 502 }); }
}

export async function POST() {
  const { usuario, error } = await apiUsuario({ roles: TODOS });
  if (error) return error;
  try { return Response.json(await obtener(usuario, true)); } catch (err) { console.error('[resumen]', err.message); return Response.json({ error: 'No se pudo preparar el resumen.' }, { status: 502 }); }
}
