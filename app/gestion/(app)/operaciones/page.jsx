import { gBase } from '@/lib/gestion/auth';
import { proyectosLista, colaboradoresLista, areasLista } from '@/lib/gestion/consultas';
import { usd, fechaCorta, pct } from '@/lib/gestion/formato';
import Revelar from './Revelar';
import SyncKai from './SyncKai';

export const metadata = { title: 'Operaciones — Kai Gestión' };
const VISTAS = [['proyectos', 'Proyectos'], ['equipo', 'Equipo y áreas']];
const ESTADO = { activo: ['Activo', 'green'], por_empezar: ['Por empezar', 'amber'], finalizado: ['Finalizado', 'off'] };

export default async function Operaciones({ searchParams }) {
  const sp = await searchParams;
  const base = await gBase();
  const vista = VISTAS.some(([k]) => k === sp?.vista) ? sp.vista : 'proyectos';
  return (
    <>
      <header className="gx-head"><div><div className="gx-muted">Operaciones</div><h1>Operaciones</h1><p className="gx-lead">Los proyectos activos y su equipo vienen de Kai; acá se lleva el lado de negocio: ingresos, costos y margen.</p></div><SyncKai /></header>
      <div className="gx-tabs" role="tablist">
        {VISTAS.map(([k, l]) => <a key={k} role="tab" aria-selected={vista === k} className={`gx-tab${vista === k ? ' gx-tab--on' : ''}`} href={`${base}/operaciones?vista=${k}`}>{l}</a>)}
      </div>
      {vista === 'proyectos' ? <Proyectos base={base} /> : <Equipo />}
    </>
  );
}

async function Proyectos({ base }) {
  const ps = await proyectosLista();
  const sinLigar = ps.every((p) => !p.ingresos && !p.costos);
  return (
    <section className="gx-card">
      {sinLigar && <p className="gx-small">El margen aparece cuando las facturas y los costos directos se ligan a su proyecto (próximo paso).</p>}
      <div className="gx-table-wrap"><table className="gx-table">
        <thead><tr><th>Proyecto</th><th>Cliente</th><th>Estado</th><th>Fechas</th><th>Equipo</th><th>Docs</th><th className="gx-r">Margen</th></tr></thead>
        <tbody>{ps.map((p) => {
          const e = ESTADO[p.estado] ?? [p.estado, ''];
          const margen = p.ingresos ? (p.ingresos - p.costos) / p.ingresos : null;
          return (
            <tr key={p.id}>
              <td><a href={`${base}/operaciones/${p.id}`}><strong>{p.nombre}</strong></a><div className="gx-small">{p.codigo}{p.fuente === 'notion' ? ' · Histórico Notion' : ''}</div></td>
              <td>{p.cliente_id ? <a href={`${base}/clientes/${p.cliente_id}`}>{p.cliente}</a> : '—'}</td>
              <td><span className={`gx-tag gx-tag--${e[1]}`}>{e[0]}</span></td>
              <td className="gx-nowrap gx-small">{p.fecha_inicio ? fechaCorta(p.fecha_inicio) : '—'}{p.fecha_fin ? ` → ${fechaCorta(p.fecha_fin)}` : ''}</td>
              <td className="gx-small">{p.equipo ?? '—'}</td>
              <td>{p.documentos || '—'}</td>
              <td className="gx-r num">{margen == null ? '—' : <>{pct(margen)}<div className="gx-small">{usd(p.ingresos - p.costos)}</div></>}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
    </section>
  );
}

async function Equipo() {
  const [cs, as] = await Promise.all([colaboradoresLista(), areasLista()]);
  return (
    <>
      <section className="gx-card">
        <div className="gx-card-head"><h2>Colaboradores</h2><span className="gx-muted">{cs.filter((c) => c.activo).length} activos</span></div>
        <div className="gx-table-wrap"><table className="gx-table">
          <thead><tr><th>Nombre</th><th>Tipo</th><th>Áreas</th><th>Correo</th><th>Proyectos activos</th><th className="gx-r">Pagado 90 días</th><th>Datos bancarios</th></tr></thead>
          <tbody>{cs.map((c) => (
            <tr key={c.id} className={c.activo ? '' : 'gx-row-off'}>
              <td><strong>{c.nombre}</strong>{!c.activo && <span className="gx-tag gx-tag--off">Inactivo</span>}<div className="gx-small">{c.pais ?? ''}</div></td>
              <td>{c.modalidad === 'externo' ? 'Externo' : c.modalidad === 'interno' ? 'Interno' : '—'}</td>
              <td className="gx-small">{c.areas ?? '—'}</td>
              <td className="gx-small">{c.email_corporativo ?? '—'}</td>
              <td>{c.proyectos_activos || '—'}</td>
              <td className="gx-r num">{c.pagado_90d ? usd(c.pagado_90d) : '—'}</td>
              <td>{c.tiene_sensibles ? <Revelar id={c.id} ultimos4={c.sensibles_ultimos4} /> : <span className="gx-muted">—</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>
      <section className="gx-card">
        <div className="gx-card-head"><h2>Áreas</h2></div>
        {as.map((a) => <div key={a.id} className="gx-row"><strong>{a.nombre}</strong><span className="gx-small">{a.integrantes ?? 'Sin integrantes activos'}</span></div>)}
      </section>
    </>
  );
}
