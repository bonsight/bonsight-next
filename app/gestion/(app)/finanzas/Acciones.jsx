'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

// «Sincronizar Wave» e «Importar extracto» (CSV de Bank of America).
export default function Acciones({ cuentas }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [abierto, setAbierto] = useState(false);
  const fileRef = useRef(null);
  const [cuenta, setCuenta] = useState(cuentas[0] ?? '');

  async function sincronizar() {
    setBusy('wave'); setMsg(null);
    try {
      const res = await fetch('/api/gestion/wave/sincronizar', { method: 'POST' });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setMsg(`Wave: ${d.facturasNuevas} facturas nuevas, ${d.facturasActualizadas} actualizadas, ${d.cobrosNuevos} cobros nuevos${d.clientesNuevos ? `, ${d.clientesNuevos} clientes nuevos` : ''}.${d.avisos?.length ? ` ${d.avisos.join(' ')}` : ''}`);
      router.refresh();
    } catch (err) { setMsg(err.message); } finally { setBusy(null); }
  }

  async function importar(e) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    setBusy('banco'); setMsg(null);
    const fd = new FormData(); fd.append('archivo', file); fd.append('cuenta', cuenta);
    try {
      const res = await fetch('/api/gestion/banco/importar', { method: 'POST', body: fd });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setMsg(`Extracto: ${d.nuevas} líneas nuevas (${d.duplicadas} ya estaban). ${d.conciliadasWave} cobros de Wave conciliados, ${d.sugeridas} con categoría sugerida, ${d.sinRegla} sin regla.${d.quiebres ? ` Ojo: ${d.quiebres} saltos de saldo, puede faltar una fila.` : ''}`);
      setAbierto(false);
      router.refresh();
    } catch (err) { setMsg(err.message); } finally { setBusy(null); }
  }

  return (
    <div className="gx-acciones">
      <div className="gx-head-actions">
        <button type="button" className="gx-btn" disabled={!!busy} onClick={sincronizar}>{busy === 'wave' ? 'Sincronizando…' : 'Sincronizar Wave'}</button>
        <button type="button" className="gx-btn gx-btn--primary" disabled={!!busy} onClick={() => setAbierto((v) => !v)} aria-expanded={abierto}>Importar extracto</button>
      </div>
      {abierto && (
        <form className="gx-card gx-import" onSubmit={importar}>
          <label htmlFor="cuenta">Cuenta</label>
          <select id="cuenta" className="gx-select" value={cuenta} onChange={(e) => setCuenta(e.target.value)}>{cuentas.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <label htmlFor="archivo">Archivo CSV de Bank of America</label>
          <input id="archivo" ref={fileRef} type="file" accept=".csv,text/csv" required />
          <p className="gx-small">Lo que ya estaba importado se salta solo. Puedes subir el año completo.</p>
          <button type="submit" className="gx-btn gx-btn--primary" disabled={!!busy}>{busy === 'banco' ? 'Importando…' : 'Importar'}</button>
        </form>
      )}
      {msg && <p className="gx-msg" role="status">{msg}</p>}
    </div>
  );
}
