import { apiUsuario, gBase } from '@/lib/gestion/auth';
import { query } from '@/lib/gestion/db';
import { preguntarAdvisor } from '@/lib/gestion/advisor';

export const maxDuration = 120;
const HISTORIAL = 20; // mensajes previos (solo texto) que se le pasan al modelo

const TODOS = ['founder', 'comercial', 'lider', 'contador'];

async function conversacionActual(usuarioId, id) {
  if (id) return (await query('SELECT * FROM advisor_conversaciones WHERE id = $1 AND usuario_id = $2', [id, usuarioId])).rows[0] ?? null;
  return (await query('SELECT * FROM advisor_conversaciones WHERE usuario_id = $1 ORDER BY actualizado_en DESC LIMIT 1', [usuarioId])).rows[0] ?? null;
}

// GET → la última conversación del usuario (para reabrir el panel donde quedó).
export async function GET() {
  const { usuario, error } = await apiUsuario({ roles: TODOS });
  if (error) return error;
  const conv = await conversacionActual(usuario.id);
  if (!conv) return Response.json({ conversacionId: null, mensajes: [] });
  const mensajes = (await query(`SELECT m.id, m.rol, m.texto, m.propuestas, m.creado_en FROM advisor_mensajes m WHERE m.conversacion_id = $1 ORDER BY m.id`, [conv.id])).rows;
  const ids = mensajes.flatMap((m) => (m.propuestas ?? []).map((p) => p.id));
  const estados = ids.length ? Object.fromEntries((await query('SELECT id, estado FROM advisor_propuestas WHERE id = ANY($1)', [ids])).rows.map((r) => [r.id, r.estado])) : {};
  return Response.json({ conversacionId: Number(conv.id), mensajes: mensajes.map((m) => ({ ...m, propuestas: (m.propuestas ?? []).map((p) => ({ ...p, estado: estados[p.id] ?? 'pendiente' })) })) });
}

// POST { mensaje, conversacionId?, nueva?, pantalla } → respuesta del Advisor.
export async function POST(req) {
  const { usuario, error } = await apiUsuario({ roles: TODOS });
  if (error) return error;
  let b;
  try { b = await req.json(); } catch { return Response.json({ error: 'Body inválido.' }, { status: 400 }); }
  const mensaje = String(b.mensaje ?? '').trim().slice(0, 4000);
  if (!mensaje) return Response.json({ error: 'Escribe una pregunta.' }, { status: 400 });

  let conv = b.nueva ? null : await conversacionActual(usuario.id, b.conversacionId);
  if (!conv) conv = (await query('INSERT INTO advisor_conversaciones (usuario_id, titulo) VALUES ($1, $2) RETURNING *', [usuario.id, mensaje.slice(0, 80)])).rows[0];
  const historial = (await query(`SELECT rol, texto FROM (SELECT id, rol, texto FROM advisor_mensajes WHERE conversacion_id = $1 ORDER BY id DESC LIMIT $2) t ORDER BY id`, [conv.id, HISTORIAL])).rows;

  try {
    const r = await preguntarAdvisor({ usuario, historial, mensaje, pantalla: String(b.pantalla ?? '').slice(0, 200), base: await gBase() });
    await query('INSERT INTO advisor_mensajes (conversacion_id, rol, texto, pantalla) VALUES ($1, $2, $3, $4)', [conv.id, 'user', mensaje, b.pantalla ?? null]);
    await query('INSERT INTO advisor_mensajes (conversacion_id, rol, texto, propuestas) VALUES ($1, $2, $3, $4)', [conv.id, 'assistant', r.texto || '(sin respuesta)', JSON.stringify(r.propuestas)]);
    await query('UPDATE advisor_conversaciones SET actualizado_en = now() WHERE id = $1', [conv.id]);
    return Response.json({ conversacionId: Number(conv.id), texto: r.texto, propuestas: r.propuestas.map((p) => ({ ...p, estado: 'pendiente' })) });
  } catch (err) {
    console.error('[advisor]', err.message);
    return Response.json({ error: 'Advisor no pudo responder ahora. Intenta de nuevo en un momento.' }, { status: 502 });
  }
}
