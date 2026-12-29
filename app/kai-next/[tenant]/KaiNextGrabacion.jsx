'use client';

import { useEffect, useMemo, useState } from 'react';
import KaiNextSidebar from './KaiNextSidebar';
import { Avatar, KAI_STATUS, KaiAnalysisBlocks, summaryText } from './KaiNextMeetings';
import { fmtDuration, sessionBadge, useMounted } from './KaiNextGrabaciones';
import { friendlySessionError, isNoRecording } from '@/lib/kaiNext/sessionErrors';

// Detalle de una grabación de Kai (lib/kaiNext/kaiSessions.js): resumen, decisiones, tareas y
// conocimiento (editables solo en la sesión vigente de la reunión), transcripción con búsqueda,
// quién habló y cuánto, y las pausas pedidas con #KaiStop.

const clock = (sec) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
};
const toSec = (t) => t.split(':').map(Number).reduce((acc, n) => acc * 60 + n, 0);

// "[1:03:12] Nombre: texto" → [{ who, sec, text }]
function parseTranscript(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\[(\d+(?::\d{2}){1,2})\]\s*([^:]+):\s?(.*)$/);
    if (m) out.push({ who: m[2].trim(), sec: toSec(m[1]), text: m[3] });
    else if (line.trim() && out.length) out[out.length - 1].text += ` ${line.trim()}`;
  }
  return out;
}

function Highlight({ text, q }) {
  if (!q) return text;
  const parts = [];
  const lower = text.toLowerCase();
  let i = 0;
  for (let j = lower.indexOf(q, i); j !== -1; j = lower.indexOf(q, i)) {
    if (j > i) parts.push(text.slice(i, j));
    parts.push(<mark key={j}>{text.slice(j, j + q.length)}</mark>);
    i = j + q.length;
  }
  parts.push(text.slice(i));
  return parts;
}

function Transcript({ lines, recHref }) {
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const q = query.trim().toLowerCase();
  const matches = q ? lines.filter((l) => l.text.toLowerCase().includes(q) || l.who.toLowerCase().includes(q)) : lines;
  const LIMIT = 60;
  const shown = q || all ? matches : matches.slice(0, LIMIT);
  return (
    <section className="knx-grab-card">
      <div className="knx-grab-card-h">
        <h2>Transcripción</h2>
        <input type="search" placeholder="Buscar en la conversación" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Buscar en la transcripción" />
      </div>
      {q && <p className="knx-kai-meet-p">{matches.length ? `${matches.length} momento${matches.length === 1 ? '' : 's'} con «${query.trim()}».` : `Nadie dijo «${query.trim()}».`}</p>}
      <ol className="knx-grab-transcript">
        {shown.map((l, i) => (
          <li key={`${l.sec}-${i}`}>
            <Avatar name={l.who} size={24} />
            <div>
              <div className="knx-grab-transcript-h">
                <b>{l.who}</b>
                {recHref && <a href={`${recHref}&t=${l.sec}`} target="_blank" rel="noreferrer" title="Ver este momento de la grabación">{clock(l.sec)}</a>}
              </div>
              <p><Highlight text={l.text} q={q} /></p>
            </div>
          </li>
        ))}
      </ol>
      {!q && !all && matches.length > LIMIT && (
        <button type="button" className="knx-canvas-mini knx-grab-more" onClick={() => setAll(true)}>Ver toda la conversación ({matches.length - LIMIT} intervenciones más)</button>
      )}
    </section>
  );
}

