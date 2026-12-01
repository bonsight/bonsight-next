import { gBase } from '@/lib/gestion/auth';
import { oportunidadesLista, etapas as etapasDb, bibliotecaLista } from '@/lib/gestion/consultas';
import { usd, num, fechaCorta } from '@/lib/gestion/formato';
import MoverEtapa from './MoverEtapa';
import { NuevaOportunidad, EstadoContrato } from './Formularios';
import { contratosLista, forecast, agendaComercial, clientesParaSelect } from '@/lib/gestion/comercial';
import { query } from '@/lib/gestion/db';
import { mesLargo } from '@/lib/gestion/formato';

export const metadata = { title: 'Comercial — Kai Gestión' };
const VISTAS = [['pipeline', 'Pipeline'], ['forecast', 'Forecast'], ['actividades', 'Actividades'], ['contratos', 'Contratos'], ['cerradas', 'Ganadas y perdidas'], ['biblioteca', 'Biblioteca comercial']];

export default async function Comercial({ searchParams }) {
  const sp = await searchParams;
  const base = await gBase();
  const vista = VISTAS.some(([k]) => k === sp?.vista) ? sp.vista : 'pipeline';
  const [ops, ets, clientes, lineas] = await Promise.all([oportunidadesLista(), etapasDb(), clientesParaSelect(), query('SELECT * FROM lineas_negocio ORDER BY nombre').then((r) => r.rows)]);
  const abiertas = ops.filter((o) => !o.cerrada);
  const total = abiertas.reduce((s, o) => s + (o.monto_estimado ?? 0), 0);
  const ponderado = abiertas.reduce((s, o) => s + Math.round((o.monto_estimado ?? 0) * o.prob / 100), 0);
  const ganadas = ops.filter((o) => o.etapa_id === 'ganada');
  const etapasSel = ets.map((e) => ({ id: e.id, nombre: e.nombre }));

  return (
    <>
      <header className="gx-head">
        <div><div className="gx-muted">Comercial</div><h1>Comercial</h1></div>
        <NuevaOportunidad clientes={clientes} lineas={lineas} etapas={ets.map((e) => ({ id: e.id, nombre: e.nombre, cerrada: e.cerrada }))} base={base} />
      </header>
      <section className="gx-kpis">
        <div className="gx-card"><div className="gx-muted">Oportunidades abiertas</div><div className="gx-kpi num">{abiertas.length}</div></div>
        <div className="gx-card"><div className="gx-muted">Pipeline total</div><div className="gx-kpi num">{usd(total)}</div></div>
        <div className="gx-card"><div className="gx-muted">Pipeline ponderado</div><div className="gx-kpi num">{usd(ponderado)}</div><div className="gx-small">Monto × probabilidad de la etapa</div></div>
        <div className="gx-card"><div className="gx-muted">Ganadas (histórico)</div><div className="gx-kpi num">{ganadas.length}</div><div className="gx-small">{usd(ganadas.reduce((s, o) => s + (o.monto_estimado ?? 0), 0))} estimados</div></div>
      </section>
      <div className="gx-tabs" role="tablist">
        {VISTAS.map(([k, l]) => <a key={k} role="tab" aria-selected={vista === k} className={`gx-tab${vista === k ? ' gx-tab--on' : ''}`} href={`${base}/comercial?vista=${k}`}>{l}</a>)}
      </div>

      {vista === 'pipeline' && (
        abiertas.length === 0
          ? <div className="gx-card gx-empty"><strong>No hay oportunidades abiertas.</strong><p className="gx-muted">Las del histórico de Notion están en «Ganadas y perdidas». Las nuevas llegarán desde Advisor o las crearás acá.</p></div>
          : (
            <div className="gx-table-wrap">
              <div className="gx-kanban">
                {ets.filter((e) => !e.cerrada).map((e) => {
                  const items = abiertas.filter((o) => o.etapa_id === e.id);
                  return (
                    <section key={e.id} className="gx-kcol" aria-label={e.nombre}>
                      <div className="gx-kcol-head"><h2>{e.nombre}</h2><span className="gx-muted">{e.probabilidad} %</span></div>
                      {items.length === 0 && <div className="gx-kempty">Sin oportunidades</div>}
                      {items.map((o) => <Tarjeta key={o.id} o={o} etapas={etapasSel} base={base} />)}
                    </section>
                  );
                })}
              </div>
            </div>
          )
      )}

      {vista === 'cerradas' && (
        <section className="gx-card">
          <div className="gx-table-wrap"><table className="gx-table">
            <thead><tr><th>Oportunidad</th><th>Cliente</th><th>Etapa</th><th>Creada</th><th>Documentos</th><th className="gx-r">Monto estimado</th><th>Mover</th></tr></thead>
            <tbody>{ops.filter((o) => o.cerrada).map((o) => (
              <tr key={o.id}>
                <td><a href={`${base}/comercial/${o.id}`}><strong>{o.nombre}</strong></a><div className="gx-small">{o.codigo}{o.fuente === 'notion' ? ' · Histórico Notion' : ''}</div>{o.motivo_perdida && <div className="gx-small">{o.motivo_perdida}</div>}</td>
                <td>{o.cliente_id ? <a href={`${base}/clientes/${o.cliente_id}`}>{o.cliente}</a> : '—'}</td>
                <td><span className={`gx-tag gx-tag--${o.etapa_id === 'ganada' ? 'green' : 'off'}`}>{o.etapa}</span></td>
                <td className="gx-nowrap">{fechaCorta(o.fecha_creacion)}</td>
                <td>{o.adjuntos || '—'}</td>
                <td className="gx-r num">{o.monto_estimado != null ? num(o.monto_estimado) : '—'}</td>
                <td><MoverEtapa id={o.id} actual={o.etapa_id} etapas={etapasSel} base={base} /></td>
              </tr>))}
            </tbody>
          </table></div>
        </section>
      )}

      {vista === 'forecast' && <Forecast />}
      {vista === 'actividades' && <Actividades base={base} />}
      {vista === 'contratos' && <Contratos base={base} />}
      {vista === 'biblioteca' && <Biblioteca />}
    </>
  );
}

