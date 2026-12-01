import { licenciasConCosto, obligaciones } from '@/lib/gestion/consultas';
import { usd, num, fechaCorta } from '@/lib/gestion/formato';

export const metadata = { title: 'Estructura de costos — Kai Gestión' };

const FREC = (l) => (l.tipo_costo === 'gratis' ? 'Gratis' : l.frecuencia_meses === 0 ? 'Por uso' : l.frecuencia_meses === 1 ? 'Mensual' : l.frecuencia_meses === 12 ? 'Anual' : `Cada ${l.frecuencia_meses} meses`);
const ESTADO = { activa: null, en_prueba: ['En prueba', 'amber'], por_cancelar: ['Por cancelar', 'amber'], cancelada: ['Cancelada', 'off'] };

export default async function Costos() {
  const [lic, obl] = await Promise.all([licenciasConCosto(), obligaciones()]);
  const provision = obl.filter((o) => !['presentada', 'pagada'].includes(o.estado)).reduce((s, o) => s + o.provision, 0);
  const activas = lic.filter((l) => l.estado !== 'cancelada');
  const fijo = activas.filter((l) => l.tipo_costo === 'fijo').reduce((s, l) => s + l.mensual, 0);
  const variable = activas.filter((l) => l.tipo_costo === 'variable').reduce((s, l) => s + l.mensual, 0);
  const personal = activas.filter((l) => l.cuenta && !l.de_bonsight).reduce((s, l) => s + l.mensual, 0);
  const sostiene = {};
  for (const l of activas) for (const s of l.sostiene ?? []) sostiene[s] = (sostiene[s] ?? 0) + l.mensual / Math.max(1, l.sostiene.length);

  return (
    <>
      <header className="gx-head">
        <div>
          <div className="gx-muted">Finanzas</div>
          <h1>Estructura de costos</h1>
          <p className="gx-lead">Lo que cuesta mantener Bonsight funcionando, llevado a un equivalente mensual.</p>
        </div>
      </header>
      <section className="gx-kpis">
        <div className="gx-card"><div className="gx-muted">Costo fijo mensual</div><div className="gx-kpi num">{usd(fijo + provision)}</div><div className="gx-small">Licencias fijas {usd(fijo)} + provisión de obligaciones {usd(provision)}</div></div>
        <div className="gx-card"><div className="gx-muted">Costo variable</div><div className="gx-kpi num">{usd(variable)}</div><div className="gx-small">Promedio de los últimos 3 meses</div></div>
        <div className="gx-card"><div className="gx-muted">Pagado con medios personales</div><div className="gx-kpi num">{usd(personal)}</div><div className="gx-small">Cuenta, tarjeta 8886 o MACH de Rafa</div></div>
        <div className="gx-card"><div className="gx-muted">Total mensual</div><div className="gx-kpi num">{usd(fijo + provision + variable)}</div><div className="gx-small">{activas.length} servicios activos</div></div>
      </section>

      <section className="gx-card">
        <div className="gx-card-head"><h2>Licencias y servicios</h2></div>
        <div className="gx-table-wrap">
          <table className="gx-table">
            <thead><tr><th>Proveedor</th><th>Para qué sirve</th><th>Sostiene</th><th>Frecuencia</th><th>Se paga con</th><th>Próxima renovación</th><th className="gx-r">USD / mes</th></tr></thead>
            <tbody>
              {lic.map((l) => {
                const est = ESTADO[l.estado];
                return (
                  <tr key={l.id} className={l.estado === 'cancelada' ? 'gx-row-off' : ''}>
                    <td><strong>{l.proveedor}</strong><div className="gx-small">{l.servicio}</div>{est && <span className={`gx-tag gx-tag--${est[1]}`}>{est[0]}</span>}</td>
                    <td>{l.para_que_sirve ?? '—'}{l.notas && <div className="gx-small">{l.notas}</div>}</td>
                    <td className="gx-small">{(l.sostiene ?? []).join(', ') || '—'}</td>
                    <td className="gx-nowrap">{FREC(l)}{l.tipo_costo !== 'gratis' && l.frecuencia_meses > 1 && <div className="gx-small">USD {num(l.costo)} c/u</div>}</td>
                    <td className="gx-small">{l.cuenta ?? '—'}{l.cuenta && !l.de_bonsight && <span className="gx-tag gx-tag--amber">Personal</span>}</td>
                    <td className="gx-nowrap">{l.proxima_renovacion ? fechaCorta(l.proxima_renovacion) : '—'}</td>
                    <td className="gx-r num">{l.tipo_costo === 'gratis' ? '0' : num(l.mensual, { dec: true })}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="gx-card">
        <div className="gx-card-head"><h2>Obligaciones de Bonsight LLC · Florida</h2><span className="gx-muted">Montos y fechas a confirmar con contabilidad</span></div>
        <div className="gx-table-wrap">
          <table className="gx-table">
            <thead><tr><th>Obligación</th><th>Fecha límite</th><th>Monto estimado</th><th>Si se atrasa</th><th>Responsable</th><th className="gx-r">Provisión / mes</th></tr></thead>
            <tbody>
              {obl.map((o) => {
                const hecho = ['presentada', 'pagada'].includes(o.estado);
                const tono = hecho ? 'green' : o.dias < 0 ? 'red' : o.dias <= 60 ? 'amber' : null;
                return (
                  <tr key={o.id}>
                    <td><strong>{o.nombre}</strong><div className="gx-small">{o.autoridad}</div>{o.notas && <div className="gx-small">{o.notas}</div>}</td>
                    <td className="gx-nowrap">{fechaCorta(o.fecha_limite)}{o.ventana_desde && <div className="gx-small">Desde {fechaCorta(o.ventana_desde)}</div>}
                      {tono && <div><span className={`gx-tag gx-tag--${tono}`}>{hecho ? (o.estado === 'pagada' ? 'Pagada' : 'Presentada') : o.dias < 0 ? `Vencida hace ${-o.dias} días` : `Faltan ${o.dias} días`}</span></div>}</td>
                    <td className="num">{o.monto_estimado == null ? <span className="gx-muted">Por definir</span> : usd(o.monto_estimado, { dec: true })}</td>
                    <td className="gx-small">{o.multa_si_atrasa ?? '—'}</td>
                    <td>{o.responsable ?? '—'}</td>
                    <td className="gx-r num">{o.provision ? num(o.provision, { dec: true }) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="gx-card">
        <div className="gx-card-head"><h2>¿Cuánto cuesta mantener cada cosa?</h2><span className="gx-muted">Reparto parejo entre lo que sostiene cada servicio</span></div>
        {Object.entries(sostiene).sort((a, b) => b[1] - a[1]).map(([k, v]) => <div key={k} className="gx-row"><span>{k}</span><strong className="num">{usd(v, { dec: true })}</strong></div>)}
      </section>
    </>
  );
}
