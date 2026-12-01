import { cookies } from 'next/headers';
import { consumirEnlace, cookieSesion, gBase } from '@/lib/gestion/auth';

// Enlace mágico: valida el token (un uso, 15 min), abre sesión y manda al inicio.
export async function GET(req) {
  const url = new URL(req.url);
  const base = await gBase();
  const host = req.headers.get('host');
  const proto = req.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '');
  const uid = await consumirEnlace(url.searchParams.get('t'));
  if (!uid) return Response.redirect(`${proto}://${host}${base}/entrar?error=1`, 303);
  const c = cookieSesion(uid);
  (await cookies()).set(c.name, c.value, c.options);
  return Response.redirect(`${proto}://${host}${base || '/'}`, 303);
}
