'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

const ESTADOS = [['prospecto', 'Prospecto'], ['activo', 'Activo'], ['pausado', 'Pausado'], ['perdido', 'Perdido'], ['inactivo', 'Inactivo']];

export default function EditarCliente({ cliente, lineas }) {
  const router = useRouter();
  const [f, setF] = useState(cliente);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const cambios = Object.fromEntries(Object.entries(f).filter(([k, v]) => k !== 'id' && v !== cliente[k]));

  async function guardar(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const res = await fetch(`/api/gestion/clientes/${cliente.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cambios) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setMsg('Guardado.');
      router.refresh();
    } catch (err) { setMsg(err.message); } finally { setBusy(false); }
  }

  return (
    <form className="gx-card gx-form" onSubmit={guardar}>
      <div className="gx-card-head"><h2>Datos</h2></div>
      <label htmlFor="c-nombre">Nombre comercial</label>
      <input id="c-nombre" className="gx-input" value={f.nombre} onChange={set('nombre')} required />
      <label htmlFor="c-estado">Estado</label>
      <select id="c-estado" className="gx-select" value={f.estado} onChange={set('estado')}>{ESTADOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <label htmlFor="c-linea">Línea de negocio</label>
      <select id="c-linea" className="gx-select" value={f.linea_negocio_id} onChange={set('linea_negocio_id')}>
        <option value="">Sin definir</option>{lineas.map((l) => <option key={l.id} value={l.id}>{l.nombre}</option>)}
      </select>
      <label htmlFor="c-grupo">Grupo</label>
      <input id="c-grupo" className="gx-input" value={f.grupo} onChange={set('grupo')} placeholder="Opcional" />
      <label htmlFor="c-pais">País</label>
      <input id="c-pais" className="gx-input" value={f.pais} onChange={set('pais')} />
      <label htmlFor="c-ind">Industria</label>
      <input id="c-ind" className="gx-input" value={f.industria} onChange={set('industria')} placeholder="Opcional" />
      <label htmlFor="c-notas">Notas</label>
      <textarea id="c-notas" className="gx-input" rows={4} value={f.notas} onChange={set('notas')} />
      <div className="gx-head-actions">
        <button type="submit" className="gx-btn gx-btn--primary" disabled={busy || !Object.keys(cambios).length}>{busy ? 'Guardando…' : 'Guardar'}</button>
        {msg && <span className="gx-small" role="status">{msg}</span>}
      </div>
    </form>
  );
}
