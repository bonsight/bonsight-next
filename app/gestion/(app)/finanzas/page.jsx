import { gBase } from '@/lib/gestion/auth';
import { movimientosMes, facturasLista, cuentasPorCobrar, mesesConDatos, cuentasBancarias, ultimasImportaciones } from '@/lib/gestion/consultas';
import { usd, num, mesLargo, fechaCorta, mesActual } from '@/lib/gestion/formato';
import Acciones from './Acciones';
import Reparto from './Reparto';
import { repartosFacturas, proyectosParaReparto, repartosMovimientos, proyectosPorColaborador } from '@/lib/gestion/reparto';

export const metadata = { title: 'Finanzas — Kai Gestión' };

const VISTAS = [['movimientos', 'Movimientos'], ['facturas', 'Facturas'], ['cobrar', 'Por cobrar']];
const TRAMOS = [['0-30', 0, 30], ['31-60', 31, 60], ['61-90', 61, 90], ['+90', 91, Infinity]];
const ESTADO_FACT = { cobrada: ['Cobrada', ''], cobrada_parcial: ['Cobrada parcial', 'amber'], emitida: ['Por cobrar', 'amber'], anulada: ['Anulada', 'off'] };

export default async function Finanzas({ searchParams }) {
  const sp = await searchParams;
  const base = await gBase();
  const vista = VISTAS.some(([k]) => k === sp?.vista) ? sp.vista : 'movimientos';
  const meses = [...new Set([mesActual(), ...(await mesesConDatos())])].sort().reverse();
  const mes = meses.includes(sp?.mes) ? sp.mes : meses[0];
  const [cuentas, imps] = await Promise.all([cuentasBancarias(), ultimasImportaciones()]);
  const link = (v, extra = '') => `${base}/finanzas?vista=${v}${extra}`;

  return (
    <>
      <header className="gx-head">
        <div><div className="gx-muted">Finanzas</div><h1>Finanzas</h1></div>
        <Acciones cuentas={cuentas.map((c) => c.nombre)} />
      </header>

      <div className="gx-tabs" role="tablist">
        {VISTAS.map(([k, l]) => <a key={k} role="tab" aria-selected={vista === k} className={`gx-tab${vista === k ? ' gx-tab--on' : ''}`} href={link(k, k === 'movimientos' ? `&mes=${mes}` : '')}>{l}</a>)}
      </div>

      {vista === 'movimientos' && <Movimientos mes={mes} meses={meses} base={base} />}
      {vista === 'facturas' && <Facturas />}
      {vista === 'cobrar' && <PorCobrar />}

      <section className="gx-card">
        <div className="gx-card-head"><h2>Últimas importaciones</h2></div>
        {imps.length === 0 ? <p className="gx-muted">Todavía no hay importaciones.</p> : imps.map((i, k) => (
          <div key={k} className="gx-row">
            <span>{i.tipo === 'wave' ? 'Wave' : `Extracto · ${i.cuenta}`}{i.archivo ? ` · ${i.archivo}` : ''}</span>
            <span className="gx-muted">{i.nuevas} nuevas{i.duplicadas ? ` · ${i.duplicadas} ya estaban` : ''} · {fechaCorta(new Date(i.creado_en).toISOString())}</span>
          </div>
        ))}
      </section>
    </>
  );
}

