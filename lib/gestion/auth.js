import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createHash, randomBytes } from 'node:crypto';
import { query } from './db.js';
import { signSessionToken, verifySessionToken } from './shared/crypto.js';
import { sendEmail } from './shared/email.js';

// Sesión de Gestión: cookie httpOnly firmada con GESTION_SESSION_SECRET, payload "uid:vence".
// Entrada por enlace mágico al correo (15 min, un solo uso). Solo usuarios activos con rol activo.
const COOKIE = 'gestion_session';
const DIAS = 30;
const secret = () => process.env.GESTION_SESSION_SECRET;
const sha = (s) => createHash('sha256').update(s).digest('hex');

// Base de las rutas: en gestion.bonsight.co el proxy antepone /gestion; en local se navega con él.
export async function gBase() {
  const host = (await headers()).get('host') || '';
  return host.startsWith('gestion.') ? '' : '/gestion';
}

export async function getUsuario() {
  const token = (await cookies()).get(COOKIE)?.value;
  const payload = verifySessionToken(token, secret());
  if (!payload) return null;
  const [uid, vence] = payload.split(':');
  if (!uid || Number(vence) < Date.now()) return null;
  const { rows } = await query(
    `SELECT u.id, u.email, u.nombre, u.rol_id, r.nombre AS rol FROM usuarios u JOIN roles r ON r.id = u.rol_id
     WHERE u.id = $1 AND u.activo AND r.activo`, [uid],
  );
  return rows[0] ?? null;
}

export async function requireUsuario() {
  const u = await getUsuario();
  if (!u) redirect(`${await gBase()}/entrar`);
  return u;
}

// Para rutas de API: devuelve el usuario o una Response 401/403 lista para retornar.
export async function apiUsuario({ roles = ['founder'] } = {}) {
  const u = await getUsuario();
  if (!u) return { error: Response.json({ error: 'No autorizado.' }, { status: 401 }) };
  if (!roles.includes(u.rol_id)) return { error: Response.json({ error: 'Tu rol no puede hacer esto.' }, { status: 403 }) };
  return { usuario: u };
}

// Envía el enlace de acceso. Responde igual exista o no la cuenta (no revela quién tiene acceso).
export async function enviarEnlace(email, origin) {
  const { rows } = await query('SELECT id, nombre FROM usuarios WHERE lower(email) = lower($1) AND activo', [String(email).trim()]);
  const u = rows[0];
  if (!u) return;
  const token = randomBytes(24).toString('base64url');
  await query("UPDATE usuarios SET reset_token = $2, reset_expira = now() + interval '15 minutes' WHERE id = $1", [u.id, sha(token)]);
  const url = `${origin}${await gBase()}/acceso?t=${token}`;
  await sendEmail({
    to: email,
    subject: 'Tu enlace para entrar a Kai Gestión',
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;color:#0B1020;line-height:1.5">
      <p>Hola ${u.nombre.split(' ')[0]}:</p>
      <p>Este es tu enlace para entrar a Kai Gestión. Vale por 15 minutos y sirve una sola vez.</p>
      <p><a href="${url}" style="display:inline-block;background:#085041;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Entrar a Kai Gestión</a></p>
      <p style="color:#5B6472;font-size:13px">Si no lo pediste, ignora este correo.</p></div>`,
  });
}

export async function consumirEnlace(token) {
  if (!token) return null;
  const { rows } = await query(
    `UPDATE usuarios SET reset_token = NULL, reset_expira = NULL, ultimo_acceso = now()
     WHERE reset_token = $1 AND reset_expira > now() AND activo RETURNING id`, [sha(token)],
  );
  return rows[0]?.id ?? null;
}

export function cookieSesion(uid) {
  const vence = Date.now() + DIAS * 86400000;
  return {
    name: COOKIE,
    value: signSessionToken(`${uid}:${vence}`, secret()),
    options: { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: DIAS * 86400 },
  };
}

export const COOKIE_SESION = COOKIE;
