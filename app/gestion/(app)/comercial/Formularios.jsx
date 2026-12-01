'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

// Formularios de Comercial. Todos guardan vía /api/gestion/* (auditado) y refrescan la página.
async function enviar(url, method, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'No se pudo guardar.');
  return d;
}
const hoy = () => new Date().toISOString().slice(0, 10);
const fmt = (c) => (c == null ? '' : (c / 100).toLocaleString('es-CL', { maximumFractionDigits: 2 }));

function useForm(inicial) {
  const [f, setF] = useState(inicial);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  return [f, set, setF];
}

export function NuevaOportunidad({ clientes, lineas, etapas, base }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [f, set] = useForm({ cliente_id: '', nombre: '', linea_negocio_id: '', etapa_id: 'detectada', monto_estimado: '', tipo: 'proyecto', fecha_cierre_estimada: '', siguiente_paso: '', fecha_siguiente_paso: '' });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  async function guardar(e) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const d = await enviar('/api/gestion/oportunidades', 'POST', f); router.push(`${base}/comercial/${d.id}`); } catch (x) { setErr(x.message); setBusy(false); }
  }
  if (!abierto) return <button type="button" className="gx-btn gx-btn--primary" onClick={() => setAbierto(true)}>Nueva oportunidad</button>;
  return (
    <form className="gx-card gx-form gx-form-pop" onSubmit={guardar}>
      <div className="gx-card-head"><h2>Nueva oportunidad</h2><button type="button" className="gx-link-btn" onClick={() => setAbierto(false)}>✕</button></div>
      <label htmlFor="no-cli">Cliente</label>
      <select id="no-cli" className="gx-select" value={f.cliente_id} onChange={set('cliente_id')} required><option value="">Elegir…</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.estado === 'prospecto' ? ' (prospecto)' : ''}</option>)}</select>
      <label htmlFor="no-nom">Nombre</label>
      <input id="no-nom" className="gx-input" value={f.nombre} onChange={set('nombre')} required placeholder="Ej.: Tablero de ventas" />
      <div className="gx-form-2">
        <div><label htmlFor="no-lin">Línea</label><select id="no-lin" className="gx-select" value={f.linea_negocio_id} onChange={set('linea_negocio_id')}><option value="">Sin definir</option>{lineas.map((l) => <option key={l.id} value={l.id}>{l.nombre}</option>)}</select></div>
        <div><label htmlFor="no-eta">Etapa</label><select id="no-eta" className="gx-select" value={f.etapa_id} onChange={set('etapa_id')}>{etapas.filter((x) => !x.cerrada).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></div>
        <div><label htmlFor="no-mon">Monto estimado (USD)</label><input id="no-mon" className="gx-input" inputMode="decimal" value={f.monto_estimado} onChange={set('monto_estimado')} /></div>
        <div><label htmlFor="no-tip">Tipo</label><select id="no-tip" className="gx-select" value={f.tipo} onChange={set('tipo')}><option value="proyecto">Proyecto</option><option value="recurrente">Recurrente</option><option value="unico">Único</option></select></div>
        <div><label htmlFor="no-cie">Cierre estimado</label><input id="no-cie" type="date" className="gx-input" value={f.fecha_cierre_estimada} onChange={set('fecha_cierre_estimada')} /></div>
        <div><label htmlFor="no-fsp">Fecha siguiente paso</label><input id="no-fsp" type="date" className="gx-input" value={f.fecha_siguiente_paso} onChange={set('fecha_siguiente_paso')} /></div>
      </div>
      <label htmlFor="no-sp">Siguiente paso</label>
      <input id="no-sp" className="gx-input" value={f.siguiente_paso} onChange={set('siguiente_paso')} placeholder="Ej.: Enviar propuesta" />
      {err && <p className="gx-small gx-neg">{err}</p>}
      <div className="gx-head-actions"><button type="submit" className="gx-btn gx-btn--primary" disabled={busy}>{busy ? 'Creando…' : 'Crear'}</button></div>
    </form>
  );
}

