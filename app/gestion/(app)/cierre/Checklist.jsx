'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

const LINK = { 3: '/finanzas', 4: '/por-clasificar', 5: '/finanzas' };

export default function Checklist({ estado, base }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const cerrado = estado.estado === 'cerrado';

  async function post(body) {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch('/api/gestion/cierre', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mes: estado.mes, ...body }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      router.refresh();
    } catch (err) { setMsg(err.message); } finally { setBusy(false); }
  }

  return (
    <section className="gx-card">
      {cerrado && <p className="gx-msg" role="status">Mes cerrado{estado.cerradoEn ? ` el ${new Date(estado.cerradoEn).toLocaleDateString('es-CL')}` : ''}. Está bloqueado para cambios.</p>}
      {msg && <p className="gx-login-err" role="alert">{msg}</p>}
      <ol className="gx-check">
        {estado.pasos.map((p) => (
          <li key={p.id} className={`gx-check-item${p.ok ? ' gx-check-item--ok' : ''}`}>
            <span className="gx-check-mark" aria-hidden="true">{p.ok ? '✓' : p.id}</span>
            <div className="gx-check-body">
              <div className="gx-check-title">{p.titulo} <span className="gx-tag">{p.rol}</span></div>
              <div className="gx-small">{p.detalle}</div>
              {!p.manual && <div className={`gx-small ${p.ok ? 'gx-pos' : 'gx-neg'}`}>{p.info}{!p.ok && LINK[p.id] && <> · <a href={`${base}${LINK[p.id]}`}>Resolver</a></>}</div>}
              {p.manual && p.por && <div className="gx-small">Marcado por {p.por}</div>}
            </div>
            {p.manual && p.id !== 6 && !cerrado && (
              <label className="gx-check-toggle">
                <input type="checkbox" checked={p.ok} disabled={busy} onChange={(e) => post({ accion: 'marcar', paso: p.id, ok: e.target.checked })} />
                <span>Listo</span>
              </label>
            )}
          </li>
        ))}
      </ol>
      {!cerrado && (
        <div className="gx-check-foot">
          <button type="button" className="gx-btn gx-btn--primary" disabled={busy || !estado.listo}
            onClick={() => window.confirm(`¿Cerrar el mes? Quedará bloqueado para cambios.`) && post({ accion: 'cerrar' })}>
            Cerrar el mes
          </button>
          {!estado.listo && <span className="gx-small">Completa los pasos 1 a 5 para poder cerrar.</span>}
        </div>
      )}
    </section>
  );
}
