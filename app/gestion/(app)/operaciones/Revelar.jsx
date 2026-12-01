'use client';

import { useState } from 'react';

const ETIQUETA = { dni: 'Documento', banco: 'Banco', tipo_cuenta: 'Tipo de cuenta', numero_cuenta: 'Cuenta' };

// Datos bancarios enmascarados; revelarlos queda registrado en la auditoría.
export default function Revelar({ id, ultimos4 }) {
  const [datos, setDatos] = useState(null);
  const [busy, setBusy] = useState(false);
  async function revelar() {
    if (!window.confirm('Ver los datos bancarios y el documento. Esta acción queda registrada. ¿Continuar?')) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/gestion/colaboradores/${id}/sensibles`, { method: 'POST' });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setDatos(d.datos);
    } catch (err) { window.alert(err.message); } finally { setBusy(false); }
  }
  if (datos) {
    return (
      <div className="gx-small">
        {Object.entries(datos).filter(([, v]) => v).map(([k, v]) => <div key={k}>{ETIQUETA[k] ?? k}: <strong>{v}</strong></div>)}
        <button type="button" className="gx-link-btn" onClick={() => setDatos(null)}>Ocultar</button>
      </div>
    );
  }
  return (
    <span className="gx-nowrap">
      <span className="num">{ultimos4 ? `•••• ${ultimos4}` : '••••'}</span>{' '}
      <button type="button" className="gx-link-btn" disabled={busy} onClick={revelar}>Ver</button>
    </span>
  );
}
