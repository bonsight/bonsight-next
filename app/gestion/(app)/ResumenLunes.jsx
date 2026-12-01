'use client';

import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

// Tarjeta «Resumen del lunes» de Advisor en Dirección (uno por semana; se puede regenerar).
export default function ResumenLunes() {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState(null);
  async function cargar(regenerar = false) {
    setBusy(true); setErr(null);
    try {
      const res = await fetch('/api/gestion/advisor/resumen', { method: regenerar ? 'POST' : 'GET' });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setD(j);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  useEffect(() => { cargar(); }, []);
  return (
    <section className="gx-card gx-resumen">
      <div className="gx-card-head">
        <h2>Resumen de la semana</h2>
        <span className="gx-head-actions">
          <span className="gx-small">Advisor{d?.semana ? ` · semana del ${d.semana.split('-').reverse().join('-')}` : ''}</span>
          <button type="button" className="gx-link-btn" disabled={busy} onClick={() => cargar(true)}>{busy ? 'Preparando…' : 'Actualizar'}</button>
        </span>
      </div>
      {busy && !d && <p className="gx-muted">Advisor está revisando la semana…</p>}
      {err && <p className="gx-small gx-neg">{err}</p>}
      {d?.texto && <div className="gx-adv-md"><ReactMarkdown remarkPlugins={[remarkGfm]}>{d.texto}</ReactMarkdown></div>}
    </section>
  );
}
