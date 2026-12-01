import { NextResponse } from 'next/server';

const locales = ['es', 'en'];
const defaultLocale = 'en';

// Login único de admin (lib/team/auth.js) — la cookie "bonsight_team" es un
// "{userId}.{hmacHex}" firmado con TEAM_SESSION_SECRET, la misma verificación que hace el
// server en getCurrentTeamUser, reimplementada acá con Web Crypto porque el proxy no puede
// importar código que dependa de next/headers.
async function isTeamAuthed(request) {
  const token = request.cookies.get('bonsight_team')?.value;
  if (!token || !process.env.TEAM_SESSION_SECRET) return false;
  const [userId, sigHex] = token.split('.');
  if (!userId || !sigHex || !/^[0-9a-f]+$/.test(sigHex)) return false;
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(process.env.TEAM_SESSION_SECRET || ''),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = new Uint8Array(sigHex.match(/.{2}/g).map((b) => parseInt(b, 16)));
    return await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(userId));
  } catch {
    return false;
  }
}

export async function proxy(request) {
  const host = request.headers.get('host') || '';
  const { pathname } = request.nextUrl;

  // Quiniela vive físicamente en app/labs/quiniela (vista como "proyecto" dentro del espacio
  // Labs) pero su URL pública sigue siendo /quiniela en cualquier host — antes bypaseaba el
  // proxy entero vía el matcher (funcionaba igual sin importar el subdominio); esto reproduce
  // ese mismo comportamiento ahora que necesita una reescritura real.
  if (pathname === '/quiniela' || pathname.startsWith('/quiniela/')) {
    const url = request.nextUrl.clone();
    url.pathname = `/labs${pathname}`;
    return NextResponse.rewrite(url);
  }

  // ── gestion.bonsight.co ───────────────────────────────────
  // Kai Gestión vive en app/gestion; la auth se resuelve en sus layouts (lib/gestion/auth.js).
  if (host.startsWith('gestion.')) {
    const url = request.nextUrl.clone();
    url.pathname = pathname === '/' ? '/gestion' : `/gestion${pathname}`;
    return NextResponse.rewrite(url);
  }

  // ── kai.bonsight.co ───────────────────────────────────────
  if (host.startsWith('kai.')) {
    const url = request.nextUrl.clone();

    // /login (viejo) y /team se sirven como el mismo login único, sin cambiar de dominio —
    // reescritura, no redirect: así funciona igual en cualquier subdominio y en local.
    if (pathname === '/login' || pathname === '/team') {
      url.pathname = '/team';
      return NextResponse.rewrite(url);
    }

    // Raíz pública — landing de Kai Next, sin gate. El login interno de Bonsight se movió acá
    // arriba, explícito en /login y /team (ya no comparte la raíz).
    if (pathname === '/') {
      url.pathname = '/kai-next/landing';
      return NextResponse.rewrite(url);
    }

    // Admin routes — requieren el login único de Bonsight
    if (pathname.startsWith('/admin')) {
      if (!(await isTeamAuthed(request))) {
        url.pathname = '/team';
        return NextResponse.rewrite(url);
      }
      url.pathname = `/kai${pathname}`;
      return NextResponse.rewrite(url);
    }

    // Login genérico de Kai Next (sin tenant en la URL) — resuelve a qué tenant pertenece el
    // email server-side (ver findTenantUserByEmailAnywhere).
    if (pathname === '/entrar') {
      url.pathname = '/kai-next/entrar';
      return NextResponse.rewrite(url);
    }

    // /legacy/* — Kai legacy, movido de la raíz acá cuando Kai Next pasó a ser el default.
    if (pathname === '/legacy' || pathname.startsWith('/legacy/')) {
      url.pathname = `/kai${pathname.slice('/legacy'.length)}`;
      return NextResponse.rewrite(url);
    }

    // Tenant routes (/[slug], /[slug]/*) — Kai Next es el default. Auth por tenant se resuelve a
    // nivel de page (lib/kaiNext/auth.js), no acá.
    url.pathname = `/kai-next${pathname}`;
    return NextResponse.rewrite(url);
  }

  // ── aria.bonsight.co ──────────────────────────────────────
  if (host.startsWith('aria.')) {
    const url = request.nextUrl.clone();

    if (pathname === '/login' || pathname === '/team') {
      url.pathname = '/team';
      return NextResponse.rewrite(url);
    }

    if (pathname === '/' || pathname.startsWith('/admin')) {
      if (!(await isTeamAuthed(request))) {
        url.pathname = '/team';
        return NextResponse.rewrite(url);
      }
      url.pathname = pathname === '/' ? '/aria' : `/aria${pathname}`;
      return NextResponse.rewrite(url);
    }

    url.pathname = `/aria${pathname}`;
    return NextResponse.rewrite(url);
  }

  // ── labs.bonsight.co ───────────────────────────────────────
  if (host.startsWith('labs.')) {
    const url = request.nextUrl.clone();

    if (pathname === '/login' || pathname === '/team') {
      url.pathname = '/team';
      return NextResponse.rewrite(url);
    }

    if (pathname === '/' || pathname.startsWith('/admin')) {
      if (!(await isTeamAuthed(request))) {
        url.pathname = '/team';
        return NextResponse.rewrite(url);
      }
      url.pathname = pathname === '/' ? '/labs' : `/labs${pathname}`;
      return NextResponse.rewrite(url);
    }

    // Tenant routes — per-tenant auth handled at page level
    url.pathname = `/labs${pathname}`;
    return NextResponse.rewrite(url);
  }

  // ── Main site — locale routing ────────────────────────────
  const hasLocale = locales.some(
    (l) => pathname.startsWith(`/${l}/`) || pathname === `/${l}`
  );

  if (hasLocale) {
    const locale = locales.find((l) => pathname.startsWith(`/${l}/`) || pathname === `/${l}`);
    const basePath = pathname.slice(`/${locale}`.length) || '';
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-locale', locale);
    requestHeaders.set('x-pathname', basePath);
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const url = request.nextUrl.clone();
  url.pathname = `/${defaultLocale}${pathname}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!api|aria|kai|labs|gestion|proposals|team|assets|_next/static|_next/image|favicon\\.svg|logo\\.svg|hero_home\\.png|.*\\.ico|sitemap\\.xml|robots\\.txt).*)'],
};
