'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

const fmt = (c) => (c / 100).toLocaleString('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Reparto de una factura entre proyectos: muestra lo confirmado (o lo sugerido) y permite editar.
export default function Reparto({ facturaId, movimientoId, total, moneda, partes, proyectos, preferidos = [] }) {
  const endpoint = movimientoId ? `/api/gestion/movimientos/${movimientoId}/proyectos` : `/api/gestion/facturas/${facturaId}/proyectos`;
  const key = movimientoId ?? facturaId;
  const pref = new Set(preferidos);
  const lista = [...proyectos.filter((p) => pref.has(p.id)), ...proyectos.filter((p) => !pref.has(p.id))];
  const router = useRouter();
  const confirmado = partes.length > 0 && partes.every((p) => p.confirmado);
  const [editando, setEditando] = useState(false);
  const [filas, setFilas] = useState(() => (partes.length ? partes.map((p) => ({ proyecto_id: p.proyecto_id, monto: fmt(p.monto) })) : [{ proyecto_id: '', monto: fmt(total) }]));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const cents = (s) => Math.round(Number(String(s).replace(/\./g, '').replace(',', '.')) * 100) || 0;
  const suma = filas.reduce((s, f) => s + cents(f.monto), 0);

  async function guardar(lista) {
    setBusy(true); setErr(null);
    try {
      const res = await fetch(endpoint, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ partes: lista }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setEditando(false);
      router.refresh();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  if (!editando) {
    return (
      <div className="gx-reparto">
        {partes.length === 0 && <span className="gx-small">Sin proyecto</span>}
        {partes.map((p) => <span key={p.proyecto_id} className={`gx-tag ${p.confirmado ? 'gx-tag--green' : 'gx-tag--dashed'}`}>{p.nombre}{partes.length > 1 ? ` · ${fmt(p.monto)}` : ''}</span>)}
        {partes.length > 0 && !confirmado && <button type="button" className="gx-link-btn" disabled={busy} onClick={() => guardar(partes.map((p) => ({ proyecto_id: p.proyecto_id, monto: p.monto })))}>Confirmar</button>}
        <button type="button" className="gx-link-btn" onClick={() => setEditando(true)}>{partes.length ? 'Editar' : 'Asignar'}</button>
        {err && <div className="gx-small gx-neg">{err}</div>}
      </div>
    );
  }
  return (
    <div className="gx-reparto-edit">
      {filas.map((f, i) => (
        <div key={i} className="gx-reparto-fila">
          <label className="gx-sr" htmlFor={`rp-${key}-${i}`}>Proyecto</label>
          <select id={`rp-${key}-${i}`} className="gx-select" value={f.proyecto_id} onChange={(e) => setFilas(filas.map((x, j) => (j === i ? { ...x, proyecto_id: Number(e.target.value) } : x)))}>
            <option value="">Proyecto…</option>{lista.map((p) => <option key={p.id} value={p.id}>{pref.has(p.id) ? '★ ' : ''}{p.nombre}{p.estado !== 'activo' ? ' (cerrado)' : ''}</option>)}
          </select>
          <label className="gx-sr" htmlFor={`rm-${key}-${i}`}>Monto</label>
          <input id={`rm-${key}-${i}`} className="gx-input gx-input--monto" inputMode="decimal" value={f.monto} onChange={(e) => setFilas(filas.map((x, j) => (j === i ? { ...x, monto: e.target.value } : x)))} />
          {filas.length > 1 && <button type="button" className="gx-link-btn" aria-label="Quitar" onClick={() => setFilas(filas.filter((_, j) => j !== i))}>×</button>}
        </div>
      ))}
      <div className="gx-head-actions">
        <button type="button" className="gx-link-btn" onClick={() => setFilas([...filas, { proyecto_id: '', monto: fmt(Math.max(0, total - suma)) }])}>+ Otro proyecto</button>
        <span className={`gx-small ${suma === total ? 'gx-pos' : 'gx-neg'}`}>{moneda} {fmt(suma)} de {fmt(total)}</span>
      </div>
      <div className="gx-head-actions">
        <button type="button" className="gx-btn gx-btn--primary" disabled={busy || suma !== total || filas.some((f) => !f.proyecto_id)} onClick={() => guardar(filas.map((f) => ({ proyecto_id: f.proyecto_id, monto: cents(f.monto) })))}>Guardar</button>
        <button type="button" className="gx-link-btn" onClick={() => setEditando(false)}>Cancelar</button>
      </div>
      {err && <div className="gx-small gx-neg">{err}</div>}
    </div>
  );
}
