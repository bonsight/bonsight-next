import { gBase } from '@/lib/gestion/auth';
import { clientesLista } from '@/lib/gestion/consultas';
import { usd, fechaCorta } from '@/lib/gestion/formato';

export const metadata = { title: 'Clientes — Kai Gestión' };
const ESTADO = { prospecto: ['Prospecto', ''], activo: ['Activo', 'green'], pausado: ['Pausado', 'amber'], perdido: ['Perdido', 'off'], inactivo: ['Inactivo', 'off'] };

export default async function Clientes() {
  const [base, cs] = await Promise.all([gBase(), clientesLista()]);
  return (
    <>
      <header className="gx-head">
        <div><div className="gx-muted">Clientes</div><h1>Clientes</h1><p className="gx-lead">Un maestro único: prospectos, activos, pausados y perdidos. Hoy vienen de Wave; el histórico de Notion se suma al importarlo.</p></div>
      </header>
      <section className="gx-card">
        <div className="gx-table-wrap">
          <table className="gx-table">
            <thead><tr><th>Cliente</th><th>País</th><th>Estado</th><th>Línea</th><th>Última factura</th><th className="gx-r">Facturado</th><th className="gx-r">Por cobrar</th></tr></thead>
            <tbody>
              {cs.map((c) => {
                const e = ESTADO[c.estado] ?? [c.estado, ''];
                return (
                  <tr key={c.id}>
                    <td><a href={`${base}/clientes/${c.id}`}><strong>{c.nombre}</strong></a><div className="gx-small">{c.codigo}{c.grupo ? ` · ${c.grupo}` : ''}</div></td>
                    <td>{c.pais ?? '—'}</td>
                    <td><span className={`gx-tag${e[1] ? ` gx-tag--${e[1]}` : ''}`}>{e[0]}</span></td>
                    <td>{c.linea ?? <span className="gx-muted">Sin definir</span>}</td>
                    <td className="gx-nowrap">{c.ultima ? fechaCorta(c.ultima) : '—'}<div className="gx-small">{c.facturas} facturas</div></td>
                    <td className="gx-r num">{usd(c.facturado)}</td>
                    <td className={`gx-r num ${c.saldo > 0 ? 'gx-neg' : ''}`}>{c.saldo > 0 ? usd(c.saldo) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