function Tarjeta({ o, etapas, base }) {
  return (
    <article className="gx-kcard">
      <div className="gx-kcard-top">{o.cliente_id ? <a href={`${base}/clientes/${o.cliente_id}`}><strong>{o.cliente}</strong></a> : <strong>Sin cliente</strong>}{o.linea && <span className="gx-tag gx-tag--green">{o.linea}</span>}</div>
      <a className="gx-small" href={`${base}/comercial/${o.id}`}>{o.nombre}</a>
      <div className="num"><strong>{o.monto_estimado != null ? usd(o.monto_estimado) : 'Sin monto'}</strong></div>
      {o.siguiente_paso ? <span className="gx-tag">{o.siguiente_paso}</span> : <span className="gx-tag gx-tag--red">Sin siguiente paso</span>}
      <MoverEtapa id={o.id} actual={o.etapa_id} etapas={etapas} base={base} />
    </article>
  );
}

async function Biblioteca() {
  const docs = await bibliotecaLista();
  return (
    <section className="gx-card">
      <div className="gx-card-head"><h2>Biblioteca comercial</h2><span className="gx-muted">One pagers, presentaciones y plantillas</span></div>
      {docs.map((d) => (
        <div key={d.id} className="gx-row">
          <span>{d.archivo_url ? <a href={d.archivo_url} target="_blank" rel="noreferrer"><strong>{d.titulo}</strong></a> : <strong>{d.titulo}</strong>}<div className="gx-small">{d.tipo ?? 'Sin categoría'}{d.version ? ` · v${d.version}` : ''}{!d.archivo_url && d.notion_url ? <> · <a href={d.notion_url} target="_blank" rel="noreferrer">Ver en Notion</a></> : null}</div></span>
          {d.vigente ? <span className="gx-tag gx-tag--green">Vigente</span> : <span className="gx-tag gx-tag--off">Versión anterior</span>}
        </div>
      ))}
    </section>
  );
}

async function Forecast() {
  const fs = await forecast();
  const total = fs.reduce((s, f) => s + f.ponderado, 0);
  return (
    <section className="gx-card">
      <div className="gx-card-head"><h2>Forecast</h2><span className="gx-muted">Pipeline ponderado por mes de cierre estimado · total {usd(total)}</span></div>
      {fs.length === 0 ? <p className="gx-muted">No hay oportunidades abiertas.</p> : fs.map((f) => (
        <div key={f.mes} className="gx-row"><span><strong>{f.mes === 'sin_fecha' ? 'Sin fecha de cierre' : mesLargo(f.mes)}</strong><div className="gx-small">{f.n} oportunidades · total {usd(f.total)}</div></span><strong className="num">{usd(f.ponderado)}</strong></div>
      ))}
      {fs.some((f) => f.mes === 'sin_fecha') && <p className="gx-small gx-mt">Las que no tienen fecha de cierre estimada no se pueden ubicar en un mes: ponles fecha en su ficha.</p>}
    </section>
  );
}

