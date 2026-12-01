'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const SUGERENCIAS = ['¿Cómo va el mes?', '¿Qué clientes me deben y desde cuándo?', '¿Qué seguimientos tengo atrasados?', '¿Cuánto me cuesta mantener Kai al mes?'];

// Panel lateral de Advisor, disponible en todas las pantallas. Las propuestas se confirman acá.
export default function AdvisorPanel() {
  const pathname = usePathname();
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState(null);
  const [conv, setConv] = useState(null);
  const [texto, setTexto] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const finRef = useRef(null);

  useEffect(() => {
    if (!abierto || mensajes) return;
    fetch('/api/gestion/advisor').then((r) => r.json()).then((d) => { setMensajes(d.mensajes ?? []); setConv(d.conversacionId); }).catch(() => setMensajes([]));
  }, [abierto, mensajes]);
  useEffect(() => { finRef.current?.scrollIntoView({ block: 'end' }); }, [mensajes, busy]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') setAbierto(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  async function enviar(t, { nueva = false } = {}) {
    const msg = (t ?? texto).trim();
    if (!msg || busy) return;
    setBusy(true); setErr(null); setTexto('');
    setMensajes((m) => [...(nueva ? [] : m ?? []), { id: `u${Date.now()}`, rol: 'user', texto: msg }]);
    try {
      const res = await fetch('/api/gestion/advisor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mensaje: msg, conversacionId: nueva ? null : conv, nueva, pantalla: pathname }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setConv(d.conversacionId);
      setMensajes((m) => [...m, { id: `a${Date.now()}`, rol: 'assistant', texto: d.texto, propuestas: d.propuestas }]);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  async function resolver(p, accion) {
    try {
      const res = await fetch(`/api/gestion/advisor/propuestas/${p.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setMensajes((ms) => ms.map((m) => ({ ...m, propuestas: m.propuestas?.map((x) => (x.id === p.id ? { ...x, estado: d.estado } : x)) })));
      if (accion === 'confirmar') router.refresh();
    } catch (e) { setErr(e.message); }
  }

  return (
    <>
      {!abierto && <button type="button" className="gx-adv-fab" onClick={() => setAbierto(true)} aria-label="Abrir Advisor"><Chispa /> Advisor</button>}
      {abierto && (
        <aside className="gx-adv" aria-label="Advisor">
          <div className="gx-adv-head">
            <div className="gx-adv-title"><span className="gx-adv-ico"><Chispa /></span><div><strong>Advisor</strong><div className="gx-small">Tu asesor de negocio</div></div></div>
            <div className="gx-head-actions">
              {mensajes?.length > 0 && <button type="button" className="gx-link-btn" onClick={() => { setMensajes([]); setConv(null); }}>Nueva conversación</button>}
              <button type="button" className="gx-link-btn" aria-label="Cerrar" onClick={() => setAbierto(false)}>✕</button>
            </div>
          </div>
          <div className="gx-adv-body">
            {mensajes === null && <p className="gx-muted">Cargando…</p>}
            {mensajes?.length === 0 && (
              <div className="gx-adv-empty">
                <p>Pregúntame por el negocio: caja, cobros, pipeline, costos, proyectos. Respondo con los datos de Gestión y te dejo el enlace al origen.</p>
                {SUGERENCIAS.map((s) => <button key={s} type="button" className="gx-adv-sug" onClick={() => enviar(s, { nueva: true })}>{s}</button>)}
              </div>
            )}
            {mensajes?.map((m) => (
              <div key={m.id} className={`gx-adv-msg gx-adv-msg--${m.rol}`}>
                {m.rol === 'assistant' ? <div className="gx-adv-md"><ReactMarkdown remarkPlugins={[remarkGfm]}>{m.texto}</ReactMarkdown></div> : m.texto}
                {m.propuestas?.map((p) => (
                  <div key={p.id} className="gx-adv-prop">
                    <div>{p.resumen}</div>
                    {p.estado === 'pendiente' ? (
                      <div className="gx-head-actions">
                        <button type="button" className="gx-btn gx-btn--primary" onClick={() => resolver(p, 'confirmar')}>Confirmar</button>
                        <button type="button" className="gx-link-btn" onClick={() => resolver(p, 'descartar')}>Descartar</button>
                      </div>
                    ) : <span className={`gx-tag gx-tag--${p.estado === 'confirmada' ? 'green' : 'off'}`}>{p.estado === 'confirmada' ? 'Confirmada' : 'Descartada'}</span>}
                  </div>
                ))}
              </div>
            ))}
            {busy && <div className="gx-adv-msg gx-adv-msg--assistant gx-muted">Revisando los datos…</div>}
            {err && <p className="gx-login-err" role="alert">{err}</p>}
            <div ref={finRef} />
          </div>
          <form className="gx-adv-input" onSubmit={(e) => { e.preventDefault(); enviar(); }}>
            <label className="gx-sr" htmlFor="adv-q">Pregúntale a Advisor</label>
            <textarea id="adv-q" rows={2} className="gx-input" placeholder="Pregúntale a Advisor…" value={texto} disabled={busy}
              onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); } }} />
            <button type="submit" className="gx-btn gx-btn--primary" disabled={busy || !texto.trim()} aria-label="Enviar">→</button>
          </form>
        </aside>
      )}
    </>
  );
}

function Chispa() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /></svg>;
}
