import { gBase } from '@/lib/gestion/auth';
import { estadoCierre } from '@/lib/gestion/cierre';
import { mesesConDatos } from '@/lib/gestion/consultas';
import { mesLargo, mesActual } from '@/lib/gestion/formato';
import { query } from '@/lib/gestion/db';
import Checklist from './Checklist';

export const metadata = { title: 'Cierre mensual — Kai Gestión' };

export default async function Cierre({ searchParams }) {
  const sp = await searchParams;
  const base = await gBase();
  const meses = [...new Set([mesActual(), ...(await mesesConDatos())])].filter((m) => m >= '2026-01').sort().reverse();
  const mes = meses.includes(sp?.mes) ? sp.mes : meses[0];
  const e = await estadoCierre(mes);
  const periodos = Object.fromEntries((await query('SELECT mes, estado FROM periodos')).rows.map((p) => [p.mes, p.estado]));

  return (
    <>
      <header className="gx-head">
        <div>
          <div className="gx-muted">Finanzas</div>
          <h1>Cierre de {mesLargo(mes)}</h1>
          <p className="gx-lead">Seis pasos para dar el mes por bueno. Al cerrarlo queda bloqueado: lo que haya que corregir después entra como ajuste en el mes abierto.</p>
        </div>
        <form className="gx-head-actions" action={`${base}/cierre`}>
          <label className="gx-sr" htmlFor="mes">Mes</label>
          <select id="mes" name="mes" defaultValue={mes} className="gx-select">
            {meses.map((m) => <option key={m} value={m}>{mesLargo(m)}{periodos[m] === 'cerrado' ? ' · cerrado' : ''}</option>)}
          </select>
          <button type="submit" className="gx-btn">Ver</button>
          <a className="gx-btn" href={`/api/gestion/exportar?mes=${mes}`}>Exportar CSV</a>
        </form>
      </header>
      <Checklist estado={e} base={base} />
    </>
  );
}
