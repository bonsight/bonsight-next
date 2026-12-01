import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { enviarEnlace, gBase, getUsuario } from '@/lib/gestion/auth';
import Isotipo from '../Isotipo';

export const metadata = { title: 'Entrar — Kai Gestión' };

export default async function Entrar({ searchParams }) {
  const base = await gBase();
  if (await getUsuario()) redirect(base || '/');
  const sp = await searchParams;

  async function enviar(formData) {
    'use server';
    const h = await headers();
    const origin = `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host')}`;
    try { await enviarEnlace(String(formData.get('email') ?? ''), origin); } catch (err) { console.error('[gestion] enlace:', err.message); }
    redirect(`${await gBase()}/entrar?enviado=1`);
  }

  return (
    <main className="gx-login">
      <div className="gx-login-card">
        <div className="gx-brand"><Isotipo /><div><div className="gx-brand-name">KAI</div><div className="gx-brand-sub">Gestión · Bonsight</div></div></div>
        <h1>Entrar</h1>
        {sp?.enviado
          ? <p className="gx-login-ok">Si ese correo tiene acceso, te llegó un enlace para entrar. Vale por 15 minutos.</p>
          : sp?.error ? <p className="gx-login-err">El enlace venció o ya se usó. Pide uno nuevo.</p> : null}
        <form action={enviar} className="gx-login-form">
          <label htmlFor="email">Correo</label>
          <input id="email" name="email" type="email" required placeholder="nombre@bonsight.co" autoComplete="email" />
          <button type="submit" className="gx-btn gx-btn--primary">Enviarme un enlace</button>
        </form>
      </div>
    </main>
  );
}
