import { notFound } from 'next/navigation';
import { gBase } from '@/lib/gestion/auth';
import { clienteDetalle } from '@/lib/gestion/consultas';
import { usd, num, fechaCorta } from '@/lib/gestion/formato';
import EditarCliente from './EditarCliente';
import { RegistrarActividad } from '../../comercial/Formularios';
import { query } from '@/lib/gestion/db';

export default async function Cliente({ params }) {
  const { id } = await params;
  const d = await clienteDetalle(Number(id));
  if (!d) notFound();
  const base = await gBase();
  const { cliente: c, facturas, cobros, involucrados, lineas } = d;
  const actividades = (await query(`SELECT a.*, u.nombre AS responsable, o.nombre AS oportunidad FROM actividades a LEFT JOIN usuarios u ON u.id = a.responsable_id
    LEFT JOIN oportunidades o ON o.id = a.oportunidad_id WHERE a.cliente_id = $1 ORDER BY a.fecha DESC, a.id DESC LIMIT 30`, [c.id])).rows;
  const facturado = facturas.filter((f) => f.estado !== 'anulada').reduce((s, f) => s + f.monto_usd, 0);
  const cobrado = cobros.reduce((s, m) => s + m.monto_usd, 0);
  const saldo = facturas.reduce((s, f) => s + (['emitida', 'cobrada_parcial'].includes(f.estado) ? f.saldo : 0), 0);

  return (
    <>
      <header className="gx-head">
        <div>
          <div className="gx-muted"><a href={`${base}/clientes`}>Clientes</a> · {c.codigo}{c.pais ? ` · ${c.pais}` : ''}</div>
          <h1>{c.nombre}</h1>
          {c.razon_social && c.razon_social !== c.nombre && <div className="gx-small">Razón social en Wave: {c.razon_social}</div>}
        </div>
      </header>

      <section className="gx-kpis">
        <div className="gx-card"><div className="gx-muted">Facturado total</div><div className="gx-kpi num">{usd(facturado)}</div><div className="gx-small">{facturas.length} facturas</div></div>
        <div className="gx-card"><div className="gx-muted">Cobrado</div><div className="gx-kpi num">{usd(cobrado)}</div><div className="gx-small">{cobros.length} cobros</div></div>
        <div className="gx-card"><div className="gx-muted">Por cobrar</div><div className={`gx-kpi num ${saldo ? 'gx-neg' : ''}`}>{usd(saldo)}</div></div>
        <div className="gx-card"><div className="gx-muted">Primera factura</div><div className="gx-kpi">{facturas.length ? fechaCorta(facturas[facturas.length - 1].fecha_emision) : '—'}</div></div>
      </section>

      <div className="gx-cols">
        <div className="gx-grow gx-stack">
          <section className="gx-card">
            <div className="gx-card-head"><h2>Facturas</h2><span className="gx-muted">Sincronizadas desde Wave</span></div>
            {facturas.length === 0 ? <p className="gx-muted">Sin facturas.</p> : (
              <div className="gx-table-wrap"><table className="gx-table">
                <thead><tr><th>Factura</th><th>Emisión</th><th>Estado</th><th className="gx-r">Monto</th><th className="gx-r">Saldo</th></tr></thead>
                <tbody>{facturas.map((f) => (
                  <tr key={f.id}>
                    <td>{f.archivo_url ? <a href={f.archivo_url} target="_blank" rel="noreferrer">#{f.numero}</a> : `#${f.numero}`}</td>
                    <td className="gx-nowrap">{fechaCorta(f.fecha_emision)}</td>
                    <td>{f.estado === 'cobrada' ? <span className="gx-tag gx-tag--green">Cobrada</span> : <span className="gx-tag gx-tag--red">Por cobrar</span>}</td>
                    <td className="gx-r num">{f.moneda} {num(f.monto, { dec: true })}</td>
                    <td className="gx-r num">{f.saldo > 0 && f.estado !== 'cobrada' ? `${f.moneda} ${num(f.saldo, { dec: true })}` : '—'}</td>
                  </tr>))}
                </tbody>
              </table></div>
            )}
          </section>
          <section className="gx-card">
            <div className="gx-card-head"><h2>Actividad comercial</h2>{c.proximo_seguimiento && <span className="gx-tag gx-tag--amber">Próximo seguimiento {fechaCorta(c.proximo_seguimiento)}</span>}</div>
            <RegistrarActividad clienteId={Number(c.id)} />
            <div className="gx-mt">{actividades.length === 0 ? <p className="gx-muted">Sin actividades.</p> : actividades.map((a) => (
              <div key={a.id} className="gx-row"><span>{a.descripcion}<div className="gx-small">{[a.tipo, a.oportunidad && `oportunidad: ${a.oportunidad}`, a.responsable ?? a.responsable_texto].filter(Boolean).join(' · ')}</div></span><span className="gx-small gx-nowrap">{fechaCorta(a.fecha)}</span></div>
            ))}</div>
          </section>
          <section className="gx-card">
            <div className="gx-card-head"><h2>Cobros</h2></div>
            {cobros.length === 0 ? <p className="gx-muted">Sin cobros registrados.</p> : cobros.map((m) => (
              <div key={m.codigo} className="gx-row"><span>{fechaCorta(m.fecha)} · {m.descripcion}</span><span className="gx-row-end"><strong className="num gx-pos">{usd(m.monto_usd, { dec: true })}</strong>{m.conciliado && <span className="gx-small">Conciliado con el banco</span>}</span></div>
            ))}
          </section>
        </div>
        <div className="gx-side-col gx-stack">
          <EditarCliente cliente={{ id: c.id, nombre: c.nombre, pais: c.pais ?? '', industria: c.industria ?? '', linea_negocio_id: c.linea_negocio_id ?? '', estado: c.estado, grupo: c.grupo ?? '', notas: c.notas ?? '' }} lineas={lineas} />
          <section className="gx-card">
            <div className="gx-card-head"><h2>Involucrados</h2></div>
            {involucrados.length === 0 ? <p className="gx-muted">Todavía no hay contactos. Llegan con el histórico de Notion.</p> : involucrados.map((i) => (
              <div key={i.id} className="gx-row"><span><strong>{i.nombre}</strong>{i.cargo ? <div className="gx-small">{i.cargo}</div> : null}</span>{i.rol_en_decision && <span className="gx-tag">{i.rol_en_decision}</span>}</div>
            ))}
          </section>
        </div>
      </div>
    </>
  );
}