export function EditarSeguimiento({ o, lineas }) {
  const router = useRouter();
  const inicial = { siguiente_paso: o.siguiente_paso ?? '', fecha_siguiente_paso: o.fecha_siguiente_paso ?? '', monto_estimado: o.monto_estimado == null ? '' : String(o.monto_estimado / 100), fecha_cierre_estimada: o.fecha_cierre_estimada ?? '', linea_negocio_id: o.linea_negocio_id ?? '', motivo_perdida: o.motivo_perdida ?? '' };
  const [f, set] = useForm(inicial);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(null);
  const cambios = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== inicial[k]));
  async function guardar(e) {
    e.preventDefault(); setBusy(true); setMsg(null);
    const body = { ...cambios };
    if ('monto_estimado' in body) body.monto_estimado = body.monto_estimado === '' ? null : Math.round(Number(String(body.monto_estimado).replace(',', '.')) * 100);
    try { await enviar(`/api/gestion/oportunidades/${o.id}`, 'PATCH', body); setMsg('Guardado.'); router.refresh(); } catch (x) { setMsg(x.message); } finally { setBusy(false); }
  }
  return (
    <form className="gx-card gx-form" onSubmit={guardar}>
      <div className="gx-card-head"><h2>Seguimiento</h2></div>
      <label htmlFor="es-sp">Siguiente paso</label><input id="es-sp" className="gx-input" value={f.siguiente_paso} onChange={set('siguiente_paso')} />
      <label htmlFor="es-fsp">Fecha del siguiente paso</label><input id="es-fsp" type="date" className="gx-input" value={f.fecha_siguiente_paso} onChange={set('fecha_siguiente_paso')} />
      <label htmlFor="es-mon">Monto estimado (USD)</label><input id="es-mon" className="gx-input" inputMode="decimal" value={f.monto_estimado} onChange={set('monto_estimado')} />
      <label htmlFor="es-cie">Cierre estimado</label><input id="es-cie" type="date" className="gx-input" value={f.fecha_cierre_estimada} onChange={set('fecha_cierre_estimada')} />
      <label htmlFor="es-lin">Línea de negocio</label><select id="es-lin" className="gx-select" value={f.linea_negocio_id} onChange={set('linea_negocio_id')}><option value="">Sin definir</option>{lineas.map((l) => <option key={l.id} value={l.id}>{l.nombre}</option>)}</select>
      {o.etapa_id === 'perdida' && <><label htmlFor="es-mot">Motivo de pérdida</label><input id="es-mot" className="gx-input" value={f.motivo_perdida} onChange={set('motivo_perdida')} /></>}
      <div className="gx-head-actions"><button type="submit" className="gx-btn gx-btn--primary" disabled={busy || !Object.keys(cambios).length}>{busy ? 'Guardando…' : 'Guardar'}</button>{msg && <span className="gx-small" role="status">{msg}</span>}</div>
    </form>
  );
}

const ESTADOS_PROP = [['borrador', 'Borrador'], ['enviada', 'Enviada'], ['aceptada', 'Aceptada'], ['rechazada', 'Rechazada']];

