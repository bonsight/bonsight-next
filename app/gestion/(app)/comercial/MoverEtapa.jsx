'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

// Cambio de etapa con confirmación (spec: «propone, la persona confirma»).
// Elegir «Ganada» no la mueve directo: abre el cierre (contrato + proyecto) en la ficha.
export default function MoverEtapa({ id, actual, etapas, base = '' }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function mover(e) {
    const etapa = e.target.value;
    const nombre = etapas.find((x) => x.id === etapa)?.nombre;
    if (!etapa || etapa === actual) { e.target.value = actual; return; }
    if (etapa === 'ganada') { e.target.value = actual; router.push(`${base}/comercial/${id}?ganar=1`); return; }
    if (!window.confirm(`¿Mover a «${nombre}»?`)) { e.target.value = actual; return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/gestion/oportunidades/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ etapa_id: etapa }) });
      if (!res.ok) throw new Error((await res.json()).error);
      router.refresh();
    } catch (err) { window.alert(err.message); e.target.value = actual; } finally { setBusy(false); }
  }
  return (
    <label className="gx-mover">
      <span className="gx-sr">Etapa</span>
      <select className="gx-select" defaultValue={actual} onChange={mover} disabled={busy}>
        {etapas.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
      </select>
    </label>
  );
}
