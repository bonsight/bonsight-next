import { gBase, requireUsuario } from '@/lib/gestion/auth';
import { query } from '@/lib/gestion/db';
import Isotipo from '../Isotipo';
import GestionNav from './GestionNav';
import AdvisorPanel from './AdvisorPanel';

export default async function GestionApp({ children }) {
  const usuario = await requireUsuario();
  const base = await gBase();
  const pendientes = Number((await query("SELECT count(*) AS n FROM movimientos WHERE categoria_id IS NULL AND fuente <> 'wave'")).rows[0].n);
  return (
    <div className="gx-shell">
      <nav className="gx-side" aria-label="Módulos">
        <a className="gx-brand" href={base || '/'}><Isotipo /><div><div className="gx-brand-name">KAI</div><div className="gx-brand-sub">Gestión · Bonsight</div></div></a>
        <GestionNav base={base} pendientes={pendientes} />
        <div className="gx-side-fill" />
        <div className="gx-user">
          <div className="gx-avatar">{usuario.nombre.slice(0, 1)}</div>
          <div className="gx-user-txt"><div className="gx-user-name">{usuario.nombre}</div><div className="gx-muted">{usuario.rol}</div></div>
          <form action={`${base}/salir`} method="post"><button type="submit" className="gx-link-btn">Salir</button></form>
        </div>
      </nav>
      <main className="gx-main">{children}</main>
      <AdvisorPanel />
    </div>
  );
}
