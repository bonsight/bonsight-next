'use client';

import { useEffect, useMemo, useState } from 'react';
import KaiNextSidebar from './KaiNextSidebar';
import { Avatar, KAI_STATUS } from './KaiNextMeetings';
import { friendlySessionError } from '@/lib/kaiNext/sessionErrors';

// «Grabaciones»: cada vez que Kai estuvo en una reunión (lib/kaiNext/kaiSessions.js), con acceso
// al detalle de cada una (KaiNextGrabacion.jsx). Arriba, sumar a Kai a una reunión por su link.

const FILTERS = [
  { id: 'todas', label: 'Todas' },
  { id: 'pendientes', label: 'Con tareas por revisar' },
  { id: 'curso', label: 'En curso' },
];

// Fechas y horas van en la zona del navegador: el servidor no la conoce (y en Vercel está en UTC),
// así que se muestran recién al montar para que no choquen con lo que renderizó el servidor.
export function useMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

export function fmtDuration(sec) {
  if (sec == null || sec < 60) return null;
  const min = Math.round(sec / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

function dayLabel(iso) {
  const d = new Date(iso);
  const today = new Date();
  const key = (x) => x.toDateString();
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  if (key(d) === key(today)) return 'Hoy';
  if (key(d) === key(yesterday)) return 'Ayer';
  const label = d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

// Estado para la lista: más preciso que el de Recall cuando ya hay análisis.
export function sessionBadge(s) {
  if (s.live) return [KAI_STATUS[s.status]?.[0] ?? 'En curso', 'knx-rsvp--maybe'];
  if (s.status === 'fatal') return ['No pudo entrar', 'knx-rsvp--no'];
  if (s.status === 'error' && s.retryAt) return ['Reintentando', 'knx-rsvp--maybe'];
  if (s.status === 'error' || (s.error && !s.summary)) return ['Error', 'knx-rsvp--no'];
  if (s.noSpeech) return ['Sin conversación', 'knx-rsvp--pending'];
  if (s.substantive === false) return ['Sin contenido', 'knx-rsvp--pending'];
  return ['Listo', 'knx-rsvp--ok'];
}

function JoinByUrl({ tenant, onJoined }) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [ok, setOk] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    if (!url.trim() || busy) return;
    setBusy(true); setErr(null); setOk(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/kai-sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, title }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Kai no pudo sumarse.');
      setOk('Kai está entrando a la reunión. Si la reunión tiene sala de espera, admítelo desde la llamada.');
      setUrl(''); setTitle('');
      onJoined(data.botId);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="knx-grab-join" onSubmit={submit}>
      <div className="knx-grab-join-h">
        <span className="knx-meeting-avatar knx-kai-meet-av">K</span>
        <div>
          <b>Sumar a Kai a una reunión</b>
          <p>Pega el link de Google Meet, Zoom, Teams o Webex: Kai entra ahora, graba y al terminar te manda el resumen.</p>
        </div>
      </div>
      <div className="knx-grab-join-row">
        <input type="url" inputMode="url" placeholder="https://meet.google.com/abc-defg-hij" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Link de la reunión" required />
        <input type="text" placeholder="Nombre de la reunión (opcional)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Nombre de la reunión" maxLength={200} />
        <button type="submit" className="knx-new-chat" disabled={busy || !url.trim()}>{busy ? 'Sumando…' : 'Sumar a Kai'}</button>
      </div>
      {err && <p className="knx-canvas-error">{err}</p>}
      {ok && <p className="knx-grab-join-ok">{ok}</p>}
    </form>
  );
}

function SessionRow({ s, href, mounted }) {
  const [badge, cls] = sessionBadge(s);
  const dur = fmtDuration(s.durationSec);
  const time = !mounted ? '\u00a0' : s.at ? new Date(s.at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : '—';
  const counts = [
    s.decisions ? `${s.decisions} decisi${s.decisions === 1 ? 'ón' : 'ones'}` : null,
    s.pendingTasks ? `${s.pendingTasks} tarea${s.pendingTasks === 1 ? '' : 's'} por revisar` : s.tasks ? `${s.tasks} tarea${s.tasks === 1 ? '' : 's'}` : null,
    s.knowledge ? `${s.knowledge} aprendizaje${s.knowledge === 1 ? '' : 's'}` : null,
    s.pauses ? `${s.pauses} pausa${s.pauses === 1 ? '' : 's'}` : null,
  ].filter(Boolean);
  return (
    <a className="knx-grab-row" href={href}>
      <div className="knx-grab-row-time">
        <b>{time}</b>
        {dur && <span>{dur}</span>}
      </div>
      <div className="knx-grab-row-main">
        <div className="knx-grab-row-title">
          <span>{s.title}</span>
          <span className={`knx-rsvp-badge ${cls}`}>{badge}</span>
          {s.pendingTasks > 0 && <span className="knx-rsvp-badge knx-rsvp--maybe">Por revisar</span>}
        </div>
        {s.summary
          ? <p className="knx-grab-row-sum">{s.summary}</p>
          : s.error && <p className="knx-grab-row-sum knx-grab-row-sum--err">{s.retryAt ? 'Kai lo está reintentando.' : friendlySessionError(s.error)}</p>}
        <div className="knx-grab-row-meta">
          {s.speakers?.length > 0 && (
            <span className="knx-grab-avatars" title={s.speakers.join(', ')}>
              {s.speakers.slice(0, 4).map((n) => <Avatar key={n} name={n} size={20} />)}
              {s.speakers.length > 4 && <em>+{s.speakers.length - 4}</em>}
            </span>
          )}
          {s.projectName && <span className="knx-grab-chip">{s.projectName}</span>}
          {s.fromUrl && <span className="knx-grab-chip">Por link</span>}
          {counts.length > 0 && <span>{counts.join(' · ')}</span>}
          {s.summaryOnly && <span>Solo resumen</span>}
        </div>
      </div>
      <span className="knx-grab-row-go" aria-hidden="true">›</span>
    </a>
  );
}

export default function KaiNextGrabaciones({ tenant, tenantName, basePath, userName, userHandle, isTeamUser, canJoin, initialSessions }) {
  const [loggingOut, setLoggingOut] = useState(false);
  const [chats, setChats] = useState([]);
  const [sessions, setSessions] = useState(initialSessions ?? []);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('todas');
  const [project, setProject] = useState('');
  const mounted = useMounted();

  useEffect(() => {
    fetch(`/api/kai-next/${tenant}`).then((r) => r.json()).then((d) => setChats(d.conversations ?? [])).catch(() => null);
  }, [tenant]);

  const reload = () => fetch(`/api/kai-next/${tenant}/kai-sessions`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setSessions(d.sessions ?? []); }).catch(() => null);
  // Mientras haya una reunión en curso, la lista se refresca sola (estado, y el resumen al terminar).
  const anyLive = sessions.some((s) => s.live);
  useEffect(() => {
    if (!anyLive) return undefined;
    const id = setInterval(() => { if (!document.hidden) reload(); }, 20000);
    return () => clearInterval(id);
  }, [anyLive, tenant]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      if (isTeamUser) await fetch('/api/team/logout', { method: 'POST' });
      else await fetch(`/api/kai/${tenant}/tenant-users/me`, { method: 'DELETE' });
    } finally {
      window.location.href = `${basePath}/${tenant}`;
    }
  };
  const handleDeleteChat = async (id) => {
    await fetch(`/api/kai-next/${tenant}?conversationId=${id}`, { method: 'DELETE' });
    setChats((prev) => prev.filter((c) => c.id !== id));
  };

  const projects = useMemo(() => {
    const m = new Map();
    for (const s of sessions) if (s.projectId && s.projectName) m.set(s.projectId, s.projectName);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [sessions]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessions.filter((s) => {
      if (filter === 'pendientes' && !s.pendingTasks) return false;
      if (filter === 'curso' && !s.live) return false;
      if (project && s.projectId !== project) return false;
      if (q && !`${s.title} ${s.summary} ${(s.speakers ?? []).join(' ')} ${s.projectName ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [sessions, query, filter, project]);

  const groups = useMemo(() => {
    const out = [];
    for (const s of visible) {
      const label = !mounted ? '\u00a0' : s.at ? dayLabel(s.at) : 'Sin fecha';
      if (out[out.length - 1]?.label !== label) out.push({ label, items: [] });
      out[out.length - 1].items.push(s);
    }
    return out;
  }, [visible, mounted]);

  const done = sessions.filter((s) => !s.live && !['fatal', 'error'].includes(s.status));
  const pending = sessions.reduce((n, s) => n + (s.pendingTasks || 0), 0);

  return (
    <div className="knx-shell">
      <KaiNextSidebar
        tenant={tenant} tenantName={tenantName} userName={userName} userHandle={userHandle}
        isTeamUser={isTeamUser} basePath={basePath} chats={chats}
        onDeleteChat={handleDeleteChat} onLogout={handleLogout} loggingOut={loggingOut} active="grabaciones"
      />
      <main className="knx-main">
        <div className="knx-analisis-page knx-grab-page">
          <div className="knx-analisis-top">
            <div className="knx-analisis-head">
              <h1>Grabaciones</h1>
              <p>
                {sessions.length
                  ? `Kai estuvo en ${done.length} ${done.length === 1 ? 'reunión' : 'reuniones'}${pending ? ` · ${pending} tarea${pending === 1 ? '' : 's'} propuesta${pending === 1 ? '' : 's'} por revisar` : ''}`
                  : 'Las reuniones a las que Kai se sume aparecen aquí, con su resumen, tareas y transcripción.'}
              </p>
            </div>
          </div>

          {canJoin && <JoinByUrl tenant={tenant} onJoined={reload} />}

          {sessions.length > 0 && (
            <div className="knx-grab-filters">
              <input type="search" placeholder="Buscar por título, tema o persona" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Buscar grabaciones" />
              <div className="knx-grab-chips" role="group" aria-label="Filtrar">
                {FILTERS.map((f) => (
                  <button key={f.id} type="button" className={`knx-grab-filter${filter === f.id ? ' knx-grab-filter--on' : ''}`} onClick={() => setFilter(f.id)}>{f.label}</button>
                ))}
              </div>
              {projects.length > 0 && (
                <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Proyecto">
                  <option value="">Todos los proyectos</option>
                  {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              )}
            </div>
          )}

          {groups.map((g) => (
            <section key={g.label} className="knx-grab-group">
              <h2>{g.label}</h2>
              <div className="knx-grab-list">
                {g.items.map((s) => <SessionRow key={s.botId} s={s} mounted={mounted} href={`${basePath}/${tenant}/grabaciones/${s.botId}`} />)}
              </div>
            </section>
          ))}
          {sessions.length > 0 && !visible.length && <p className="knx-grab-empty">Ninguna grabación coincide con el filtro.</p>}
        </div>
      </main>
    </div>
  );
}
