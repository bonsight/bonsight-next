import { notFound } from 'next/navigation';
import { gBase } from '@/lib/gestion/auth';
import { oportunidadDetalle } from '@/lib/gestion/comercial';
import { etapas as etapasDb } from '@/lib/gestion/consultas';
import { query } from '@/lib/gestion/db';
import { usd, fechaCorta } from '@/lib/gestion/formato';
import MoverEtapa from '../MoverEtapa';
import { EditarSeguimiento, Propuestas, RegistrarActividad, Ganar } from '../Formularios';

const TIPO_ACT = { llamada: 'Llamada', reunion: 'Reunión', correo: 'Correo', whatsapp: 'WhatsApp', nota: 'Nota', otro: 'Otro' };

export default async function Oportunidad({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const d = await oportunidadDetalle(Number(id));
  if (!d) notFound();
  const [base, ets, lineas] = await Promise.all([gBase(), etapasDb(), query('SELECT * FROM lineas_negocio ORDER BY nombre').then((r) => r.rows)]);
  const { oportunidad: o, propuestas, actividades, adjuntos, contratos, proyectos } = d;

  return (
    <>
      <header className="gx-head">
        <div>
          <div className="gx-muted"><a href={`${base}/comercial`}>Comercial</a> · {o.codigo}{o.fuente === 'notion' ? ' · Histórico Notion' : ''}</div>
          <h1>{o.nombre}</h1>
          <div className="gx-small">{o.cliente_id ? <a href={`${base}/clientes/${o.cliente_id}`}>{o.cliente}</a> : 'Sin cliente'}{o.fecha_creacion ? ` · creada ${fechaCorta(o.fecha_creacion)}` : ''}</div>
        </div>
        <div className="gx-head-actions">
          <MoverEtapa id={Number(o.id)} actual={o.etapa_id} etapas={ets.map((e) => ({ id: e.id, nombre: e.nombre }))} base={base} />
          {o.etapa_id !== 'ganada' && <Ganar oportunidadId={Number(o.id)} abrirAlCargar={sp?.ganar === '1'} />}
        </div>
      </header>

      <section className="gx-kpis">
        <div className="gx-card"><div className="gx-muted">Etapa</div><div className="gx-kpi">{o.etapa}</div><div className="gx-small">{o.prob} % de probabilidad</div></div>
        <div className="gx-card"><div className="gx-muted">Monto estimado</div><div className="gx-kpi num">{o.monto_estimado == null ? '—' : usd(o.monto_estimado)}</div><div className="gx-small">Ponderado {o.monto_estimado == null ? '—' : usd(o.monto_estimado * o.prob / 100)}</div></div>
        <div className="gx-card"><div className="gx-muted">Cierre estimado</div><div className="gx-kpi">{o.fecha_cierre_estimada ? fechaCorta(o.fecha_cierre_estimada) : '—'}</div></div>
        <div className="gx-card"><div className="gx-muted">Siguiente paso</div><div className="gx-kpi" style={{ fontSize: 16 }}>{o.siguiente_paso ?? <span className="gx-neg">Sin siguiente paso</span>}</div><div className="gx-small">{o.fecha_siguiente_paso ? fechaCorta(o.fecha_siguiente_paso) : ''}</div></div>
      </section>

      {(contratos.length > 0 || proyectos.length > 0) && (
        <section className="gx-card">
          <div className="gx-card-head"><h2>Contrato y proyecto</h2></div>
          {contratos.map((k) => <div key={k.id} className="gx-row"><span><strong>{k.codigo}</strong> · {k.nombre}</span><a href={`${base}/comercial?vista=contratos`}>Ver contratos</a></div>)}
          {proyectos.map((p) => <div key={p.id} className="gx-row"><span><strong>{p.codigo}</strong> · {p.nombre}</span><a href={`${base}/operaciones/${p.id}`}>Ver proyecto</a></div>)}
        </section>
      )}

      <div className="gx-cols">
        <div className="gx-grow gx-stack">
          <Propuestas oportunidadId={Number(o.id)} propuestas={propuestas} />
          <section className="gx-card">
            <div className="gx-card-head"><h2>Actividad</h2></div>
            <RegistrarActividad oportunidadId={Number(o.id)} conSiguientePaso />
            <div className="gx-mt">
              {actividades.length === 0 ? <p className="gx-muted">Sin actividades.</p> : actividades.map((a) => (
                <div key={a.id} className="gx-row"><span><strong>{TIPO_ACT[a.tipo] ?? a.tipo}</strong> · {a.descripcion}<div className="gx-small">{a.responsable ?? a.responsable_texto ?? ''}{a.oportunidad_id ? '' : ' · del cliente'}</div></span><span className="gx-small gx-nowrap">{fechaCorta(a.fecha)}</span></div>
              ))}
            </div>
          </section>
          {o.comentarios && <section className="gx-card"><div className="gx-card-head"><h2>Comentarios</h2></div><p className="gx-lead" style={{ whiteSpace: 'pre-wrap' }}>{o.comentarios}</p></section>}
        </div>
        <div className="gx-side-col gx-stack">
          <EditarSeguimiento o={{ ...o, id: Number(o.id) }} lineas={lineas} />
          <section className="gx-card">
            <div className="gx-card-head"><h2>Documentos</h2></div>
            {adjuntos.length === 0 ? <p className="gx-muted">Sin documentos.</p> : adjuntos.map((a) => (
              <div key={a.id} className="gx-row"><span>{a.url ? <a href={a.url} target="_blank" rel="noreferrer">{a.nombre.startsWith('http') ? a.campo : a.nombre}</a> : a.nombre}<div className="gx-small">{a.campo}{a.archivo_local ? ' · guardado en el respaldo local' : ''}</div></span></div>
            ))}
            {o.notion_url && <div className="gx-small gx-mt"><a href={o.notion_url} target="_blank" rel="noreferrer">Ver en Notion</a></div>}
          </section>
        </div>
      </div>
    </>
  );
}