async function Movimientos({ mes, meses, base }) {
  const movs = await movimientosMes(mes);
  const esCosto = (m) => m.tipo === 'egreso' && (m.categoria_id ?? m.categoria_sugerida) === 'costo_directo';
  const [repartos, proyectos, porColab] = await Promise.all([repartosMovimientos(movs.filter(esCosto).map((m) => m.id)), proyectosParaReparto(), proyectosPorColaborador()]);
  const ing = movs.filter((m) => m.tipo === 'ingreso' && m.categoria_id !== 'aporte').reduce((s, m) => s + m.monto_usd, 0);
  const egr = movs.filter((m) => m.tipo === 'egreso').reduce((s, m) => s + m.monto_usd, 0);
  return (
    <section className="gx-card">
      <div className="gx-card-head">
        <h2>Movimientos de {mesLargo(mes)}</h2>
        <form className="gx-head-actions" action={`${base}/finanzas`}>
          <input type="hidden" name="vista" value="movimientos" />
          <label className="gx-sr" htmlFor="mes">Mes</label>
          <select id="mes" name="mes" defaultValue={mes} className="gx-select">{meses.map((m) => <option key={m} value={m}>{mesLargo(m)}</option>)}</select>
          <button type="submit" className="gx-btn">Ver</button>
        </form>
      </div>
      <div className="gx-row"><span className="gx-muted">Entradas (sin aportes)</span><strong className="num gx-pos">{usd(ing, { dec: true })}</strong></div>
      <div className="gx-row"><span className="gx-muted">Salidas</span><strong className="num">{usd(egr, { dec: true })}</strong></div>
      {movs.length === 0 ? <p className="gx-muted">No hay movimientos en {mesLargo(mes)}.</p> : (
        <div className="gx-table-wrap gx-mt">
          <table className="gx-table">
            <thead><tr><th>Fecha</th><th>Descripción</th><th>Tercero</th><th>Categoría</th><th>Estado</th><th className="gx-r">USD</th></tr></thead>
            <tbody>
              {movs.map((m) => (
                <tr key={m.id}>
                  <td className="gx-nowrap">{fechaCorta(m.fecha)}<div className="gx-small">{m.codigo}</div></td>
                  <td><div className="gx-desc">{m.descripcion}</div><div className="gx-small">{m.cuenta}{m.fuente === 'wave' ? ' · desde Wave' : ''}</div></td>
                  <td>{m.tercero ?? '—'}{m.parte_relacionada && <span className="gx-tag">Parte relacionada</span>}</td>
                  <td>{m.categoria ?? (m.fuente === 'wave' ? 'Cobro de factura' : <span className="gx-tag gx-tag--amber">Sugerido: {m.sugerida ?? 'sin regla'}</span>)}
                    {esCosto(m) && <Reparto movimientoId={Number(m.id)} total={m.monto_usd} moneda="USD" partes={repartos[m.id] ?? []} proyectos={proyectos} preferidos={porColab[m.colaborador_id] ?? []} />}</td>
                  <td className="gx-nowrap">{m.estado === 'cobrado' ? 'Cobrado' : m.estado === 'pagado' ? 'Pagado' : <span className="gx-tag gx-tag--amber">Pendiente</span>}{m.conciliado && <div className="gx-small">Conciliado</div>}</td>
                  <td className={`gx-r num ${m.tipo === 'ingreso' ? 'gx-pos' : ''}`}>{m.tipo === 'ingreso' ? '+' : '−'}{num(m.monto_usd, { dec: true })}{m.moneda !== 'USD' && <div className="gx-small">{m.moneda} {num(m.monto, { dec: true })}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

async function Facturas() {
  const [fs, repartos, proyectos] = await Promise.all([facturasLista(), repartosFacturas(), proyectosParaReparto()]);
  return (
    <section className="gx-card">
      <div className="gx-card-head"><h2>Facturas</h2><span className="gx-muted">Sincronizadas desde Wave · {fs.length}</span></div>
      <div className="gx-table-wrap">
        <table className="gx-table">
          <thead><tr><th>Factura</th><th>Cliente</th><th>Emisión</th><th>Estado</th><th>Proyectos</th><th className="gx-r">Monto</th><th className="gx-r">Saldo</th></tr></thead>
          <tbody>
            {fs.map((f) => {
              const e = ESTADO_FACT[f.estado] ?? [f.estado, ''];
              return (
                <tr key={f.id}>
                  <td>{f.archivo_url ? <a href={f.archivo_url} target="_blank" rel="noreferrer">#{f.numero}</a> : `#${f.numero}`}</td>
                  <td>{f.cliente ?? '—'}</td>
                  <td className="gx-nowrap">{fechaCorta(f.fecha_emision)}</td>
                  <td><span className={`gx-tag${e[1] ? ` gx-tag--${e[1]}` : ' gx-tag--green'}`}>{e[0]}</span></td>
                  <td>
                    {(f.items ?? []).length > 0 && <div className="gx-small">{f.items.map((i) => i.descripcion || i.producto).filter(Boolean).join(' · ')}</div>}
                    <Reparto facturaId={Number(f.id)} total={f.monto} moneda={f.moneda} partes={repartos[f.id] ?? []} proyectos={proyectos} />
                  </td>
                  <td className="gx-r num">{f.moneda} {num(f.monto, { dec: true })}</td>
                  <td className="gx-r num">{f.saldo > 0 ? `${f.moneda} ${num(f.saldo, { dec: true })}` : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

async function PorCobrar() {
  const cxc = await cuentasPorCobrar();
  const total = cxc.reduce((s, f) => s + f.saldo, 0);
  return (
    <>
      <section className="gx-kpis">
        {TRAMOS.map(([l, a, b]) => {
          const t = cxc.filter((f) => Math.max(0, f.dias) >= a && Math.max(0, f.dias) <= b);
          return <div key={l} className="gx-card"><div className="gx-muted">{l} días</div><div className={`gx-kpi num ${a > 60 && t.length ? 'gx-neg' : ''}`}>{usd(t.reduce((s, f) => s + f.saldo, 0))}</div><div className="gx-small">{t.length} facturas</div></div>;
        })}
      </section>
      <section className="gx-card">
        <div className="gx-card-head"><h2>Cuentas por cobrar</h2><strong className="num">{usd(total)}</strong></div>
        {cxc.length === 0 ? <p className="gx-muted">No hay facturas pendientes.</p> : cxc.map((f) => (
          <div key={f.id} className="gx-row">
            <span><strong>{f.cliente}</strong> · #{f.numero} · emitida {fechaCorta(f.fecha_emision)}</span>
            <span className="gx-row-end"><strong className="num">{f.moneda} {num(f.saldo, { dec: true })}</strong>{f.dias > 0 ? <span className="gx-tag gx-tag--red">Vencida hace {f.dias} días</span> : <span className="gx-tag gx-tag--amber">Vence {fechaCorta(f.fecha_vencimiento)}</span>}</span>
          </div>
        ))}
      </section>
    </>
  );
}
