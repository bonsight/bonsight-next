'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { usd, num, fechaCorta } from '@/lib/gestion/formato';

// Bandeja agrupada por categoría sugerida. Se confirma un grupo entero, una selección o se cambia
// la categoría de los marcados. Todo pasa por /api/gestion/movimientos/clasificar (auditado).
export default function Bandeja({ movimientos, categorias }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(null);
  const [sel, setSel] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const nombre = Object.fromEntries(categorias.map((c) => [c.id, c.nombre]));

  const grupos = useMemo(() => {
    const m = new Map();
    for (const mv of movimientos) {
      const k = mv.categoria_sugerida ?? '';
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(mv);
    }
    return [...m.entries()].map(([k, items]) => ({ k, items, neto: items.reduce((s, x) => s + (x.tipo === 'ingreso' ? -x.monto_usd : x.monto_usd), 0) }))
      .sort((a, b) => b.items.length - a.items.length);
  }, [movimientos]);

  async function enviar(body, texto) {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch('/api/gestion/movimientos/clasificar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'No se pudo guardar.');
      setMsg(`${texto}: ${d.actualizados} movimientos${d.bloqueados ? ` (${d.bloqueados} no se tocaron porque su mes está cerrado)` : ''}.`);
      setSel(new Set());
      router.refresh();
    } catch (err) { setMsg(err.message); } finally { setBusy(false); }
  }

  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  if (!movimientos.length) return <div className="gx-card gx-empty"><strong>Todo clasificado.</strong><p className="gx-muted">Cuando importes un extracto nuevo, lo que falte aparecerá acá.</p></div>;

  return (
    <div className="gx-stack">
      {msg && <p className="gx-msg" role="status">{msg}</p>}
      {sel.size > 0 && (
        <div className="gx-selbar">
          <span>{sel.size} seleccionados</span>
          <label className="gx-sr" htmlFor="cat-sel">Cambiar a</label>
          <select id="cat-sel" className="gx-select" defaultValue="" disabled={busy}
            onChange={(e) => e.target.value && enviar({ ids: [...sel], categoriaId: e.target.value }, `Clasificados como ${nombre[e.target.value]}`)}>
            <option value="" disabled>Clasificar como…</option>
            {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
          <button type="button" className="gx-btn" disabled={busy} onClick={() => enviar({ ids: [...sel], usarSugerida: true }, 'Confirmados')}>Confirmar sugerencia</button>
          <button type="button" className="gx-link-btn" onClick={() => setSel(new Set())}>Quitar selección</button>
        </div>
      )}
      {grupos.map((g) => (
        <section key={g.k} className="gx-card gx-group">
          <div className="gx-group-head">
            <button type="button" className="gx-group-toggle" aria-expanded={abierto === g.k} onClick={() => setAbierto(abierto === g.k ? null : g.k)}>
              <span className="gx-group-title">{g.k ? nombre[g.k] : 'Sin sugerencia'}</span>
              <span className="gx-muted">{g.items.length} movimientos · {usd(g.neto)}</span>
              <span aria-hidden="true">{abierto === g.k ? '▴' : '▾'}</span>
            </button>
            {g.k && <button type="button" className="gx-btn gx-btn--primary" disabled={busy} onClick={() => enviar({ ids: g.items.map((x) => x.id), usarSugerida: true }, `Confirmados como ${nombre[g.k]}`)}>Confirmar los {g.items.length}</button>}
          </div>
          {abierto === g.k && (
            <div className="gx-table-wrap">
              <table className="gx-table">
                <thead><tr><th><span className="gx-sr">Seleccionar</span></th><th>Fecha</th><th>Descripción</th><th>Tercero</th><th>Cuenta</th><th className="gx-r">USD</th></tr></thead>
                <tbody>
                  {g.items.map((m) => (
                    <tr key={m.id}>
                      <td><input type="checkbox" aria-label={`Seleccionar ${m.codigo}`} checked={sel.has(m.id)} onChange={() => toggle(m.id)} /></td>
                      <td className="gx-nowrap">{fechaCorta(m.fecha)}</td>
                      <td><div className="gx-desc">{m.descripcion}</div>{m.notas && <div className="gx-small">{m.notas}</div>}</td>
                      <td>{m.colaborador ?? m.licencia ?? m.cliente ?? m.tercero ?? '—'}{m.parte_relacionada && <span className="gx-tag">Parte relacionada</span>}</td>
                      <td className="gx-small">{m.cuenta}</td>
                      <td className={`gx-r num ${m.tipo === 'ingreso' ? 'gx-pos' : ''}`}>{m.tipo === 'ingreso' ? '+' : '−'}{num(m.monto_usd, { dec: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
