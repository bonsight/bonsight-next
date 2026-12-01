import { cookies } from 'next/headers';
import { COOKIE_SESION, gBase } from '@/lib/gestion/auth';

export async function POST(req) {
  (await cookies()).delete(COOKIE_SESION);
  const url = new URL(req.url);
  const proto = req.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '');
  return Response.redirect(`${proto}://${req.headers.get('host')}${await gBase()}/entrar`, 303);
}
