import { notFound } from 'next/navigation';
import { gBase } from '@/lib/gestion/auth';
import { proyectoDetalle } from '@/lib/gestion/consultas';
import { fechaCorta } from '@/lib/gestion/formato';

const ESTADO = { activo: 'Activo', por_empezar: 'Por empezar', finalizado: 'Finalizado' };

export default async function Proyecto({ params }) {
  const { id } = await params;
  const d = await proyectoDetalle(Number(id));
  if (!d) notFound();
  const base = await gBase();
  const { proyecto: p, equipo, repo, oportunidad } = d;
  return (
    <>
      <header className="gx-head">
        <div>
          <div className="gx-muted"><a href={`${base}/operaciones`}>Operaciones</a> · {p.codigo}</div>
          <h1>{p.nombre}</h1>
          <div className="gx-small">
            {p.cliente_id ? <a href={`${base}/clientes/${p.cliente_id}`}>{p.cliente}</a> : 'Sin cliente'} · {ESTADO[p.estado] ?? p.estado}
            {p.fecha_inicio ? ` · desde ${fechaCorta(p.fecha_inicio)}` : ''}{p.fecha_fin ? ` hasta ${fechaCorta(p.fecha_fin)}` : ''}
            {oportunidad ? ` · nace de ${oportunidad.codigo} ${oportunidad.nombre}` : ''}
            {p.notion_url ? <> · <a href={p.notion_url} target="_blank" rel="noreferrer">Ver en Notion</a></> : null}
          </div>
        </div>
      </header>
      <div className="gx-cols">
        <section className="gx-card gx-grow">
          <div className="gx-card-head"><h2>Repositorio</h2><span className="gx-muted">{repo.length} documentos</span></div>
          {repo.length === 0 ? <p className="gx-muted">Sin documentos.</p> : repo.map((r) => (
            <div key={r.id} className="gx-row">
              <span>{r.url ? <a href={r.url} target="_blank" rel="noreferrer"><strong>{r.descripcion}</strong></a> : <strong>{r.descripcion}</strong>}
                <div className="gx-small">{[r.fecha && fechaCorta(r.fecha), r.responsable && `Responsable: ${r.responsable}`, r.owner && `Owner: ${r.owner}`].filter(Boolean).join(' · ')}</div></span>
            </div>
          ))}
        </section>
        <section className="gx-card gx-side-col">
          <div className="gx-card-head"><h2>Equipo</h2></div>
          {equipo.length === 0 ? <p className="gx-muted">Sin asignaciones.</p> : equipo.map((a) => (
            <div key={a.id} className="gx-row"><span>{a.nombre}<div className="gx-small">{a.modalidad ?? ''}{a.dedicacion ? ` · ${a.dedicacion} %` : ''}</div></span>
              <span className="gx-small">{a.desde ? fechaCorta(a.desde) : ''}{a.hasta ? ` → ${fechaCorta(a.hasta)}` : ''}</span></div>
          ))}
          <p className="gx-small">Los costos por asignación se cargan en la próxima etapa (solo Founder y Contador los ven).</p>
        </section>
      </div>
    </>
  );
}
