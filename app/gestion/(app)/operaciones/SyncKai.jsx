'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function SyncKai() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function sync() {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch('/api/gestion/kai/sincronizar', { method: 'POST' });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      setMsg(`Kai: ${d.proyectos} proyectos, ${d.nuevos.length} nuevos, ${d.asignaciones} personas asignadas.${d.sinColaborador.length ? ` Sin colaborador en Gestión: ${d.sinColaborador.join(', ')}.` : ''}`);
      router.refresh();
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="gx-acciones">
      <button type="button" className="gx-btn" disabled={busy} onClick={sync}>{busy ? 'Sincronizando…' : 'Sincronizar con Kai'}</button>
      {msg && <p className="gx-msg" role="status">{msg}</p>}
    </div>
  );
}