async function Actividades({ base }) {
  const a = await agendaComercial();
  const venc = a.seguimientos.filter((s) => s.dias < 0);
  const prox = a.seguimientos.filter((s) => s.dias >= 0 && s.dias <= 14);
  const fila = (s) => <div key={s.id} className="gx-row"><a href={`${base}/clientes/${s.id}`}>{s.nombre}</a><span className="gx-row-end"><span className="gx-small">{fechaCorta(s.proximo_seguimiento)}</span>{s.dias < 0 ? <span className="gx-tag gx-tag--red">Atrasado {-s.dias} días</span> : <span className="gx-tag gx-tag--amber">{s.dias === 0 ? 'Hoy' : `En ${s.dias} días`}</span>}</span></div>;
  return (
    <div className="gx-cols">
      <div className="gx-grow gx-stack">
        <section className="gx-card"><div className="gx-card-head"><h2>Seguimientos atrasados</h2><span className="gx-muted">{venc.length}</span></div>{venc.length ? venc.map(fila) : <p className="gx-muted">Nada atrasado.</p>}</section>
        <section className="gx-card"><div className="gx-card-head"><h2>Próximos 14 días</h2></div>{prox.length ? prox.map(fila) : <p className="gx-muted">Sin seguimientos agendados.</p>}</section>
        <section className="gx-card"><div className="gx-card-head"><h2>Oportunidades abiertas y su siguiente paso</h2></div>
          {a.pasos.length === 0 ? <p className="gx-muted">No hay oportunidades abiertas.</p> : a.pasos.map((p) => (
            <div key={p.id} className="gx-row"><span><a href={`${base}/comercial/${p.id}`}>{p.nombre}</a><div className="gx-small">{p.cliente}</div></span>
              {p.siguiente_paso ? <span className="gx-row-end"><span className="gx-small">{p.siguiente_paso}</span>{p.dias != null && <span className={`gx-tag gx-tag--${p.dias < 0 ? 'red' : 'amber'}`}>{p.dias < 0 ? `Atrasado ${-p.dias} días` : fechaCorta(p.fecha_siguiente_paso)}</span>}</span> : <span className="gx-tag gx-tag--red">Sin siguiente paso</span>}</div>
          ))}
        </section>
      </div>
      <section className="gx-card gx-side-col"><div className="gx-card-head"><h2>Últimas actividades</h2></div>
        {a.recientes.length === 0 ? <p className="gx-muted">Sin actividades registradas.</p> : a.recientes.map((r) => (
          <div key={r.id} className="gx-row"><span>{r.cliente_id ? <a href={`${base}/clientes/${r.cliente_id}`}>{r.cliente}</a> : '—'}<div className="gx-small">{r.descripcion?.slice(0, 120)}</div></span><span className="gx-small gx-nowrap">{fechaCorta(r.fecha)}</span></div>
        ))}
      </section>
    </div>
  );
}

async function Contratos({ base }) {
  const ks = await contratosLista();
  const mensual = ks.filter((k) => k.estado === 'activo' && k.tipo === 'mensual').reduce((s, k) => s + (k.monto_mensual ?? 0), 0);
  return (
    <section className="gx-card">
      <div className="gx-card-head"><h2>Contratos</h2><span className="gx-muted">Activos recurrentes: {usd(mensual)}/mes</span></div>
      {ks.length === 0 ? <p className="gx-muted">Todavía no hay contratos. Se crean al marcar una oportunidad como Ganada.</p> : (
        <div className="gx-table-wrap"><table className="gx-table">
          <thead><tr><th>Contrato</th><th>Cliente</th><th>Tipo</th><th>Vigencia</th><th>Proyectos</th><th className="gx-r">Monto</th><th>Estado</th></tr></thead>
          <tbody>{ks.map((k) => (
            <tr key={k.id}>
              <td><strong>{k.nombre}</strong><div className="gx-small">{k.codigo}{k.oportunidad ? ` · ${k.oportunidad}` : ''}</div></td>
              <td>{k.cliente_id ? <a href={`${base}/clientes/${k.cliente_id}`}>{k.cliente}</a> : '—'}</td>
              <td>{{ mensual: 'Mensual', cerrado: 'Cerrado', hitos: 'Por hitos' }[k.tipo] ?? '—'}</td>
              <td className="gx-small gx-nowrap">{k.fecha_inicio ? fechaCorta(k.fecha_inicio) : '—'}{k.fecha_fin ? ` → ${fechaCorta(k.fecha_fin)}` : ''}</td>
              <td className="gx-small">{k.proyectos ?? '—'}</td>
              <td className="gx-r num">{k.tipo === 'mensual' ? `${num(k.monto_mensual ?? 0)}/mes` : num(k.monto_total ?? 0)}</td>
              <td><EstadoContrato id={Number(k.id)} estado={k.estado} /></td>
            </tr>))}
          </tbody>
        </table></div>
      )}
    </section>
  );
}
