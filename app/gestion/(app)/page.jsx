import { gBase } from '@/lib/gestion/auth';
import { resumenMes, cuentasPorCobrar, cajaActual, mesesConDatos, rentabilidadClientes, cajaProyectada, egresoOperativoPromedio } from '@/lib/gestion/consultas';
import ResumenLunes from './ResumenLunes';
import { usd, num, pct, mesLargo, fechaCorta, mesActual } from '@/lib/gestion/formato';

const COLORES = ['#085041', '#3F9461', '#C98A1B', '#A8D7BB', '#5B6472', '#9FDBC8', '#8A5A00', '#2F6F9F'];

export default async function Direccion({ searchParams }) {
  const sp = await searchParams;
  const meses = await mesesConDatos();
  const mes = meses.includes(sp?.mes) ? sp.mes : mesActual();
  const base = await gBase();
  const periodo = sp?.periodo === 'anio' ? 'anio' : 'mes';
  const [y, m] = mes.split('-').map(Number);
  const desde = periodo === 'anio' ? `${y}-01-01` : `${mes}-01`;
  const hasta = new Date(Date.UTC(y, periodo === 'anio' ? 12 : m, 0)).toISOString().slice(0, 10);
  const [r, cxc, caja, rent, proy, egrProm] = await Promise.all([resumenMes(mes), cuentasPorCobrar(), cajaActual(), rentabilidadClientes(desde, hasta), cajaProyectada(90), egresoOperativoPromedio()]);
  const cajaHoy = caja.reduce((s, c) => s + c.saldo, 0);
  const reserva = egrProm ? cajaHoy / egrProm : null;
  const linkP = (p) => `${base}/?mes=${mes}&periodo=${p}`;
  const totalEgr = r.egresosPorCategoria.reduce((s, c) => s + Math.max(0, c.total), 0) || 1;
  const porCobrar = cxc.reduce((s, f) => s + f.saldo, 0);

  return (
    <>
      <header className="gx-head">
        <div>
          <div className="gx-muted">Dirección · {mesLargo(mes)}</div>
          <h1>Así va Bonsight este mes</h1>
        </div>
        <form className="gx-head-actions">
          <label className="gx-sr" htmlFor="mes">Mes</label>
          <select id="mes" name="mes" defaultValue={mes} className="gx-select">
            {[...new Set([mesActual(), ...meses])].sort().reverse().map((m) => <option key={m} value={m}>{mesLargo(m)}</option>)}
          </select>
          <button type="submit" className="gx-btn">Ver</button>
        </form>
      </header>

      {r.porClasificar.n > 0 && (
        <a className="gx-alert" href={`${base}/por-clasificar`}>
          <strong>{r.porClasificar.n} movimientos de {mesLargo(mes)} sin clasificar</strong> ({usd(r.porClasificar.total)}). No entran en estos números hasta que los confirmes. <span className="gx-alert-cta">Clasificar →</span>
        </a>
      )}

      <ResumenLunes />

      <section className="gx-kpis" aria-label="Indicadores">
        <div className="gx-card"><div className="gx-muted">Ingresos (facturado)</div><div className="gx-kpi num">{usd(r.ingresos)}</div><div className="gx-small">{r.facturas} facturas · {r.clientes} clientes</div></div>
        <div className="gx-card"><div className="gx-muted">Egresos clasificados</div><div className="gx-kpi num">{usd(r.egresos)}</div><div className="gx-small">Cobrado en el mes: {usd(r.cobros)}</div></div>
        <div className="gx-card"><div className="gx-muted">Resultado del mes</div><div className={`gx-kpi num ${r.resultado < 0 ? 'gx-neg' : 'gx-pos'}`}>{usd(r.resultado)}</div><div className="gx-small">Margen neto {pct(r.margenNeto)}</div></div>
        <div className="gx-card"><div className="gx-muted">Margen de servicios</div><div className="gx-kpi num">{pct(r.margenServicios)}</div><div className="gx-small">Ingresos − costos directos</div></div>
      </section>

      <div className="gx-cols">
        <section className="gx-card gx-grow">
          <div className="gx-card-head"><h2>¿A dónde se fue el dinero?</h2><span className="gx-muted">Egresos por categoría · USD</span></div>
          {r.egresosPorCategoria.length === 0 ? <p className="gx-muted">Todavía no hay egresos clasificados en {mesLargo(mes)}.</p> : (
            <>
              <div className="gx-bar" aria-hidden="true">
                {r.egresosPorCategoria.filter((c) => c.total > 0).map((c, i) => <div key={c.id} style={{ flex: c.total / totalEgr, background: COLORES[i % COLORES.length] }} />)}
              </div>
              <ul className="gx-legend">
                {r.egresosPorCategoria.map((c, i) => (
                  <li key={c.id}><span className="gx-dot" style={{ background: COLORES[i % COLORES.length] }} />{c.nombre}<strong className="num">{num(c.total)}</strong></li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="gx-card gx-side-col">
          <div className="gx-card-head"><h2>Caja</h2></div>
          {caja.map((c) => <div key={c.nombre} className="gx-row"><span>{c.nombre}</span><strong className="num">{usd(c.saldo, { dec: true })}</strong></div>)}
          <div className="gx-small">Según el último extracto importado ({fechaCorta(caja[0]?.al)}).</div>
          <div className="gx-card-head gx-mt"><h2>Por cobrar</h2><strong className="num">{usd(porCobrar)}</strong></div>
          {cxc.map((f) => (
            <div key={f.id} className="gx-row">
              <span>{f.cliente} · #{f.numero}</span>
              <span className="gx-row-end"><strong className="num">{f.moneda} {num(f.saldo)}</strong>{f.dias > 0 && <span className="gx-tag gx-tag--red">Vencida hace {f.dias} días</span>}</span>
            </div>
          ))}
        </section>
      </div>

      <section className="gx-kpis" aria-label="Caja y reserva">
        <div className="gx-card"><div className="gx-muted">Reserva operativa</div><div className={`gx-kpi num ${reserva != null && reserva < 1 ? 'gx-neg' : ''}`}>{reserva == null ? '—' : `${reserva.toFixed(1).replace('.', ',')} meses`}</div><div className="gx-small">Caja ÷ egresos operativos promedio ({usd(egrProm)}/mes, sin personales)</div></div>
        <div className="gx-card"><div className="gx-muted">Caja en 90 días · solo lo facturado</div><div className={`gx-kpi num ${proy.proyectada < 0 ? 'gx-neg' : ''}`}>{usd(proy.proyectada)}</div><div className="gx-small">Fórmula del spec: caja + por cobrar − compromisos</div></div>
        <div className="gx-card"><div className="gx-muted">Caja en 90 días · con facturación recurrente</div><div className={`gx-kpi num ${proy.conRecurrente < 0 ? 'gx-neg' : 'gx-pos'}`}>{usd(proy.conRecurrente)}</div><div className="gx-small">Suma {usd(proy.recurrente)}: promedio facturado de los últimos 3 meses × 3</div></div>
        <div className="gx-card"><div className="gx-muted">Compromisos 90 días</div><div className="gx-kpi num">{usd(proy.licencias + proy.renovaciones + proy.obligaciones + proy.pendientes + proy.equipo)}</div>
          <div className="gx-small">Equipo {usd(proy.equipo)} (estimado) · licencias {usd(proy.licencias)}{proy.renovaciones ? ` · renovaciones ${usd(proy.renovaciones)}` : ''}{proy.obligaciones ? ` · obligaciones ${usd(proy.obligaciones)}` : ''}{proy.pendientes ? ` · pagos pendientes ${usd(proy.pendientes)}` : ''}</div></div>
      </section>

      <section className="gx-card">
        <div className="gx-card-head">
          <h2>Rentabilidad por cliente · {periodo === 'anio' ? `año ${y}` : mesLargo(mes)}</h2>
          <span className="gx-head-actions"><a className={`gx-tab${periodo === 'mes' ? ' gx-tab--on' : ''}`} href={linkP('mes')}>Mes</a><a className={`gx-tab${periodo === 'anio' ? ' gx-tab--on' : ''}`} href={linkP('anio')}>Año</a></span>
        </div>
        {rent.sinRepartir > 0 && <p className="gx-small gx-neg">Hay {usd(rent.sinRepartir)} en costos directos sin repartir a proyectos en este período: la contribución por cliente sale más alta de lo real. <a href={`${base}/finanzas?vista=movimientos&mes=${mes}`}>Repartir costos →</a></p>}
        {rent.filas.length === 0 ? <p className="gx-muted">Sin facturación en el período.</p> : (
          <div className="gx-table-wrap"><table className="gx-table">
            <thead><tr><th>Cliente</th><th>Línea</th><th className="gx-r">Ingresos</th><th className="gx-r">Costos directos</th><th className="gx-r">Contribución</th><th className="gx-r">Margen</th></tr></thead>
            <tbody>
              {rent.filas.map((f) => (
                <tr key={f.id}><td><a href={`${base}/clientes/${f.id}`}>{f.nombre}</a></td><td>{f.linea === 'Sin línea' ? <span className="gx-muted">Sin línea</span> : f.linea}</td>
                  <td className="gx-r num">{num(f.ingresos)}</td><td className="gx-r num">{num(f.costos)}</td><td className="gx-r num">{num(f.contribucion)}</td><td className="gx-r num">{pct(f.ingresos ? f.contribucion / f.ingresos : null)}</td></tr>
              ))}
            </tbody>
          </table></div>
        )}
        {rent.lineas.length > 0 && (
          <>
            <div className="gx-card-head gx-mt"><h2>Por línea de negocio</h2></div>
            {rent.lineas.map((l) => (
              <div key={l.linea} className="gx-row"><span>{l.linea === 'Sin línea' ? <span className="gx-muted">Sin línea asignada ({l.clientes} clientes)</span> : <strong>{l.linea}</strong>}</span>
                <span className="gx-row-end"><strong className="num">{usd(l.ingresos)}</strong><span className="gx-small">Contribución {usd(l.contribucion)} · {pct(l.ingresos ? l.contribucion / l.ingresos : null)}</span></span></div>
            ))}
          </>
        )}
      </section>
    </>
  );
}