export function Propuestas({ oportunidadId, propuestas }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [f, set, setF] = useForm({ monto: '', estado: 'borrador', archivo_url: '', fecha_envio: '' });
  const [err, setErr] = useState(null);
  async function crear(e) {
    e.preventDefault(); setErr(null);
    try { await enviar(`/api/gestion/oportunidades/${oportunidadId}/propuestas`, 'POST', f); setAbierto(false); setF({ monto: '', estado: 'borrador', archivo_url: '', fecha_envio: '' }); router.refresh(); } catch (x) { setErr(x.message); }
  }
  async function cambiar(id, estado) {
    try { await enviar(`/api/gestion/propuestas/${id}`, 'PATCH', { estado, ...(estado === 'enviada' ? { fecha_envio: hoy() } : {}) }); router.refresh(); } catch (x) { setErr(x.message); }
  }
  return (
    <section className="gx-card">
      <div className="gx-card-head"><h2>Propuestas</h2>{!abierto && <button type="button" className="gx-link-btn" onClick={() => setAbierto(true)}>+ Nueva versión</button>}</div>
      {propuestas.length === 0 && !abierto && <p className="gx-muted">Sin propuestas registradas.</p>}
      {propuestas.map((p) => (
        <div key={p.id} className="gx-row">
          <span><strong>v{p.version}</strong> · {p.monto == null ? 'sin monto' : `USD ${fmt(p.monto)}`}{p.fecha_envio ? ` · enviada ${p.fecha_envio}` : ''}{p.archivo_url && <> · <a href={p.archivo_url} target="_blank" rel="noreferrer">Documento</a></>}</span>
          <label className="gx-mover"><span className="gx-sr">Estado de la v{p.version}</span>
            <select className="gx-select" value={p.estado} onChange={(e) => cambiar(p.id, e.target.value)}>{ESTADOS_PROP.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        </div>
      ))}
      {abierto && (
        <form className="gx-form gx-mt" onSubmit={crear}>
          <div className="gx-form-2">
            <div><label htmlFor="pr-mon">Monto (USD)</label><input id="pr-mon" className="gx-input" inputMode="decimal" value={f.monto} onChange={set('monto')} /></div>
            <div><label htmlFor="pr-est">Estado</label><select id="pr-est" className="gx-select" value={f.estado} onChange={set('estado')}>{ESTADOS_PROP.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <div><label htmlFor="pr-fe">Fecha de envío</label><input id="pr-fe" type="date" className="gx-input" value={f.fecha_envio} onChange={set('fecha_envio')} /></div>
            <div><label htmlFor="pr-url">Enlace al documento</label><input id="pr-url" className="gx-input" value={f.archivo_url} onChange={set('archivo_url')} placeholder="https://docs.google.com/…" /></div>
          </div>
          {f.estado === 'enviada' && <p className="gx-small">Al guardarla como enviada, la oportunidad pasa a «Presentada» si estaba en una etapa anterior.</p>}
          <div className="gx-head-actions"><button type="submit" className="gx-btn gx-btn--primary">Guardar</button><button type="button" className="gx-link-btn" onClick={() => setAbierto(false)}>Cancelar</button></div>
        </form>
      )}
      {err && <p className="gx-small gx-neg">{err}</p>}
    </section>
  );
}

const TIPOS_ACT = [['llamada', 'Llamada'], ['reunion', 'Reunión'], ['correo', 'Correo'], ['whatsapp', 'WhatsApp'], ['nota', 'Nota'], ['otro', 'Otro']];

export function RegistrarActividad({ clienteId = null, oportunidadId = null, conSiguientePaso = false }) {
  const router = useRouter();
  const [f, set, setF] = useForm({ tipo: 'llamada', fecha: hoy(), descripcion: '', proximo_seguimiento: '', siguiente_paso: '', fecha_siguiente_paso: '' });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  async function guardar(e) {
    e.preventDefault(); setBusy(true); setErr(null);
    const body = { ...f, cliente_id: clienteId, oportunidad_id: oportunidadId };
    if (!conSiguientePaso) { delete body.siguiente_paso; delete body.fecha_siguiente_paso; }
    try { await enviar('/api/gestion/actividades', 'POST', body); setF({ ...f, descripcion: '', proximo_seguimiento: '', siguiente_paso: '', fecha_siguiente_paso: '' }); router.refresh(); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <form className="gx-form" onSubmit={guardar}>
      <div className="gx-form-2">
        <div><label htmlFor={`ac-t-${oportunidadId ?? clienteId}`}>Tipo</label><select id={`ac-t-${oportunidadId ?? clienteId}`} className="gx-select" value={f.tipo} onChange={set('tipo')}>{TIPOS_ACT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <div><label htmlFor={`ac-f-${oportunidadId ?? clienteId}`}>Fecha</label><input id={`ac-f-${oportunidadId ?? clienteId}`} type="date" className="gx-input" value={f.fecha} onChange={set('fecha')} /></div>
      </div>
      <label htmlFor={`ac-d-${oportunidadId ?? clienteId}`}>Qué pasó</label>
      <textarea id={`ac-d-${oportunidadId ?? clienteId}`} rows={2} className="gx-input" value={f.descripcion} onChange={set('descripcion')} required />
      {conSiguientePaso ? (
        <div className="gx-form-2">
          <div><label htmlFor="ac-sp">Nuevo siguiente paso</label><input id="ac-sp" className="gx-input" value={f.siguiente_paso} onChange={set('siguiente_paso')} /></div>
          <div><label htmlFor="ac-fsp">Para cuándo</label><input id="ac-fsp" type="date" className="gx-input" value={f.fecha_siguiente_paso} onChange={set('fecha_siguiente_paso')} /></div>
        </div>
      ) : (
        <><label htmlFor={`ac-ps-${clienteId}`}>Próximo seguimiento (opcional)</label><input id={`ac-ps-${clienteId}`} type="date" className="gx-input" value={f.proximo_seguimiento} onChange={set('proximo_seguimiento')} /></>
      )}
      {err && <p className="gx-small gx-neg">{err}</p>}
      <div className="gx-head-actions"><button type="submit" className="gx-btn gx-btn--primary" disabled={busy || !f.descripcion.trim()}>{busy ? 'Guardando…' : 'Registrar'}</button></div>
    </form>
  );
}

// Flujo «Ganada → contrato → proyecto»: el sistema propone, la persona ajusta y confirma.
export function Ganar({ oportunidadId, abrirAlCargar = false }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(abrirAlCargar);
  const [p, setP] = useState(null);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  useEffect(() => {
    if (!abierto || p) return;
    fetch(`/api/gestion/oportunidades/${oportunidadId}/ganar`).then((r) => r.json()).then((d) => {
      setP(d);
      setF({ crearContrato: !d.yaTiene?.contratos, crearProyecto: !d.yaTiene?.proyectos, contrato: { ...d.contrato, monto: d.contrato.monto == null ? '' : String(d.contrato.monto / 100) }, proyecto: d.proyecto });
    }).catch(() => setErr('No se pudo preparar la propuesta.'));
  }, [abierto, p, oportunidadId]);
  const setC = (k) => (e) => setF((x) => ({ ...x, contrato: { ...x.contrato, [k]: e.target.value } }));
  async function confirmar() {
    setBusy(true); setErr(null);
    try { await enviar(`/api/gestion/oportunidades/${oportunidadId}/ganar`, 'POST', f); setAbierto(false); router.replace(window.location.pathname); router.refresh(); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  if (!abierto) return <button type="button" className="gx-btn gx-btn--primary" onClick={() => setAbierto(true)}>Marcar como ganada</button>;
  return (
    <section className="gx-card gx-form gx-ganar" aria-label="Cerrar como ganada">
      <div className="gx-card-head"><h2>Ganada: ¿creamos el contrato y el proyecto?</h2><button type="button" className="gx-link-btn" onClick={() => setAbierto(false)}>✕</button></div>
      {!f ? <p className="gx-muted">Preparando…</p> : (
        <>
          <label className="gx-check-toggle"><input type="checkbox" checked={f.crearContrato} onChange={(e) => setF({ ...f, crearContrato: e.target.checked })} /> Crear contrato{p.yaTiene.contratos ? ` (ya tiene ${p.yaTiene.contratos})` : ''}</label>
          {f.crearContrato && (
            <div className="gx-form-2">
              <div><label htmlFor="ga-nom">Nombre</label><input id="ga-nom" className="gx-input" value={f.contrato.nombre} onChange={setC('nombre')} /></div>
              <div><label htmlFor="ga-tip">Tipo</label><select id="ga-tip" className="gx-select" value={f.contrato.tipo} onChange={setC('tipo')}><option value="mensual">Mensual recurrente</option><option value="cerrado">Proyecto cerrado</option><option value="hitos">Por hitos</option></select></div>
              <div><label htmlFor="ga-mon">{f.contrato.tipo === 'mensual' ? 'Monto mensual (USD)' : 'Monto total (USD)'}</label><input id="ga-mon" className="gx-input" inputMode="decimal" value={f.contrato.monto} onChange={setC('monto')} /></div>
              <div><label htmlFor="ga-ini">Inicio</label><input id="ga-ini" type="date" className="gx-input" value={f.contrato.fecha_inicio ?? ''} onChange={setC('fecha_inicio')} /></div>
              <div><label htmlFor="ga-fin">Fin (opcional)</label><input id="ga-fin" type="date" className="gx-input" value={f.contrato.fecha_fin ?? ''} onChange={setC('fecha_fin')} /></div>
            </div>
          )}
          <label className="gx-check-toggle"><input type="checkbox" checked={f.crearProyecto} onChange={(e) => setF({ ...f, crearProyecto: e.target.checked })} /> Crear proyecto{p.yaTiene.proyectos ? ` (ya tiene ${p.yaTiene.proyectos})` : ''}</label>
          {f.crearProyecto && <><label htmlFor="ga-pro">Nombre del proyecto</label><input id="ga-pro" className="gx-input" value={f.proyecto.nombre} onChange={(e) => setF({ ...f, proyecto: { ...f.proyecto, nombre: e.target.value } })} /></>}
          <p className="gx-small">La oportunidad queda Ganada y, si el cliente era prospecto, pasa a activo. El proyecto nace «por empezar»; su ejecución se lleva en Kai.</p>
          {err && <p className="gx-small gx-neg">{err}</p>}
          <div className="gx-head-actions"><button type="button" className="gx-btn gx-btn--primary" disabled={busy} onClick={confirmar}>{busy ? 'Guardando…' : 'Confirmar'}</button><button type="button" className="gx-link-btn" onClick={() => setAbierto(false)}>Cancelar</button></div>
        </>
      )}
    </section>
  );
}

export function EstadoContrato({ id, estado }) {
  const router = useRouter();
  return (
    <label className="gx-mover"><span className="gx-sr">Estado del contrato</span>
      <select className="gx-select" defaultValue={estado} onChange={async (e) => {
        try { await enviar(`/api/gestion/contratos/${id}`, 'PATCH', { estado: e.target.value }); router.refresh(); } catch (x) { window.alert(x.message); }
      }}>
        <option value="activo">Activo</option><option value="pausado">Pausado</option><option value="terminado">Terminado</option>
      </select>
    </label>
  );
}