export default function KaiNextGrabacion({ tenant, tenantName, basePath, userName, userHandle, userEmail, isTeamUser, botId, initial, canManage, canRetry = false }) {
  const [loggingOut, setLoggingOut] = useState(false);
  const [chats, setChats] = useState([]);
  const [data, setData] = useState(initial);
  const [roster, setRoster] = useState([]);
  const [projects, setProjects] = useState([]);
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [retryErr, setRetryErr] = useState(null);
  // Volver a procesar la grabación (Recall la guarda 7 días). Corre en el servidor: la página solo
  // consulta cómo va, y se puede cerrar.
  const retry = async () => {
    setSending(true); setRetryErr(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/kai-sessions/${botId}`, { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'No se pudo reintentar. Prueba de nuevo en unos minutos.');
      await reload();
    } catch (e) {
      setRetryErr(e.message);
    } finally {
      setSending(false);
    }
  };
  const { session, meeting } = data;
  const mounted = useMounted();

  useEffect(() => {
    fetch(`/api/kai-next/${tenant}`).then((r) => r.json()).then((d) => setChats(d.conversations ?? [])).catch(() => null);
    if (canManage) {
      fetch(`/api/kai/${tenant}/team-roster`).then((r) => r.json()).then((d) => setRoster(d.roster ?? [])).catch(() => null);
      fetch(`/api/kai-next/${tenant}/projects`).then((r) => r.json()).then((d) => setProjects(d.projects ?? [])).catch(() => null);
    }
  }, [tenant, canManage]);

  const reload = () => fetch(`/api/kai-next/${tenant}/kai-sessions/${botId}`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setData(d); }).catch(() => null);
  // En curso: se refresca solo hasta que el resumen esté listo.
  // Y mientras Kai reprocesa la grabación.
  const processingNow = !!data.retrying;
  useEffect(() => {
    if (!session.live && !processingNow) return undefined;
    const id = setInterval(() => { if (!document.hidden) reload(); }, processingNow ? 10000 : 15000);
    return () => clearInterval(id);
  }, [session.live, processingNow, botId]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const lines = useMemo(() => parseTranscript(session.transcript), [session.transcript]);
  // Cuánto habló cada persona (por palabras): da una idea de quién llevó la reunión.
  const talk = useMemo(() => {
    const words = new Map();
    for (const l of lines) words.set(l.who, (words.get(l.who) ?? 0) + l.text.split(/\s+/).filter(Boolean).length);
    const total = [...words.values()].reduce((a, b) => a + b, 0) || 1;
    return [...words.entries()].map(([who, n]) => ({ who, pct: Math.round((n / total) * 100) })).sort((a, b) => b.pct - a.pct);
  }, [lines]);

  const a = session.analysis;
  const recHref = session.status === 'done' || session.driveUrl ? `/api/kai-next/${tenant}/kai-sessions/${botId}?recording=1` : null;
  const when = new Date(session.recordedAt || session.joinAt || session.processedAt || Date.now());
  const durationSec = lines.length ? lines[lines.length - 1].sec - lines[0].sec : null;
  const [badge, badgeCls] = sessionBadge({ ...session, summary: a?.summary, noSpeech: a?.noSpeech, substantive: a ? !!a.hasSubstantiveContent : null });
  const fmtHour = (iso) => (!iso ? null : mounted ? new Date(iso).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : '\u00a0');
  const dateLine = mounted ? [
    when.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' }),
    fmtHour(when.toISOString()),
    fmtDuration(durationSec),
  ].filter(Boolean).join(' · ') : '\u00a0';

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(summaryText({ title: session.title, start: when.toISOString() }, a));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* sin permiso de portapapeles */ }
  };

  const liveHint = session.live ? KAI_STATUS[session.status]?.[1] : null;

  return (
    <div className="knx-shell">
      <KaiNextSidebar
        tenant={tenant} tenantName={tenantName} userName={userName} userHandle={userHandle}
        isTeamUser={isTeamUser} basePath={basePath} chats={chats}
        onDeleteChat={handleDeleteChat} onLogout={handleLogout} loggingOut={loggingOut} active="grabaciones"
      />
      <main className="knx-main">
        <div className="knx-analisis-page knx-grab-page">
          <a className="knx-grab-back" href={`${basePath}/${tenant}/grabaciones`}>← Grabaciones</a>

          <header className="knx-grab-detail-h">
            <div>
              <h1>{session.title}</h1>
              <p>{dateLine.charAt(0).toUpperCase() + dateLine.slice(1)}</p>
              <div className="knx-grab-row-meta">
                <span className={`knx-rsvp-badge ${badgeCls}`}>{badge}</span>
                {session.projectName && <a className="knx-grab-chip" href={`${basePath}/${tenant}/proyectos?p=${session.projectId}`}>{session.projectName}</a>}
                {session.tipo && <span className="knx-grab-chip">{session.tipo === 'cliente' ? 'Cliente' : 'Equipo'}</span>}
                {session.fromUrl && <span className="knx-grab-chip">Por link</span>}
              </div>
            </div>
            <div className="knx-grab-detail-actions">
              {recHref && <a className="knx-new-chat" href={recHref} target="_blank" rel="noreferrer">Ver grabación</a>}
              {a?.summary && <button type="button" className="knx-canvas-mini" onClick={copySummary}>{copied ? 'Copiado ✓' : 'Copiar resumen'}</button>}
              {meeting && !meeting.fromUrl && <a className="knx-canvas-mini" href={`${basePath}/${tenant}/meetings?m=${meeting.id}`}>Ver en el calendario</a>}
            </div>
          </header>

          <div className="knx-grab-detail">
            <div className="knx-grab-detail-main">
              {session.live && (
                <section className="knx-grab-card knx-grab-live">
                  <span className="knx-grab-dot" aria-hidden="true" />
                  <div>
                    <b>{KAI_STATUS[session.status]?.[0] ?? 'En curso'}</b>
                    {liveHint && <p className="knx-kai-meet-p">{liveHint}</p>}
                    <p className="knx-kai-meet-p">Cuando la reunión termine, aquí aparecen el resumen, las tareas y la transcripción.</p>
                  </div>
                </section>
              )}
              {processingNow ? (
                <section className="knx-grab-card knx-grab-live">
                  <span className="knx-grab-dot" aria-hidden="true" />
                  <div>
                    <b>Procesando la grabación</b>
                    <p className="knx-kai-meet-p">Kai está armando el resumen. Puede tardar unos minutos; no hace falta que dejes esta página abierta: el resumen llega por correo.</p>
                  </div>
                </section>
              ) : !session.live && (session.status === 'error' || session.status === 'processing' || (!session.analysis && !session.summaryOnly)) && (() => {
                const msg = session.status === 'error' ? friendlySessionError(session.error) : null;
                const noRecording = msg && isNoRecording(msg);
                const autoRetry = session.retryAt && !noRecording;
                return (
                  <section className="knx-grab-card knx-grab-retry">
                    <p className="knx-kai-meet-p">
                      {autoRetry
                        ? `Kai tuvo un problema al procesar esta grabación y la vuelve a intentar sola${mounted ? ` cerca de las ${new Date(session.retryAt).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}` : ''}. Si no lo logra, te avisamos por correo.`
                        : noRecording ? `${msg} No hay resumen de esta sesión.`
                        : msg ? `${msg} Puedes reintentarlo mientras la grabación siga disponible (7 días desde la reunión).`
                        : 'Esta sesión todavía no tiene resumen.'}
                    </p>
                    {canRetry && !noRecording && (
                      <button type="button" className="knx-new-chat" onClick={retry} disabled={sending}>{sending ? 'Enviando…' : autoRetry ? 'Reintentar ahora' : 'Reintentar'}</button>
                    )}
                    {retryErr && <p className="knx-canvas-error">{retryErr}</p>}
                  </section>
                );
              })()}
              {session.summaryOnly && <p className="knx-kai-meet-p">De esta sesión solo quedó el resumen: es anterior a que Kai guardara cada sesión completa.</p>}
              {a?.noSpeech && <p className="knx-kai-meet-p">Kai estuvo en la reunión, pero nadie habló: no hay nada que resumir.</p>}
              {a && !a.noSpeech && !a.hasSubstantiveContent && !session.summaryOnly && <p className="knx-kai-meet-p">La grabación no tuvo conversación de fondo (¿una prueba?). No se mandó resumen.</p>}

              {a?.summary && (
                <section className="knx-grab-card">
                  <h2>Resumen</h2>
                  <p className="knx-grab-summary">{a.summary}</p>
                </section>
              )}

              {a && !session.summaryOnly && (a.decisions?.length || a.tasks?.length || a.knowledge?.length || a.contradictions?.length) ? (
                <section className="knx-grab-card knx-grab-analysis">
                  {!data.editable && !session.summaryOnly && meeting?.kai?.processedBotId && meeting.kai.processedBotId !== session.botId && (
                    <p className="knx-kai-meet-p">Esta es una sesión anterior de la reunión: las tareas y el conocimiento se gestionan en la sesión más reciente.</p>
                  )}
                  <KaiAnalysisBlocks
                    tenant={tenant} meetingId={session.meetingId} meeting={meeting ?? { title: session.title, projectId: session.projectId }}
                    analysis={a} recHref={recHref ?? '#?'} canManage={canManage}
                    roster={roster} projects={projects} userName={userName} userEmail={userEmail}
                    onChanged={reload}
                  />
                </section>
              ) : null}

              {lines.length > 0 && <Transcript lines={lines} recHref={recHref} />}
            </div>

            <aside className="knx-grab-detail-side">
              {talk.length > 0 && (
                <section className="knx-grab-card">
                  <h2>Quién habló</h2>
                  <ul className="knx-grab-talk">
                    {talk.map((t) => (
                      <li key={t.who}>
                        <Avatar name={t.who} size={22} />
                        <span>{t.who}</span>
                        <em>{t.pct}%</em>
                        <i style={{ width: `${Math.max(t.pct, 2)}%` }} aria-hidden="true" />
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {!talk.length && session.speakers?.length > 0 && (
                <section className="knx-grab-card">
                  <h2>Quién habló</h2>
                  <ul className="knx-grab-people">{session.speakers.map((n) => <li key={n}><Avatar name={n} size={22} /> {n}</li>)}</ul>
                </section>
              )}
              {session.pauses?.length > 0 && (
                <section className="knx-grab-card">
                  <h2>Pausas</h2>
                  <ul className="knx-grab-pauses">
                    {session.pauses.map((p, i) => (
                      <li key={i}>
                        <b>{fmtHour(p.from)}{p.to ? ` – ${fmtHour(p.to)}` : ' – sin retomar'}</b>
                        <span>Pausó {p.by}{p.resumedBy ? ` · retomó ${p.resumedBy}` : ''}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="knx-kai-meet-p">Lo que se dijo en pausa no quedó grabado.</p>
                </section>
              )}
              {session.attendees?.length > 0 && (
                <section className="knx-grab-card">
                  <h2>Invitados</h2>
                  <ul className="knx-grab-people">{session.attendees.map((x) => <li key={x.email}><Avatar name={x.name || x.email} size={22} /> {x.name || x.email}</li>)}</ul>
                </section>
              )}
              <section className="knx-grab-card">
                <h2>Kai en la reunión</h2>
                <ul className="knx-grab-facts">
                  {session.recordedAt && <li><span>Empezó a grabar</span><b>{fmtHour(session.recordedAt)}</b></li>}
                  {session.conversationStartedAt && <li><span>Empezó la conversación</span><b>{fmtHour(session.conversationStartedAt)}</b></li>}
                  {session.processedAt && <li><span>Resumen listo</span><b>{fmtHour(session.processedAt)}</b></li>}
                  {session.emailedAt && <li><span>Resumen enviado por correo</span><b>{fmtHour(session.emailedAt)}</b></li>}
                  {session.createdByName && <li><span>Organizó</span><b>{session.createdByName}</b></li>}
                </ul>
              </section>
            </aside>
          </div>
        </div>
      </main>
    </div>
  );
}
