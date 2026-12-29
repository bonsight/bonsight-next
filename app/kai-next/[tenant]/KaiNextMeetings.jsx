'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import KaiNextSidebar from './KaiNextSidebar';
import KaiNextConfirmDialog from './KaiNextConfirmDialog';
import { useSidePanelClose } from '@/lib/kaiNext/useSidePanelClose';
import { friendlySessionError } from '@/lib/kaiNext/sessionErrors';

// Pantalla propia en el sidebar (no un tab dentro de un Proyecto puntual) — agenda/registra/
// documenta reuniones del equipo de Proyecto de Desarrollo. El proyecto es OPCIONAL. Crea el
// evento real en el calendario de kai@bonsight.co (lib/kai/calendar.js) e invita de verdad por
// mail. No tiene nada que ver con "Reuniones" del Kai legacy (historial de llamadas analizadas
// por Twilio, feature totalmente distinta).
//
// "Que Kai tome notas" (auto-dial a la hora de la reunión) y la tarjeta de preparación/"Resumen
// listo" quedaron deliberadamente afuera de esta ronda — necesitan un scheduler (Vercel Cron)
// que hoy no existe en el repo, ver /Users/itriagor/.claude/plans/serene-spinning-mochi.md.

const TIPO_OPTIONS = [
  { id: 'equipo', label: 'Equipo', color: '#085041', chipBg: '#E8F4EE', border: '#3F9461' },
  { id: 'cliente', label: 'Cliente', color: '#24406B', chipBg: '#EAF0F8', border: '#4A6FA5' },
  { id: '1:1', label: '1:1', color: '#4C2F7A', chipBg: '#F1ECF8', border: '#8A63C7' },
  // No se crea desde el modal de agendar de acá — la arma el booking público del Advisor
  // (app/api/advisor/book/route.js) cuando un visitante de bonsight.co reserva una llamada.
  { id: 'prospecto', label: 'Prospecto', color: '#8A4B1F', chipBg: '#F7ECE1', border: '#C27A3C' },
];
const tipoInfo = (id) => TIPO_OPTIONS.find((t) => t.id === id) ?? TIPO_OPTIONS[0];

const AVATAR_PALETTE = ['#085041', '#4A6FA5', '#B7791F', '#2F8F8A', '#8A63C7', '#C2554B'];
function avatarColor(name) {
  const s = String(name || '');
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) % AVATAR_PALETTE.length;
  return AVATAR_PALETTE[Math.abs(hash)];
}
function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '·';
}
export function Avatar({ name, size = 24 }) {
  return (
    <span
      title={name}
      className="knx-meeting-avatar"
      style={{ width: size, height: size, background: avatarColor(name), fontSize: size * 0.4 }}
    >
      {initials(name)}
    </span>
  );
}

function fmtTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
}
function fmtDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function relTime(iso) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return 'recién';
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `hace ${hours}h`;
  return `hace ${Math.round(hours / 24)}d`;
}
function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

// Asigna columna lado a lado a cada evento que se solapa con otro, como Google Calendar — sin
// esto, dos reuniones a la misma hora se dibujaban una encima de la otra (misma posición/ancho)
// y la de abajo quedaba tapada e inclickeable. `items` debe traer `start`/`end` (Date) en cada
// elemento; devuelve los mismos elementos con `col`/`cols` agregados.
function layoutDayOverlaps(items) {
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  const clusters = [];
  let current = [];
  let currentEnd = null;
  for (const it of sorted) {
    if (current.length && it.start < currentEnd) {
      current.push(it);
      if (it.end > currentEnd) currentEnd = it.end;
    } else {
      if (current.length) clusters.push(current);
      current = [it];
      currentEnd = it.end;
    }
  }
  if (current.length) clusters.push(current);

  const result = [];
  for (const cluster of clusters) {
    const colEnds = []; // fin del último evento puesto en cada columna
    const withCol = cluster.map((it) => {
      let col = colEnds.findIndex((end) => it.start >= end);
      if (col === -1) { col = colEnds.length; colEnds.push(it.end); } else colEnds[col] = it.end;
      return { ...it, col };
    });
    const cols = colEnds.length;
    for (const it of withCol) result.push({ ...it, cols });
  }
  return result;
}
function startOfWeek(d) {
  const date = new Date(d);
  const day = date.getDay(); // 0=domingo
  const diff = day === 0 ? -6 : 1 - day; // retrocede hasta el lunes
  date.setDate(date.getDate() + diff);
  date.setHours(0, 0, 0, 0);
  return date;
}
function addDays(d, n) {
  const date = new Date(d);
  date.setDate(date.getDate() + n);
  return date;
}
function toDateInput(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Kai Next guarda UN solo evento (el "maestro") por reunión recurrente, no una fila por
// ocurrencia (ver addDevMeeting) — así que para pintarla en cada semana de la grilla hay que
// proyectar dónde cae la próxima ocurrencia a partir de la fecha original + la regla, en vez de
// filtrar por "¿el start guardado cae justo este día?". Devuelve el start/end de ESA ocurrencia
// puntual (mismo horario/duración, fecha distinta) o null si la reunión no cae ese día.
function occurrenceOn(meeting, day) {
  const start = new Date(meeting.start);
  const end = new Date(meeting.end);
  const diffDays = Math.round((startOfDayDate(day) - startOfDayDate(start)) / 86400000);
  let matches;
  if (!meeting.recurrence) {
    matches = diffDays === 0;
  } else if (meeting.recurrence.freq === 'WEEKLY') {
    matches = diffDays >= 0 && diffDays % (7 * (meeting.recurrence.interval || 1)) === 0;
  } else if (meeting.recurrence.freq === 'MONTHLY') {
    matches = diffDays >= 0 && day.getDate() === start.getDate();
  } else if (meeting.recurrence.freq === 'MONTHLY_WEEKDAY') {
    // "Último sábado del mes", etc. — mismo cálculo que monthlyWeekdayRecurrence() en
    // app/api/kai-next/[tenant]/dev-meetings/route.js (tiene que coincidir con lo que se
    // guardó al crear/editar: ordinal -1 = última aparición de ese día de semana en el mes).
    if (diffDays < 0 || day.getDay() !== meeting.recurrence.weekday) {
      matches = false;
    } else {
      const dom = day.getDate();
      const daysInMonth = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();
      const ordinal = dom + 7 > daysInMonth ? -1 : Math.ceil(dom / 7);
      matches = ordinal === meeting.recurrence.ordinal;
    }
  } else {
    matches = diffDays === 0;
  }
  if (!matches) return null;
  if (diffDays === 0) return { start, end };
  const occStart = new Date(start); occStart.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
  const occEnd = new Date(occStart.getTime() + (end - start));
  return { start: occStart, end: occEnd };
}
function startOfDayDate(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

// Cada 30min hasta 4 horas — el arrastre en la grilla semanal snapea a 30min, así que cualquier
// duración que resulte de un drag siempre tiene un option acá (antes solo había 30/60/90 y una
// selección de, por ej., 2 horas no tenía dónde mostrarse en el <select>).
const DURATION_OPTIONS = Array.from({ length: 16 }, (_, i) => (i + 1) * 30);
function durationLabel(min) {
  if (min < 60) return `${min} min`;
  const h = min / 60;
  return `${h % 1 === 0 ? h : h.toFixed(1)} hora${h !== 1 ? 's' : ''}`;
}

const REPEAT_OPTIONS = [
  { id: 'none', label: 'No se repite' },
  { id: 'weekly', label: 'Cada semana' },
  { id: 'biweekly', label: 'Cada 2 semanas' },
  { id: 'monthly', label: 'Cada mes' },
  { id: 'monthly_weekday', label: 'Cada mes (mismo día de semana)' },
];

const WEEKDAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const ORDINAL_NAMES = ['1er', '2do', '3er', '4to'];

// "Cada mes (último sábado)" en vez del label genérico — mismo cálculo que
// monthlyWeekdayRecurrence() en la ruta API, para que el selector diga exactamente lo que se va
// a guardar. Sin fecha elegida todavía, se queda con el label genérico.
function repeatOptionLabel(id, dateStr) {
  if (id !== 'monthly_weekday') return REPEAT_OPTIONS.find((r) => r.id === id)?.label ?? id;
  if (!dateStr) return 'Cada mes (mismo día de semana)';
  const d = new Date(`${dateStr}T00:00:00`);
  const dom = d.getDate();
  const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const isLast = dom + 7 > daysInMonth;
  const ordinalLabel = isLast ? 'último' : ORDINAL_NAMES[Math.ceil(dom / 7) - 1];
  return `Cada mes (${ordinalLabel} ${WEEKDAY_NAMES[d.getDay()]})`;
}

// Reemplaza el <input type="time"> nativo (el picker de columnas del navegador queda feo e
// inconsistente entre navegadores) por dos <select> simples, mismo look que el resto del form.
const TIME_HOURS = Array.from({ length: 17 }, (_, i) => String(i + 6).padStart(2, '0')); // 06..22
const TIME_MINUTES = ['00', '15', '30', '45'];
function TimeSelect({ value, onChange }) {
  const [h, m] = value ? value.split(':') : ['', ''];
  return (
    <div className="knx-time-select">
      <select value={h} onChange={(e) => onChange(`${e.target.value}:${m || '00'}`)}>
        <option value="" disabled>--</option>
        {TIME_HOURS.map((hh) => <option key={hh} value={hh}>{hh}</option>)}
      </select>
      <span>:</span>
      <select value={m} onChange={(e) => onChange(`${h || '09'}:${e.target.value}`)}>
        <option value="" disabled>--</option>
        {TIME_MINUTES.map((mm) => <option key={mm} value={mm}>{mm}</option>)}
      </select>
    </div>
  );
}

// Mismas zonas que ofrece el admin de Kai (TIMEZONE_OPTIONS en TenantDetail.jsx) — acá solo
// hace falta el label corto para mostrar junto a la hora, ej. "14:00 · Perú".
const TIMEZONE_LABELS = {
  'America/Mexico_City': 'México', 'America/Bogota': 'Colombia', 'America/Lima': 'Perú',
  'America/Caracas': 'Venezuela', 'America/Santiago': 'Chile', 'America/Argentina/Buenos_Aires': 'Argentina',
  'America/Sao_Paulo': 'Brasil', 'America/New_York': 'EE. UU. (Este)',
};
function localTimeFor(instant, timezone) {
  return instant.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', timeZone: timezone });
}

const RESPONSE_LABELS = { accepted: 'Aceptó', declined: 'Rechazó', tentative: 'Tal vez', needsAction: 'Pendiente' };
const RESPONSE_CLASS = { accepted: 'knx-rsvp--ok', declined: 'knx-rsvp--no', tentative: 'knx-rsvp--maybe', needsAction: 'knx-rsvp--pending' };

// ── Lista plana (vista "Lista") — igual que la versión anterior de Meetings ─────────────────
// Mismas 3 reglas que ofrece el selector "Repetir" del modal de agendar — acá solo hace falta
// el label de vuelta, para mostrarlo en la vista Lista y en el panel de detalle.
function recurrenceLabel(recurrence) {
  if (!recurrence) return null;
  if (recurrence.freq === 'WEEKLY') return recurrence.interval > 1 ? `Cada ${recurrence.interval} semanas` : 'Cada semana';
  if (recurrence.freq === 'MONTHLY') return 'Cada mes';
  if (recurrence.freq === 'MONTHLY_WEEKDAY') {
    const ordinalLabel = recurrence.ordinal === -1 ? 'último' : ORDINAL_NAMES[recurrence.ordinal - 1];
    return `Cada mes (${ordinalLabel} ${WEEKDAY_NAMES[recurrence.weekday]})`;
  }
  return null;
}

function MeetingCard({ meeting, onOpen }) {
  const info = tipoInfo(meeting.tipo);
  const repeat = recurrenceLabel(meeting.recurrence);
  return (
    <button type="button" className="knx-meeting-card" onClick={() => onOpen(meeting.id)}>
      <span className="knx-meeting-card-type" style={{ color: info.color, background: info.chipBg }}>{info.label}</span>
      <span className="knx-meeting-card-title">{meeting.title}{meeting.projectName && <span className="knx-canvas-ficha-progress"> · {meeting.projectName}</span>}</span>
      {repeat && <span className="knx-canvas-ficha-progress">↻ {repeat}</span>}
      <span className="knx-meeting-card-dates">{fmtDateTime(meeting.start)} → {fmtTime(meeting.end)}</span>
    </button>
  );
}

// ── Picker de asistentes: roster + externos en un solo input con chips ─────────────────────
function AttendeePicker({ roster, externalContacts = [], value, onChange, organizerName }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const selectedEmails = new Set(value.map((a) => a.email));
  // Roster primero (gente de Bonsight, con avatar/cargo), después contactos externos ya usados
  // antes en reuniones tipo Cliente (ver rememberExternalContacts) — así la próxima vez que
  // agendes con el mismo cliente no hace falta tipear el email de nuevo.
  const candidates = [
    ...roster.map((p) => ({ ...p, isExternal: false })),
    ...externalContacts.filter((c) => !roster.some((p) => p.email === c.email)).map((c) => ({ ...c, isExternal: true })),
  ];
  const term = query.trim().toLowerCase();
  // Autocomplete: solo aparece al escribir. Sin tope de resultados: la lista hace scroll, y un
  // tope dejaría a los clientes fuera porque el equipo va primero.
  const suggestions = !open || !term ? [] : candidates.filter((p) => !selectedEmails.has(p.email)
    && (p.name?.toLowerCase().includes(term) || p.email?.toLowerCase().includes(term)));
  const looksLikeEmail = /\S+@\S+\.\S+/.test(query.trim());

  const addPerson = (p) => { onChange([...value, { email: p.email, name: p.name, timezone: p.timezone ?? null, external: !!p.isExternal, optional: false }]); setQuery(''); };
  const addExternal = () => {
    const email = query.trim();
    if (!looksLikeEmail || selectedEmails.has(email)) return;
    // Un correo tipeado que ya es de alguien conocido entra como esa persona, no como externo.
    const known = candidates.find((p) => p.email?.toLowerCase() === email.toLowerCase());
    if (known) {
      if (!selectedEmails.has(known.email)) addPerson(known);
      else setQuery('');
      return;
    }
    onChange([...value, { email, name: email.split('@')[0], external: true, optional: false }]);
    setQuery('');
  };
  const submitQuery = () => {
    if (term && !looksLikeEmail && suggestions.length > 0) addPerson(suggestions[0]);
    else addExternal();
  };
  const remove = (email) => onChange(value.filter((a) => a.email !== email));
  const toggleOptional = (email) => onChange(value.map((a) => (a.email === email ? { ...a, optional: !a.optional } : a)));

  return (
    <div className="knx-attendee-picker">
      <span className="knx-attendee-chip knx-attendee-chip--organizer">
        <Avatar name={organizerName} />
        {organizerName?.split(' ')[0] ?? 'Vos'}
        <span className="knx-attendee-organizer-badge">ORGANIZA</span>
      </span>
      {value.map((a) => (
        <span key={a.email} className={`knx-attendee-chip${a.optional ? ' knx-attendee-chip--optional' : ''}`}>
          <Avatar name={a.name} />
          {a.name?.split(' ')[0] || a.email}
          <button
            type="button"
            className="knx-attendee-optional-toggle"
            aria-pressed={!!a.optional}
            title={a.optional ? 'Marcar como obligatorio' : 'Marcar como opcional'}
            onClick={() => toggleOptional(a.email)}
          >
            {a.optional ? 'Opcional' : 'Marcar opcional'}
          </button>
          <button type="button" aria-label="Quitar" onClick={() => remove(a.email)}>×</button>
        </span>
      ))}
      <div className="knx-attendee-input-wrap">
        <input
          placeholder="Agregar persona o correo"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); submitQuery(); }
            else if (e.key === ',') { e.preventDefault(); addExternal(); }
            else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
          }}
        />
        {suggestions.length > 0 && (
          <div className="knx-attendee-suggestions">
            {suggestions.map((p) => (
              <button type="button" key={p.email} onMouseDown={(e) => e.preventDefault()} onClick={() => addPerson(p)}>
                <Avatar name={p.name} size={20} /> {p.name}
                {p.cargo ? ` · ${p.cargo}` : p.isExternal ? ' · externo' : ''}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Asistente de disponibilidad: freebusy real, solo gente de Bonsight (roster) ────────────
function AvailabilityAssistant({ tenant, internalAttendees, date, duration, onPickSlot, selectedSlot }) {
  const internalEmails = internalAttendees.map((a) => a.email);
  const [busyByEmail, setBusyByEmail] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!internalEmails.length || !date) { setBusyByEmail(null); return; }
    setLoading(true);
    const dayStart = new Date(`${date}T00:00:00`);
    const timeMin = new Date(dayStart); timeMin.setHours(7, 0, 0, 0);
    const timeMax = new Date(dayStart); timeMax.setHours(19, 0, 0, 0);
    fetch(`/api/kai-next/${tenant}/dev-meetings/freebusy`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emails: internalEmails, timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString() }),
    })
      .then((r) => r.json())
      .then((d) => setBusyByEmail(d.busy ?? {}))
      .catch(() => setBusyByEmail(null))
      .finally(() => setLoading(false));
  }, [tenant, internalEmails.join(','), date]); // eslint-disable-line react-hooks/exhaustive-deps

  const suggestions = useMemo(() => {
    if (!busyByEmail || !date) return [];
    const allBusy = Object.values(busyByEmail).flatMap((b) => b.busy ?? []).map((b) => [new Date(b.start).getTime(), new Date(b.end).getTime()]);
    const slots = [];
    const dayBase = new Date(`${date}T00:00:00`);
    for (let h = 9; h <= 17 && slots.length < 3; h++) {
      const start = new Date(dayBase); start.setHours(h, 0, 0, 0);
      const end = new Date(start.getTime() + duration * 60000);
      const overlaps = allBusy.some(([bs, be]) => start.getTime() < be && end.getTime() > bs);
      if (!overlaps) slots.push({ start, end });
    }
    return slots;
  }, [busyByEmail, date, duration]);

  if (!internalEmails.length) {
    return <p className="knx-knowledge-empty">Elige asistentes de tu equipo para ver su disponibilidad.</p>;
  }
  if (!date) {
    return <p className="knx-knowledge-empty">Elige una fecha para ver horarios libres.</p>;
  }
  if (loading) return <p className="knx-knowledge-empty">Buscando horarios libres…</p>;

  return (
    <div className="knx-avail">
      <div className="knx-avail-slots">
        {suggestions.length === 0 && <p className="knx-knowledge-empty">Sin huecos libres de 1h entre las 9:00 y las 18:00 ese día.</p>}
        {suggestions.map((s, i) => {
          const picked = selectedSlot && selectedSlot.start.getTime() === s.start.getTime();
          return (
            <button type="button" key={i} className={`knx-avail-slot${picked ? ' knx-avail-slot--picked' : ''}`} onClick={() => onPickSlot(s)}>
              <span className="knx-avail-slot-time">{fmtTime(s.start.toISOString())}</span>
              <span className="knx-avail-slot-note">Todos libres</span>
            </button>
          );
        })}
      </div>
      {busyByEmail && (
        <div className="knx-avail-timeline">
          {internalAttendees.map(({ email, name }) => {
            const busy = busyByEmail[email]?.busy ?? [];
            const err = busyByEmail[email]?.error;
            return (
              <div key={email} className="knx-avail-row">
                <span className="knx-avail-row-label"><Avatar name={name} size={18} /> {name?.split(' ')[0] || email}</span>
                <span className="knx-avail-row-track">
                  {err && <span className="knx-avail-row-err">Sin datos</span>}
                  {!err && busy.map((b, i) => {
                    const dayStart = new Date(`${date}T07:00:00`).getTime();
                    const dayEnd = new Date(`${date}T19:00:00`).getTime();
                    const total = dayEnd - dayStart;
                    const left = Math.max(0, (new Date(b.start).getTime() - dayStart) / total) * 100;
                    const width = Math.max(1, (new Date(b.end).getTime() - new Date(b.start).getTime()) / total) * 100;
                    return <span key={i} className="knx-avail-busy-block" style={{ left: `${left}%`, width: `${width}%` }} />;
                  })}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Modal de agendar/reagendar ───────────────────────────────────────────────────────────────
function ScheduleMeetingModal({ tenant, roster, externalContacts, projects, organizerName, initialData, onClose, onCreated }) {
  const [title, setTitle] = useState(initialData?.title ?? '');
  const [tipo, setTipo] = useState(initialData?.tipo ?? 'equipo');
  const [description, setDescription] = useState(initialData?.description ?? '');
  const [attendees, setAttendees] = useState(initialData?.attendees ?? []);
  const [projectId, setProjectId] = useState(initialData?.projectId ?? '');
  const [withMeet, setWithMeet] = useState(true);
  // Kai entra a la reunión como integrante y la graba (Recall.ai). Al editar no se toca acá: se
  // prende o apaga desde el detalle de la reunión.
  const [withKai, setWithKai] = useState(true);
  const [date, setDate] = useState(initialData?.date ?? '');
  const [startTime, setStartTime] = useState(initialData?.startTime ?? '');
  const [duration, setDuration] = useState(initialData?.duration ?? 60);
  const [repeat, setRepeat] = useState(initialData?.repeat ?? 'none');
  const [saving, setSaving] = useState(false);
  const isEditing = !!initialData?.meetingId;
  const [err, setErr] = useState(null);

  const internalAttendees = attendees.filter((a) => !a.external);
  const endTime = useMemo(() => {
    if (!startTime) return '';
    const [h, m] = startTime.split(':').map(Number);
    const total = h * 60 + m + duration;
    return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }, [startTime, duration]);

  const pickSlot = (slot) => {
    setDate(toDateInput(slot.start));
    setStartTime(`${String(slot.start.getHours()).padStart(2, '0')}:${String(slot.start.getMinutes()).padStart(2, '0')}`);
  };

  const submit = async () => {
    setErr(null);
    if (!title.trim()) { setErr('Ponle un título a la reunión.'); return; }
    if (!date || !startTime) { setErr('Elige fecha y hora.'); return; }
    if (!attendees.length) { setErr('Agrega al menos un invitado.'); return; }
    setSaving(true);
    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const res = await fetch(`/api/kai-next/${tenant}/dev-meetings`, {
        method: isEditing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isEditing ? { meetingId: initialData.meetingId } : {}),
          title: title.trim(), description, tipo, timeZone, withMeet, repeat, withKai: !isEditing && withMeet && withKai,
          attendees: attendees.map((a) => ({ name: a.name, email: a.email, optional: !!a.optional })),
          projectId: projectId || null,
          startDateTime: `${date}T${startTime}:00`, endDateTime: `${date}T${endTime}:00`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo agendar.');
      if (data.kaiWarning) window.alert(data.kaiWarning);
      onCreated(data.meeting, isEditing);
    } catch (e) {
      setErr(e.message || 'No se pudo agendar.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="knx-meetings-modal-backdrop" onClick={onClose}>
      <div className="knx-meetings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="knx-meetings-modal-left">
          <h2>{isEditing ? 'Editar reunión' : 'Agendar reunión'}</h2>
          {err && <p className="knx-canvas-error">{err}</p>}
          <div className="knx-board-field">
            <label>Título</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Checkpoint semanal…" autoFocus />
          </div>
          <div className="knx-board-field">
            <label>Tipo</label>
            <div className="knx-meetings-tipo-pills">
              {TIPO_OPTIONS.map((t) => (
                <button
                  type="button" key={t.id}
                  className={`knx-meetings-tipo-pill${tipo === t.id ? ' knx-meetings-tipo-pill--active' : ''}`}
                  style={tipo === t.id ? { borderColor: t.border, background: t.chipBg } : undefined}
                  onClick={() => setTipo(t.id)}
                >
                  <span className="knx-meetings-tipo-dot" style={{ background: t.border }} />{t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="knx-board-field">
            <label>Asistentes</label>
            <AttendeePicker roster={roster} externalContacts={externalContacts} value={attendees} onChange={setAttendees} organizerName={organizerName} />
          </div>
          {date && startTime && attendees.some((a) => a.timezone) && (
            <div className="knx-meetings-tz-list">
              {attendees.filter((a) => a.timezone).map((a) => (
                <span key={a.email}>
                  <Avatar name={a.name} size={18} /> {a.name?.split(' ')[0] || a.email} · <b>{localTimeFor(new Date(`${date}T${startTime}:00`), a.timezone)}</b>
                  <span className="knx-canvas-ficha-progress"> ({TIMEZONE_LABELS[a.timezone] ?? a.timezone})</span>
                </span>
              ))}
            </div>
          )}
          <div className="knx-board-field">
            <label>Proyecto</label>
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Sin proyecto</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="knx-board-field">
            <label>Agenda</label>
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Temas a tratar (un punto por línea)" />
          </div>
          <label className="knx-meetings-meet-toggle">
            <input type="checkbox" checked={withMeet} onChange={(e) => setWithMeet(e.target.checked)} /> Que Kai agregue Google Meet
          </label>
          {withMeet && !isEditing && (
            <label className="knx-meetings-meet-toggle">
              <input type="checkbox" checked={withKai} onChange={(e) => setWithKai(e.target.checked)} /> Sumar a Kai: entra a la reunión, la graba y manda el resumen a los invitados
            </label>
          )}
        </div>
        <div className="knx-meetings-modal-right">
          <div className="knx-meetings-modal-right-head">
            <span>Elige el horario</span>
            <button type="button" className="knx-side-panel-close" aria-label="Cerrar" onClick={onClose}>×</button>
          </div>
          <div className="knx-board-field-row">
            <div className="knx-board-field">
              <label>Fecha</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="knx-board-field">
              <label>Hora</label>
              <TimeSelect value={startTime} onChange={setStartTime} />
            </div>
            <div className="knx-board-field">
              <label>Duración</label>
              <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                {DURATION_OPTIONS.map((m) => <option key={m} value={m}>{durationLabel(m)}</option>)}
              </select>
            </div>
            <div className="knx-board-field">
              <label>Repetir</label>
              <select value={repeat} onChange={(e) => setRepeat(e.target.value)}>
                {REPEAT_OPTIONS.map((r) => <option key={r.id} value={r.id}>{repeatOptionLabel(r.id, date)}</option>)}
              </select>
            </div>
          </div>
          <AvailabilityAssistant
            tenant={tenant} internalAttendees={internalAttendees} date={date} duration={duration}
            onPickSlot={pickSlot}
            selectedSlot={startTime && date ? { start: new Date(`${date}T${startTime}:00`) } : null}
          />
          <div className="knx-meetings-modal-footer">
            {date && startTime && (
              <span className="knx-meetings-modal-footer-time">
                {withMeet ? 'Google Meet' : 'Sin Meet'} · {date} {startTime}–{endTime}
                {repeat !== 'none' && ` · ${repeatOptionLabel(repeat, date).toLowerCase()}`}
              </span>
            )}
            <span style={{ flexGrow: 1 }} />
            <button type="button" className="knx-canvas-mini" onClick={onClose}>Cancelar</button>
            <button type="button" className="knx-new-chat" disabled={saving} onClick={submit}>
              {saving ? 'Guardando…' : isEditing ? 'Guardar cambios' : 'Agendar y enviar invitación'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Modal de Tarea ────────────────────────────────────────────────────────────────────────
// Más chico que ScheduleMeetingModal a propósito: una tarea no tiene invitados ni Meet, solo
// a quién le pertenece. El intento de sincronizarla al Google Tasks real de esa persona pasa
// server-side (ver .../dev-meetings/tasks POST) — acá no hace falta saber si funcionó o no.
// `prefill` y `onSubmit`: lo reusa "Crear" de una tarea propuesta por Kai en una reunión (ver
// KaiMeetingSection) — mismo formulario, ya completado, que guarda por otra ruta.
function TaskModal({ tenant, roster, projects, organizerName, organizerEmail, initialDate, onClose, onCreated, prefill, onSubmit, heading }) {
  const [title, setTitle] = useState(prefill?.title ?? '');
  const [responsableEmail, setResponsableEmail] = useState(prefill?.responsableEmail ?? organizerEmail);
  const [date, setDate] = useState(prefill?.date || initialDate || toDateInput(new Date()));
  const [time, setTime] = useState('');
  const [deadline, setDeadline] = useState(prefill?.deadline ?? '');
  const [description, setDescription] = useState(prefill?.description ?? '');
  const [projectId, setProjectId] = useState(prefill?.projectId ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);

  const options = [
    { email: organizerEmail, name: `${organizerName} (yo)` },
    ...roster.filter((p) => p.email !== organizerEmail).map((p) => ({ email: p.email, name: p.name })),
  ];

  const submit = async () => {
    setErr(null);
    if (!title.trim()) { setErr('Ponle un título a la tarea.'); return; }
    if (!date) { setErr('Elige una fecha.'); return; }
    setSaving(true);
    try {
      const chosen = options.find((p) => p.email === responsableEmail) ?? options[0];
      if (onSubmit) {
        await onSubmit({
          title: title.trim(), date, deadline: deadline || null, description,
          responsableName: chosen.name.replace(' (yo)', ''), responsableEmail: chosen.email, projectId: projectId || null,
        });
        return;
      }
      const res = await fetch(`/api/kai-next/${tenant}/dev-meetings/tasks`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(), date, time: time || null, deadline: deadline || null, description,
          responsableName: chosen.name.replace(' (yo)', ''), responsableEmail: chosen.email,
          projectId: projectId || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo crear la tarea.');
      onCreated(data.task);
    } catch (e) {
      setErr(e.message || 'No se pudo crear la tarea.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="knx-meetings-modal-backdrop" onClick={onClose}>
      <div className="knx-meetings-modal knx-meetings-modal--small" onClick={(e) => e.stopPropagation()}>
        <div className="knx-meetings-modal-left" style={{ borderRight: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <h2>{heading || 'Nueva tarea'}</h2>
            <span style={{ flexGrow: 1 }} />
            <button type="button" className="knx-side-panel-close" aria-label="Cerrar" onClick={onClose}>×</button>
          </div>
          {err && <p className="knx-canvas-error">{err}</p>}
          <div className="knx-board-field">
            <label>Título</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Título de la tarea…" autoFocus />
          </div>
          <div className="knx-board-field">
            <label>Responsable</label>
            <select value={responsableEmail} onChange={(e) => setResponsableEmail(e.target.value)}>
              {options.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}
            </select>
          </div>
          <div className="knx-board-field-row">
            <div className="knx-board-field">
              <label>Fecha</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="knx-board-field">
              <label>Hora (opcional)</label>
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
            <div className="knx-board-field">
              <label>Fecha límite (opcional)</label>
              <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            </div>
          </div>
          <div className="knx-board-field">
            <label>Proyecto (opcional)</label>
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Sin proyecto</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="knx-board-field">
            <label>Descripción</label>
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Notas de la tarea…" />
          </div>
          <div className="knx-meetings-modal-footer">
            <span style={{ flexGrow: 1 }} />
            <button type="button" className="knx-canvas-mini" onClick={onClose}>Cancelar</button>
            <button type="button" className="knx-new-chat" disabled={saving} onClick={submit}>{saving ? 'Guardando…' : 'Crear tarea'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Vista calendario semanal ──────────────────────────────────────────────────────────────
// Día completo (00:00–24:00), scrolleable, como Google Calendar — el body ya es overflow-y:auto
// (ver .knx-week-body), así que mostrar las 24 horas solo lo hace más alto, no rompe nada.
const HOUR_START = 0;
const HOUR_END = 24;
const PX_PER_HOUR = 56;
function hourLabel(h) {
  return new Date(2000, 0, 1, h).toLocaleTimeString('es', { hour: 'numeric', hour12: true });
}

function snapMinutes(offsetY) {
  const raw = (offsetY / PX_PER_HOUR) * 60 + HOUR_START * 60;
  return Math.round(raw / 30) * 30;
}

// Máximo de tareas visibles por día antes de colapsar en "+N más" — sin este tope, un día
// cargado estira la altura de TODA la fila (misma para los 7 días, por ser una sola grilla),
// dejando el carril de tareas descuadrado día a día según cuánto tenga cada uno.
const TASKS_PER_DAY_VISIBLE = 2;

function daysBetween(aIso, bIso) {
  return Math.round((new Date(`${bIso}T00:00:00`) - new Date(`${aIso}T00:00:00`)) / 86400000);
}

// null = sin apuro, 'due' = vence hoy/mañana, 'over' = ya vencida (y no está hecha).
function taskUrgency(t, todayIso) {
  if (t.done || !t.deadline) return null;
  const diff = daysBetween(todayIso, t.deadline);
  if (diff < 0) return 'over';
  if (diff <= 1) return 'due';
  return null;
}

function deadlineLabel(t, todayIso) {
  if (!t.deadline) return null;
  const urgency = taskUrgency(t, todayIso);
  const diff = daysBetween(todayIso, t.deadline);
  const shortDate = new Date(`${t.deadline}T00:00:00`).toLocaleDateString('es', { day: 'numeric', month: 'short' });
  if (urgency === 'over') return { text: `Vencida · ${shortDate}`, urgency };
  if (diff === 0) return { text: 'Vence hoy', urgency };
  return { text: `Vence ${shortDate}`, urgency };
}

// Popover anclado (no un modal con fondo oscuro completo) — una tarea es una consulta rápida,
// no amerita tapar toda la pantalla. Se cierra con click afuera, Escape, o al completar/borrar.
function TaskPopover({ task, rect, basePath, tenant, todayIso, onClose, onToggle, onDelete, onSaveDates }) {
  const ref = useRef(null);
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(task.date);
  const [deadline, setDeadline] = useState(task.deadline ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    const onDocMouseDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const onKeyDown = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const left = Math.min(window.innerWidth - 352, Math.max(12, rect.left));
  const top = Math.max(12, Math.min(window.innerHeight - 340, rect.bottom + 6));
  const dl = deadlineLabel(task, todayIso);

  const saveDates = async () => {
    if (!date) { setErr('Elige la fecha planificada.'); return; }
    setSaving(true);
    setErr('');
    try {
      await onSaveDates(task, { date, deadline: deadline || null });
      onClose();
    } catch {
      setErr('No se pudo guardar. Intenta de nuevo.');
      setSaving(false);
    }
  };
  const cancelEdit = () => {
    setDate(task.date);
    setDeadline(task.deadline ?? '');
    setErr('');
    setEditing(false);
  };

  return (
    <div className="knx-week-task-popover" ref={ref} style={{ left, top }} role="dialog" aria-label={task.title}>
      <h3>{task.title}</h3>
      <dl>
        <dt>Responsable</dt><dd>{task.responsableName ?? '—'}</dd>
        <dt>Planificada</dt>
        {editing ? (
          <dd><input type="date" className="knx-week-task-popover-date" aria-label="Fecha planificada" value={date} onChange={(e) => setDate(e.target.value)} /></dd>
        ) : (
          <dd>{new Date(`${task.date}T00:00:00`).toLocaleDateString('es', { day: 'numeric', month: 'short' })}{task.time ? ` · ${task.time}` : ''}</dd>
        )}
        <dt>Fecha límite</dt>
        {editing ? (
          <dd><input type="date" className="knx-week-task-popover-date" aria-label="Fecha límite" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></dd>
        ) : (
          <dd style={dl?.urgency ? { color: dl.urgency === 'over' ? '#B4382F' : '#9A6412', fontWeight: 600 } : undefined}>
            {dl ? dl.text : 'Sin fecha límite'}
          </dd>
        )}
        <dt>Proyecto</dt>
        <dd>{task.projectId ? <a href={`${basePath}/${tenant}/proyectos?p=${task.projectId}`}>{task.projectName}</a> : 'Sin proyecto'}</dd>
        <dt>Estado</dt><dd>{task.done ? 'Hecha' : 'Pendiente'}</dd>
      </dl>
      {task.description && <p className="knx-week-task-popover-desc">{task.description}</p>}
      {err && <p className="knx-week-task-popover-desc" style={{ color: '#B4382F' }}>{err}</p>}
      {editing ? (
      <div className="knx-week-task-popover-actions">
        <button type="button" className="knx-new-chat" disabled={saving} onClick={saveDates}>{saving ? 'Guardando…' : 'Guardar'}</button>
        <button type="button" className="knx-canvas-mini" disabled={saving} onClick={cancelEdit}>Cancelar</button>
      </div>
      ) : (
      <div className="knx-week-task-popover-actions">
        <button type="button" className="knx-new-chat" onClick={() => { onToggle(task); onClose(); }}>{task.done ? 'Reabrir' : 'Marcar hecha'}</button>
        <button type="button" className="knx-canvas-mini" onClick={() => setEditing(true)}>Editar</button>
        <button type="button" className="knx-canvas-mini" onClick={onClose}>Cerrar</button>
        <span style={{ flexGrow: 1 }} />
        <button type="button" className="knx-week-task-popover-del" aria-label="Eliminar tarea" onClick={() => { onDelete(task); onClose(); }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6h14z" />
            <path d="M10 11v6M14 11v6" />
          </svg>
        </button>
      </div>
      )}
    </div>
  );
}

function WeekCalendarView({ meetings, weekStart, meOnly, userEmail, userName, onSelectMeeting, onCreateAt, tasks, tasksLoaded, onToggleTask, onDeleteTask, onUpdateTaskDates, onOpenTaskModal, basePath, tenant }) {
  const now = new Date();
  const todayIso = toDateInput(now);
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(weekStart, i));
  // Carril de tareas: colapsable entero (laneOpen). Cada día muestra TASKS_PER_DAY_VISIBLE y el
  // resto se ve en una ventana flotante («+N más» → dayPopover, fecha YYYY-MM-DD): la fila tiene
  // altura fija y nunca scrollea por dentro.
  const [laneOpen, setLaneOpen] = useState(true);
  const [dayPopover, setDayPopover] = useState(null);
  const dayPopoverRef = useRef(null);
  const [taskPopover, setTaskPopover] = useState(null); // { task, rect } | null
  useEffect(() => {
    if (!dayPopover) return;
    const onDown = (e) => { if (dayPopoverRef.current && !dayPopoverRef.current.contains(e.target)) setDayPopover(null); };
    const onKey = (e) => { if (e.key === 'Escape') setDayPopover(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [dayPopover]);
  const scrollRef = useRef(null);
  const hourGridRef = useRef(null);
  // Arrastrar selecciona un rango (como Google Calendar) en vez de solo un bloque fijo de 30min
  // — el rect de la columna se captura una sola vez al apretar el mouse (no reactivo a `drag`,
  // para no desuscribir/resuscribir los listeners del documento en cada mousemove).
  const [drag, setDrag] = useState(null); // { day, startMin, endMin }
  const handleMouseDown = (e, d) => {
    if (e.target.closest('.knx-week-event') || !onCreateAt) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const startMin = snapMinutes(e.clientY - rect.top);
    let current = { day: d, startMin, endMin: startMin + 30 };
    setDrag(current);
    const onMove = (ev) => {
      const endMin = Math.max(current.startMin + 30, snapMinutes(ev.clientY - rect.top));
      current = { ...current, endMin };
      setDrag(current);
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      const hh = String(Math.floor(current.startMin / 60) % 24).padStart(2, '0');
      const mm = String(current.startMin % 60).padStart(2, '0');
      onCreateAt(current.day, `${hh}:${mm}`, current.endMin - current.startMin);
      setDrag(null);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  const visible = meetings.filter((m) => !meOnly || (m.attendees ?? []).some((a) => a.email === userEmail));
  // A diferencia de las reuniones (que tiene sentido ver "de todo el equipo", ese toggle de
  // arriba es justo para eso), una tarea es un pendiente personal — mezclar los de todos vuelve
  // el carril ruidoso sin aportar nada. Siempre scoped a lo propio, sin importar el toggle.
  const myTasks = tasks.filter((t) => t.responsableEmail === userEmail || t.createdByEmail === userEmail);

  // Posiciona el scroll al entrar, al cambiar de semana (‹ ›) o al tocar "Hoy" (que siempre
  // manda un Date nuevo al padre, aunque ya estés en la semana actual) — nunca al tildar una
  // tarea, abrir "+N más" o cualquier otra actualización que no sea "entré a esta vista", para
  // que el calendario no salte bajo la persona mientras mira algo. Por eso depende de
  // [weekStart, tasksLoaded] nada más: tasksLoaded recién pasa a true cuando el carril de
  // tareas ya tiene su alto final (antes de eso, medirlo deja la posición corrida — ver nota en
  // KaiNextMeetings sobre por qué "ahora" aparecía mal ubicado).
  useLayoutEffect(() => {
    if (!tasksLoaded) return;
    {
      const scrollEl = scrollRef.current;
      const headerEl = scrollEl?.querySelector('.knx-week-header');
      const laneEl = scrollEl?.querySelector('.knx-week-lane');
      if (!scrollEl || !headerEl || !laneEl || !hourGridRef.current) return;
      const stickyHeight = headerEl.offsetHeight + laneEl.offsetHeight;
      const visibleHeight = scrollEl.clientHeight - stickyHeight;
      const isCurrentWeek = sameDay(weekStart, startOfWeek(new Date()));
      let targetHours;
      let offset;
      if (isCurrentWeek) {
        // "Ahora" a un tercio de lo visible — un poco de lo que pasó, bastante de lo que viene.
        // De madrugada (antes de las 7) no tiene sentido anclar ahí, arranca en el horario
        // laboral (8am) como si recién empezara el día.
        const n = new Date();
        let h = n.getHours() + n.getMinutes() / 60;
        if (h < 7) h = 8;
        targetHours = h;
        offset = visibleHeight / 3;
      } else {
        // Otra semana: no hay "ahora" al que anclarse — arranca 30min antes de lo primero que
        // haya en CUALQUIER día de esa semana (el eje de horas es compartido entre los 7 días),
        // sea reunión o tarea con hora, o 8am si no hay nada.
        let earliest = null;
        for (const d of days) {
          const dateStr = toDateInput(d);
          for (const m of visible) {
            if (!m.start) continue;
            const occ = occurrenceOn(m, d);
            if (!occ) continue;
            const oh = occ.start.getHours() + occ.start.getMinutes() / 60;
            if (earliest === null || oh < earliest) earliest = oh;
          }
          for (const t of myTasks) {
            if (t.date !== dateStr || !t.time) continue;
            const [th, tm] = t.time.split(':').map(Number);
            const oh = th + tm / 60;
            if (earliest === null || oh < earliest) earliest = oh;
          }
        }
        targetHours = earliest !== null ? Math.max(0, earliest - 0.5) : 8;
        offset = 0;
      }
      const target = hourGridRef.current.offsetTop + targetHours * PX_PER_HOUR - offset;
      scrollEl.scrollTop = Math.max(0, Math.min(target, scrollEl.scrollHeight - scrollEl.clientHeight));
    }
  }, [weekStart, tasksLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // No monta la grilla real hasta que las tareas ya cargaron — si no, pinta una primera vez con
  // scrollTop=0 (medianoche) y recién después la salta a la posición correcta, y esa primera
  // pintada con reuniones recortadas justo en el borde se ve rota al cargar la página.
  if (!tasksLoaded) {
    return <div className="knx-week" style={{ height: 'calc(100vh - 320px)' }} />;
  }

  return (
    <div className="knx-week">
      <div className="knx-week-scroll" ref={scrollRef}>
      <div className="knx-week-header">
        <div />
        {days.map((d) => {
          const isToday = sameDay(d, now);
          return (
            <div key={d.toISOString()} className="knx-week-header-day">
              <span className="knx-week-header-dow" style={isToday ? { color: '#085041' } : undefined}>
                {d.toLocaleDateString('es', { weekday: 'short' }).replace('.', '')}
              </span>
              <span className={`knx-week-header-num${isToday ? ' knx-week-header-num--today' : ''}`}>{d.getDate()}</span>
            </div>
          );
        })}
      </div>
      <div className={`knx-week-lane${laneOpen ? '' : ' knx-week-lane--closed'}`}>
        <div className="knx-week-lane-label">
          <button type="button" className="knx-week-lane-toggle" aria-expanded={laneOpen} onClick={() => setLaneOpen((v) => !v)}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
            Tareas
          </button>
        </div>
        {days.map((d, dayIdx) => {
          const dateStr = toDateInput(d);
          const dayTasks = myTasks.filter((t) => t.date === dateStr).sort((a, b) => Number(a.done) - Number(b.done));
          const pending = dayTasks.filter((t) => !t.done).length;
          const extra = dayTasks.length - TASKS_PER_DAY_VISIBLE;
          const renderTask = (t, inPopover = false) => {
            const urgency = taskUrgency(t, todayIso);
            const dl = deadlineLabel(t, todayIso);
            return (
              <div key={t.id} className={`knx-week-task${t.done ? ' knx-week-task--done' : ''}${urgency === 'over' ? ' knx-week-task--over' : ''}${inPopover ? ' knx-week-task--full' : ''}`}>
                <input type="checkbox" checked={t.done} onChange={(e) => { e.stopPropagation(); onToggleTask(t); }} aria-label={`Tarea: ${t.title}`} />
                <button
                  type="button" className="knx-week-task-main"
                  onClick={(e) => { setTaskPopover({ task: t, rect: e.currentTarget.getBoundingClientRect() }); if (inPopover) setDayPopover(null); }}
                >
                  <span className="knx-week-task-title">{t.time ? `${t.time} · ` : ''}{t.title}</span>
                  {dl && <span className={`knx-week-task-deadline${dl.urgency ? ` knx-week-task-deadline--${dl.urgency}` : ''}`}>⚑ {dl.text}</span>}
                </button>
                {t.responsableName && <Avatar name={t.responsableName} size={24} />}
              </div>
            );
          };
          return (
            <div key={dateStr} className="knx-week-lane-col">
              {!laneOpen ? (
                pending > 0 && <span className="knx-week-lane-summary">{pending} pendiente{pending !== 1 ? 's' : ''}</span>
              ) : (
                <>
                  {dayTasks.slice(0, TASKS_PER_DAY_VISIBLE).map((t) => renderTask(t))}
                  {extra > 0 ? (
                    <button type="button" className="knx-week-lane-more" aria-haspopup="dialog" aria-expanded={dayPopover === dateStr}
                      onClick={() => setDayPopover(dayPopover === dateStr ? null : dateStr)}>
                      +{extra} más
                    </button>
                  ) : (
                    <button type="button" className="knx-week-task-add" onClick={() => onOpenTaskModal(dateStr)}>+ Tarea</button>
                  )}
                  {dayPopover === dateStr && (
                    <div ref={dayPopoverRef} className={`knx-week-daypop${dayIdx > 3 ? ' knx-week-daypop--right' : ''}`} role="dialog" aria-label={`Tareas del ${d.toLocaleDateString('es', { weekday: 'long', day: 'numeric' })}`}>
                      <div className="knx-week-daypop-head">
                        <span>{(() => { const w = d.toLocaleDateString('es', { weekday: 'long' }); return w.charAt(0).toUpperCase() + w.slice(1); })()} {d.getDate()} · {dayTasks.length} tareas</span>
                        <button type="button" aria-label="Cerrar" onClick={() => setDayPopover(null)}>×</button>
                      </div>
                      <div className="knx-week-daypop-list">{dayTasks.map((t) => renderTask(t, true))}</div>
                      <button type="button" className="knx-week-task-add" onClick={() => { setDayPopover(null); onOpenTaskModal(dateStr); }}>+ Tarea</button>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
      <div className="knx-week-body" ref={hourGridRef} style={{ height: (HOUR_END - HOUR_START) * PX_PER_HOUR }}>
        <div className="knx-week-hours">
          {/* Sin label en el borde de arriba (medianoche) ni el de abajo (medianoche del día
              siguiente) — mismo criterio que Google Calendar, el cuadro de la hora existe pero
              no lleva número ahí. */}
          {Array.from({ length: HOUR_END - HOUR_START - 1 }, (_, i) => HOUR_START + i + 1).map((h) => (
            <span key={h} className="knx-week-hour-label" style={{ top: (h - HOUR_START) * PX_PER_HOUR - 7 }}>{hourLabel(h)}</span>
          ))}
        </div>
        {days.map((d) => {
          const dayOccurrences = layoutDayOverlaps(
            visible
              .map((m) => ({ m, occ: m.start ? occurrenceOn(m, d) : null }))
              .filter((x) => x.occ)
              .map((x) => ({ ...x, start: x.occ.start, end: x.occ.end })),
          );
          const isToday = sameDay(d, now);
          const nowTop = ((now.getHours() + now.getMinutes() / 60) - HOUR_START) * PX_PER_HOUR;
          const daySelecting = drag && sameDay(drag.day, d) ? drag : null;
          return (
            <div
              key={d.toISOString()} className={`knx-week-col${onCreateAt ? ' knx-week-col--clickable' : ''}`}
              style={{ height: (HOUR_END - HOUR_START) * PX_PER_HOUR }}
              onMouseDown={(e) => handleMouseDown(e, d)}
            >
              {Array.from({ length: HOUR_END - HOUR_START + 1 }, (_, i) => (
                <div key={i} className="knx-week-gridline" style={{ top: i * PX_PER_HOUR }} />
              ))}
              {isToday && nowTop >= 0 && nowTop <= (HOUR_END - HOUR_START) * PX_PER_HOUR && (
                <div className="knx-week-now-line" style={{ top: nowTop }}><span /></div>
              )}
              {daySelecting && (
                <div
                  className="knx-week-drag-selection"
                  style={{
                    top: (daySelecting.startMin - HOUR_START * 60) / 60 * PX_PER_HOUR,
                    height: (daySelecting.endMin - daySelecting.startMin) / 60 * PX_PER_HOUR,
                  }}
                />
              )}
              {dayOccurrences.map(({ m, start, end, col, cols }) => {
                const top = Math.max(0, ((start.getHours() + start.getMinutes() / 60) - HOUR_START) * PX_PER_HOUR);
                const height = Math.max(20, ((end - start) / 3600000) * PX_PER_HOUR);
                const info = tipoInfo(m.tipo);
                const extra = (m.attendees?.length ?? 1) - 1;
                // Mismo margen de 3px a los costados que antes (CSS: left/right: 3px), más 2px
                // de separación entre columnas cuando hay más de una reunión a la misma hora.
                const MARGIN = 3, GAP = 2;
                const usablePx = 2 * MARGIN + (cols - 1) * GAP; // px a restar del 100% antes de repartir en columnas
                return (
                  <button
                    type="button" key={`${m.id}-${toDateInput(d)}`}
                    className="knx-week-event"
                    style={{
                      top, height, background: info.chipBg, borderLeftColor: info.border, color: info.color,
                      left: `calc(${MARGIN + col * GAP}px + (100% - ${usablePx}px) * ${col} / ${cols})`,
                      width: `calc((100% - ${usablePx}px) / ${cols})`,
                      right: 'auto',
                      zIndex: col + 1,
                    }}
                    onClick={() => onSelectMeeting(m.id, m.recurrence ? start.toISOString() : null)}
                  >
                    <span className="knx-week-event-title">{m.title}{m.recurrence && ' ↻'}</span>
                    {height > 40 && <span className="knx-week-event-time">{fmtTime(start.toISOString())} – {fmtTime(end.toISOString())}</span>}
                    {height > 55 && (
                      <span className="knx-week-event-foot">
                        <Avatar name={m.createdByName} size={16} />
                        <span className="knx-week-event-organizer">Organiza {m.createdByName?.split(' ')[0] ?? '—'}</span>
                        {extra > 0 && <span className="knx-week-event-extra">+{extra}</span>}
                      </span>
                    )}
                  </button>
                );
              })}
              {visible.flatMap((m) => (m.proposals ?? []).map((p) => ({ m, p })))
                .filter(({ p }) => p.date && sameDay(new Date(`${p.date}T00:00:00`), d))
                .map(({ m, p }) => {
                  const [ph, pm] = p.startTime.split(':').map(Number);
                  const top = Math.max(0, ((ph + pm / 60) - HOUR_START) * PX_PER_HOUR);
                  const height = Math.max(20, (p.duration / 60) * PX_PER_HOUR);
                  const mine = p.proposedByName === userName;
                  return (
                    <button
                      type="button" key={p.id}
                      className="knx-week-event knx-week-event--ghost"
                      style={{ top, height }}
                      onClick={() => onSelectMeeting(m.id)}
                    >
                      <span className="knx-week-event-title">{mine ? 'Tu propuesta' : `Propuesta de ${p.proposedByName?.split(' ')[0] ?? ''}`}</span>
                      {height > 40 && <span className="knx-week-event-time">{p.startTime}</span>}
                    </button>
                  );
                })}
            </div>
          );
        })}
      </div>
      </div>
      {taskPopover && (
        <TaskPopover
          task={taskPopover.task} rect={taskPopover.rect} basePath={basePath} tenant={tenant} todayIso={todayIso}
          onClose={() => setTaskPopover(null)}
          onToggle={onToggleTask}
          onDelete={onDeleteTask}
          onSaveDates={onUpdateTaskDates}
        />
      )}
    </div>
  );
}

// ── Panel de detalle (RSVP en vivo) ───────────────────────────────────────────────────────
// Para quien NO organizó la reunión — a diferencia de ScheduleMeetingModal (que edita el evento
// real), esto solo deja una propuesta pendiente (ver POST .../propose) para que el organizador
// la vea y decida. Form chico a propósito: no tiene sentido reabrir título/asistentes/proyecto
// para "proponer otra hora", solo importa CUÁNDO.
function ProposeTimeModal({ tenant, meeting, roster, onClose, onProposed }) {
  const meetingStart = new Date(meeting.start);
  const [date, setDate] = useState(toDateInput(meetingStart));
  const [startTime, setStartTime] = useState('');
  const [duration, setDuration] = useState(Math.round((new Date(meeting.end) - meetingStart) / 60000) || 60);
  const [motivo, setMotivo] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);

  // Mismos invitados de Bonsight que ya tiene la reunión (cruzados contra el roster por email) —
  // así "Horarios libres" se calcula contra la gente real, no contra quien está proponiendo.
  const internalAttendees = (meeting.attendees ?? [])
    .filter((a) => roster.some((p) => p.email === a.email))
    .map((a) => ({ email: a.email, name: a.name || a.email }));
  const externalCount = (meeting.attendees ?? []).length - internalAttendees.length;

  const pickSlot = (slot) => {
    setDate(toDateInput(slot.start));
    setStartTime(`${String(slot.start.getHours()).padStart(2, '0')}:${String(slot.start.getMinutes()).padStart(2, '0')}`);
  };

  const submit = async () => {
    setErr(null);
    if (!date || !startTime) { setErr('Elige fecha y hora.'); return; }
    setSaving(true);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/dev-meetings/${meeting.id}/propose`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, startTime, duration, motivo }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo enviar la propuesta.');
      onProposed();
    } catch (e) {
      setErr(e.message || 'No se pudo enviar la propuesta.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="knx-meetings-modal-backdrop" onClick={onClose}>
      <div className="knx-meetings-modal knx-meetings-modal--small" onClick={(e) => e.stopPropagation()}>
        <div className="knx-meetings-modal-left" style={{ borderRight: 0 }}>
          <h2>Proponer otra hora</h2>
          <p className="knx-meeting-detail-meta">Hora actual: {fmtDateTime(meeting.start)} – {fmtTime(meeting.end)}</p>
          <div className="knx-meetings-tz-list">
            <span>
              <Avatar name={meeting.createdByName} size={18} /> <b>{meeting.createdByName ?? 'El organizador'}</b> organiza esta reunión. Tu propuesta le llega a él y él decide si la mueve.
            </span>
          </div>
          {err && <p className="knx-canvas-error">{err}</p>}

          <AvailabilityAssistant
            tenant={tenant} internalAttendees={internalAttendees} date={date} duration={duration}
            onPickSlot={pickSlot}
            selectedSlot={startTime && date ? { start: new Date(`${date}T${startTime}:00`) } : null}
          />

          <p className="knx-canvas-meta-field-label" style={{ marginTop: 4 }}>Elegir otra fecha y hora</p>
          <div className="knx-board-field-row">
            <div className="knx-board-field">
              <label>Fecha</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="knx-board-field">
              <label>Hora</label>
              <TimeSelect value={startTime} onChange={setStartTime} />
            </div>
            <div className="knx-board-field">
              <label>Duración</label>
              <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                {DURATION_OPTIONS.map((m) => <option key={m} value={m}>{durationLabel(m)}</option>)}
              </select>
            </div>
          </div>
          <div className="knx-board-field">
            <label>Motivo (opcional)</label>
            <textarea rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="¿Por qué propones otro horario?" />
          </div>
          <p className="knx-canvas-ficha-progress">
            {externalCount > 0 && `Los ${externalCount} invitados externos solo reciben el cambio si ${meeting.createdByName?.split(' ')[0] ?? 'el organizador'} lo acepta. `}
            Mientras tanto, tu asistencia queda como «Propuso otro horario».
          </p>
          <div className="knx-meetings-modal-footer" style={{ borderTop: 0 }}>
            <span style={{ flexGrow: 1 }} />
            <button type="button" className="knx-canvas-mini" onClick={onClose}>Cancelar</button>
            <button type="button" className="knx-new-chat" disabled={saving} onClick={submit}>
              {saving ? 'Enviando…' : 'Enviar propuesta'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Kai en la reunión (Recall.ai, ver lib/kaiNext/meetingBot.js) ─────────────────────────────
export const KAI_STATUS = {
  scheduled: ['Programado', 'Entra a la reunión a la hora de inicio.'],
  joining_call: ['Entrando', 'Kai está entrando a la reunión.'],
  in_waiting_room: ['En sala de espera', 'Kai espera que alguien lo admita en Meet.'],
  in_call_not_recording: ['En la reunión', 'Kai entró y espera para grabar.'],
  in_call_recording: ['Grabando', 'Kai está grabando la reunión.'],
  paused: ['No está grabando', 'Alguien escribió #KaiStop en el chat. Con #KaiActivate Kai vuelve a grabar.'],
  call_ended: ['Terminó', 'Kai está bajando la grabación.'],
  processing: ['Procesando', 'Kai está escuchando la grabación y armando el resumen.'],
  done: ['Listo', null],
  fatal: ['No pudo entrar', null],
  error: ['Error', null],
};
const CONF_LABEL = { alta: 'Confianza alta', media: 'Confianza media', baja: 'Confianza baja' };
// "03:12" / "1:03:12" → segundos (para abrir la grabación en ese momento).
const clockToSec = (at) => {
  const parts = String(at || '').trim().split(':').map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
};
function AtLink({ at, href }) {
  const sec = clockToSec(at);
  if (sec == null) return null;
  return <a className="knx-kai-meet-at" href={`${href}&t=${sec}`} target="_blank" rel="noreferrer" title="Ver este momento de la grabación">⏱ {at}</a>;
}
// Texto para pegar en WhatsApp/correo: título, fecha, resumen, decisiones y tareas.
export function summaryText(meeting, a) {
  const day = new Date(meeting.start).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  const out = [`*${meeting.title}* — ${day}`, '', a.summary];
  if (a.decisions?.length) out.push('', '*Decisiones*', ...a.decisions.map((d) => `• ${d.title}${d.reason ? ` — ${d.reason}` : ''}`));
  if (a.tasks?.length) out.push('', '*Tareas*', ...a.tasks.filter((t) => t.status !== 'dismissed').map((t) => `• ${t.task}${t.owner ? ` (${t.owner}${t.deadline ? `, ${t.deadline}` : ''})` : t.deadline ? ` (${t.deadline})` : ''}`));
  return out.join('\n');
}

// "César Alcoba" (lo que entendió Kai) → la persona del equipo: sin tildes ni mayúsculas, nombre
// completo, todas las palabras contenidas o, si es único, el primer nombre ("Rafa").
const normName = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
function matchPerson(owner, roster, alternatives = []) {
  for (const raw of [owner, ...alternatives]) {
    const n = normName(raw);
    if (!n) continue;
    const exact = roster.find((p) => normName(p.name) === n);
    if (exact) return exact;
    const words = n.split(' ');
    const all = roster.filter((p) => words.every((w) => normName(p.name).split(' ').includes(w)));
    if (all.length === 1) return all[0];
    const first = roster.filter((p) => normName(p.name).split(' ')[0] === words[0]);
    if (first.length === 1) return first[0];
  }
  return null;
}

// Decisiones, tareas propuestas, conocimiento y contradicciones de un análisis de Kai, con sus
// acciones (crear tarea, guardar decisión, aceptar conocimiento). Lo usan el panel de la reunión y
// la pantalla de detalle de cada grabación (KaiNextGrabacion.jsx).
export function KaiAnalysisBlocks({ tenant, meetingId, meeting, analysis: a, recHref, canManage, roster = [], projects = [], userName, userEmail, onChanged }) {
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const [creating, setCreating] = useState(null); // tarea propuesta que se está creando
  if (!a) return null;
  const pendingTasks = (a.tasks ?? []).filter((t) => t.status === 'pending');
  const act = async (key, body) => {
    setBusy(key); setErr(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/dev-meetings/${meetingId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo.');
      onChanged();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      {a.decisions?.length > 0 && (
        <div className="knx-board-field">
          <label>Decisiones</label>
          <ul className="knx-kai-meet-list">
            {a.decisions.map((d, i) => (
              <li key={i}>
                <span><b>{d.title}</b>{d.reason ? ` — ${d.reason}` : ''}<AtLink at={d.at} href={recHref} /></span>
                {canManage && (d.status === 'accepted'
                  ? <em>En la memoria de Kai</em>
                  : <button type="button" className="knx-canvas-mini" disabled={!!busy} onClick={() => act(`d${i}`, { action: 'accept_decision', index: i })}>Guardar</button>)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {a.tasks?.length > 0 && (
        <div className="knx-board-field">
          <label>Tareas propuestas {pendingTasks.length ? `· ${pendingTasks.length} por revisar` : ''}</label>
          <ul className="knx-kai-meet-list">
            {a.tasks.map((t) => (
              <li key={t.id} className={t.status === 'dismissed' ? 'knx-kai-meet-off' : ''}>
                <span>{t.task}<small>{[t.owner, t.deadline].filter(Boolean).join(' · ')}</small><AtLink at={t.at} href={recHref} /></span>
                {t.status === 'accepted' ? <em>Creada{t.createdFor ? ` · ${t.createdFor.split(' ')[0]}` : ''}</em> : t.status === 'dismissed' ? <em>Descartada</em> : canManage && (
                  <span className="knx-kai-meet-btns">
                    <button type="button" className="knx-canvas-mini" disabled={!!busy} onClick={() => setCreating(t)}>Crear</button>
                    <button type="button" className="knx-canvas-mini" disabled={!!busy} onClick={() => act(t.id, { action: 'dismiss_task', taskId: t.id })}>Descartar</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {a.knowledge?.length > 0 && (
        <div className="knx-board-field">
          <label>Conocimiento nuevo</label>
          <ul className="knx-kai-meet-list">
            {a.knowledge.map((k, i) => (
              <li key={i} className={k.status === 'rejected' ? 'knx-kai-meet-off' : ''}>
                <span>{k.statement}<small>{CONF_LABEL[k.confidence] ?? ''}</small><AtLink at={k.at} href={recHref} /></span>
                {k.status === 'accepted' ? <em>Aceptado</em> : k.status === 'rejected' ? <em>Rechazado</em> : canManage && (
                  <span className="knx-kai-meet-btns">
                    <button type="button" className="knx-canvas-mini" disabled={!!busy} onClick={() => act(`k${i}`, { action: 'accept_knowledge', index: i })}>Aceptar</button>
                    <button type="button" className="knx-canvas-mini" disabled={!!busy} onClick={() => act(`k${i}`, { action: 'reject_knowledge', index: i })}>Rechazar</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {a.contradictions?.length > 0 && (
        <div className="knx-board-field">
          <label>Contradicciones con lo que Kai sabía</label>
          <ul className="knx-kai-meet-list">
            {a.contradictions.map((c, i) => <li key={i}><span>Antes: «{c.existing}»<br />Ahora: «{c.new}»<small>{c.reason}</small><AtLink at={c.at} href={recHref} /></span></li>)}
          </ul>
        </div>
      )}
      {err && <p className="knx-canvas-error">{err}</p>}
    {creating && (() => {
      const who = matchPerson(creating.owner, roster, creating.possibleOwners ?? []);
      const isoDeadline = /^\d{4}-\d{2}-\d{2}$/.test(creating.deadline || '') ? creating.deadline : '';
      return (
        <TaskModal
          tenant={tenant} roster={roster} projects={projects} organizerName={userName} organizerEmail={userEmail}
          heading="Crear tarea de la reunión"
          prefill={{
            title: creating.task,
            responsableEmail: who?.email ?? userEmail,
            date: isoDeadline || undefined,
            deadline: isoDeadline,
            projectId: meeting.projectId ?? '',
            description: `Acordada en la reunión «${meeting.title}».${creating.evidence ? `\n«${creating.evidence}»` : ''}${creating.deadline && !isoDeadline ? `\nPlazo mencionado: ${creating.deadline}.` : ''}`,
          }}
          onClose={() => setCreating(null)}
          onSubmit={async (payload) => {
            const res = await fetch(`/api/kai-next/${tenant}/dev-meetings/${meetingId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'accept_task', taskId: creating.id, ...payload }) });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'No se pudo crear la tarea.');
            setCreating(null);
            onChanged(data.task);
          }}
        />
      );
    })()}
    </>
  );
}

// Sesión de una reunión que se repite en la fecha abierta desde el calendario: la grabación de ese día
// (resumen y enlace a su detalle), «Kai está programado» si es futura, o «Kai no grabó» si no hubo.
function RecurringSessionKai({ tenant, basePath, meeting, occurrence }) {
  const [sessions, setSessions] = useState(null);
  const kai = meeting.kai ?? {};
  const occStart = new Date(occurrence);
  const occEnd = new Date(occStart.getTime() + (new Date(meeting.end) - new Date(meeting.start)));
  const future = occEnd > new Date();
  useEffect(() => {
    if (future) return;
    fetch(`/api/kai-next/${tenant}/kai-sessions?meetingId=${encodeURIComponent(meeting.id)}`)
      .then((r) => (r.ok ? r.json() : { sessions: [] })).then((d) => setSessions(d.sessions ?? [])).catch(() => setSessions([]));
  }, [tenant, meeting.id, future]);
  const header = (label, cls) => (
    <div className="knx-kai-meet-h"><span className="knx-meeting-avatar knx-kai-meet-av">K</span><b>Kai en esta sesión</b>{label && <span className={`knx-rsvp-badge ${cls}`}>{label}</span>}</div>
  );
  if (future) {
    const sameDay = kai.joinAt && Math.abs(new Date(kai.joinAt) - occStart) < 12 * 3600000;
    return (
      <div className="knx-kai-meet">
        {header(kai.enabled ? (sameDay ? (KAI_STATUS[kai.status]?.[0] ?? 'Programado') : 'Programado') : 'Fuera', kai.enabled ? 'knx-rsvp--maybe' : 'knx-rsvp--no')}
        <p className="knx-kai-meet-p">{kai.enabled ? 'Kai entra a esta sesión a la hora de inicio, la graba y al terminar manda el resumen.' : 'Kai no entrará a las próximas sesiones.'}</p>
      </div>
    );
  }
  if (sessions === null) return <div className="knx-kai-meet">{header(null)}<p className="knx-kai-meet-p">Buscando la grabación de esta sesión…</p></div>;
  // La de esta fecha: dentro de las 14 h de la hora de inicio, la que salió bien antes que una con
  // error (a veces entraron dos bots a la misma sesión) y luego la más cercana.
  const bad = (x) => (x.status === 'error' || x.status === 'fatal' ? 1 : 0);
  const match = sessions
    .map((x) => ({ x, d: Math.abs(new Date(x.at) - occStart) }))
    .filter(({ d }) => d < 14 * 3600000)
    .sort((a, b) => bad(a.x) - bad(b.x) || a.d - b.d)[0]?.x;
  if (!match) {
    return <div className="knx-kai-meet">{header('Sin grabación', 'knx-rsvp--no')}<p className="knx-kai-meet-p">Kai no grabó esta sesión.</p></div>;
  }
  const href = `${basePath}/${tenant}/grabaciones/${match.botId}`;
  const failed = match.status === 'error' || match.status === 'fatal';
  return (
    <div className="knx-kai-meet">
      {header(failed ? (match.retryAt ? 'Reintentando' : 'Error') : match.live ? (KAI_STATUS[match.status]?.[0] ?? 'En curso') : 'Listo', failed && !match.retryAt ? 'knx-rsvp--no' : failed || match.live ? 'knx-rsvp--maybe' : 'knx-rsvp--ok')}
      {failed && <p className="knx-canvas-error">{match.retryAt ? 'Kai tuvo un problema al procesar esta grabación y la vuelve a intentar sola.' : friendlySessionError(match.error)}</p>}
      {match.summary && <div className="knx-board-field"><label>Resumen</label><p className="knx-kai-meet-sum">{match.summary}</p></div>}
      {!failed && !match.summary && match.noSpeech && <p className="knx-kai-meet-p">Kai estuvo en la sesión, pero nadie habló.</p>}
      {(match.decisions > 0 || match.tasks > 0) && (
        <p className="knx-kai-meet-p">{[match.decisions ? `${match.decisions} ${match.decisions === 1 ? 'decisión' : 'decisiones'}` : null, match.pendingTasks ? `${match.pendingTasks} ${match.pendingTasks === 1 ? 'tarea' : 'tareas'} por revisar` : match.tasks ? `${match.tasks} ${match.tasks === 1 ? 'tarea' : 'tareas'}` : null].filter(Boolean).join(' · ')}</p>
      )}
      <div className="knx-kai-meet-actions">
        <a className="knx-canvas-mini" href={href}>{failed ? 'Ver detalle' : 'Abrir detalle'}</a>
        {match.hasRecording && !failed && <a className="knx-canvas-mini" href={`/api/kai-next/${tenant}/kai-sessions/${match.botId}?recording=1`} target="_blank" rel="noreferrer">Ver grabación</a>}
      </div>
    </div>
  );
}

function KaiMeetingSection({ tenant, basePath, meetingId, meeting, occurrence = null, canManage, onChanged, roster = [], projects = [], userName, userEmail }) {
  const kai = meeting.kai ?? {};
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const [copied, setCopied] = useState(false);
  const recHref = `/api/kai-next/${tenant}/dev-meetings/${meetingId}?recording=1`;
  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(summaryText(meeting, kai.analysis));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErr('No se pudo copiar: tu navegador no dio permiso.');
    }
  };
  const act = async (key, body) => {
    setBusy(key); setErr(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/dev-meetings/${meetingId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo.');
      onChanged();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };

  // Reunión que se repite, abierta desde una fecha del calendario: esa sesión, no la serie.
  if (meeting.recurrence && occurrence) return <RecurringSessionKai tenant={tenant} basePath={basePath} meeting={meeting} occurrence={occurrence} />;

  if (!kai.enabled && !kai.analysis) {
    if (!meeting.meetLink || !canManage || new Date(meeting.end) < new Date()) return null;
    // Solo reuniones creadas con "Sumar a Kai" (su Meet deja entrar al bot sin admitirlo).
    if (!meeting.meetOpen) {
      return <p className="knx-kai-meet-p">Kai no está en esta reunión. Para que grabe y resuma, crea la reunión con «Sumar a Kai» marcado.</p>;
    }
    return (
      <div className="knx-kai-meet">
        <div className="knx-kai-meet-h"><span className="knx-meeting-avatar knx-kai-meet-av">K</span><b>Kai no está en esta reunión</b></div>
        <p className="knx-kai-meet-p">Si lo sumas, entra como un integrante más, graba audio y video, y al terminar manda el resumen a los invitados.</p>
        <button type="button" className="knx-new-chat" disabled={busy} onClick={() => act('on', { action: 'enable_kai' })}>{busy ? 'Sumando…' : 'Sumar a Kai'}</button>
        {err && <p className="knx-canvas-error">{err}</p>}
      </div>
    );
  }

  // Kai fuera de una reunión que ya tiene resumen (p. ej. se apretó «Sacar a Kai» en una semanal):
  // el resumen se sigue mostrando y se puede volver a sumar para las próximas sesiones.
  const off = !kai.enabled;
  const upcoming = !!meeting.recurrence || new Date(meeting.end) > new Date();
  const canReenable = off && canManage && meeting.meetOpen && meeting.meetLink && upcoming;
  const [label, hint] = off
    ? ['Fuera', upcoming ? 'Kai no entrará a las próximas sesiones.' : null]
    : KAI_STATUS[kai.status] ?? ['Programado', null];
  const a = kai.analysis;
  return (
    <div className="knx-kai-meet">
      <div className="knx-kai-meet-h">
        <span className="knx-meeting-avatar knx-kai-meet-av">K</span>
        <b>Kai en la reunión</b>
        <span className={`knx-rsvp-badge ${off ? 'knx-rsvp--no' : kai.status === 'done' ? 'knx-rsvp--ok' : ['fatal', 'error'].includes(kai.status) ? 'knx-rsvp--no' : 'knx-rsvp--maybe'}`}>{label}</span>
      </div>
      {hint && (off || kai.status !== 'done') && <p className="knx-kai-meet-p">{hint}</p>}
      {kai.error && <p className="knx-canvas-error">{kai.retryAt ? 'Kai tuvo un problema al procesar esta grabación y la vuelve a intentar sola.' : friendlySessionError(kai.error)}</p>}
      <div className="knx-kai-meet-actions">
        {kai.processedBotId && (kai.analysis || kai.error) && kai.status !== 'processing' && <a className="knx-canvas-mini" href={`${basePath}/${tenant}/grabaciones/${kai.processedBotId}`}>Abrir detalle</a>}
        {kai.status === 'done' && <a className="knx-canvas-mini" href={recHref} target="_blank" rel="noreferrer">Ver grabación</a>}
        {kai.analysis?.summary && <button type="button" className="knx-canvas-mini" onClick={copySummary}>{copied ? 'Copiado ✓' : 'Copiar resumen'}</button>}
        {canManage && kai.status === 'error' && kai.botId && <button type="button" className="knx-canvas-mini" disabled={!!busy} onClick={() => act('retry', { action: 'retry' })}>{busy === 'retry' ? 'Reintentando…' : 'Reintentar'}</button>}
        {canReenable && <button type="button" className="knx-canvas-mini" disabled={!!busy} onClick={() => act('on', { action: 'enable_kai' })}>{busy === 'on' ? 'Sumando…' : 'Volver a sumar a Kai'}</button>}
        {canManage && kai.enabled && ['scheduled', null, undefined].includes(kai.status) && <button type="button" className="knx-canvas-mini" disabled={!!busy} onClick={() => act('off', { action: 'disable_kai' })}>Sacar a Kai</button>}
      </div>

      {a && (
        <>
          {a.noSpeech ? <p className="knx-kai-meet-p">Kai estuvo en la reunión, pero nadie habló: no hay nada que resumir.</p> : !a.hasSubstantiveContent && <p className="knx-kai-meet-p">La grabación no tuvo conversación de fondo (¿una prueba?). No se mandó resumen.</p>}
          {a.summary && <div className="knx-board-field"><label>Resumen</label><p className="knx-kai-meet-sum">{a.summary}</p></div>}
          <KaiAnalysisBlocks tenant={tenant} meetingId={meetingId} meeting={meeting} analysis={a} recHref={recHref} canManage={canManage} roster={roster} projects={projects} userName={userName} userEmail={userEmail} onChanged={onChanged} />
          {kai.speakers?.length > 0 && <p className="knx-kai-meet-p">Hablaron: {kai.speakers.join(', ')}.</p>}
        </>
      )}
      {err && <p className="knx-canvas-error">{err}</p>}
    </div>
  );
}

// Copia los datos de la reunión (título, fecha y hora, Meet, asistentes y agenda) como texto, para
// pegarlos en un correo o un chat.
function CopyMeetingButton({ meeting }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const start = meeting.start ? new Date(meeting.start) : null;
    const end = meeting.end ? new Date(meeting.end) : null;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const fecha = start ? start.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '';
    const hora = start ? `${start.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}${end ? ` – ${end.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}` : ''} (${tz})` : '';
    const agenda = (meeting.description ?? '').split('\n').map((l) => l.trim())
      .filter((l) => l && !/^(Organizada por .* desde Kai\.|Kai se suma a esta reunión)/.test(l));
    const text = [
      meeting.title,
      [fecha && fecha.charAt(0).toUpperCase() + fecha.slice(1), hora].filter(Boolean).join(' · '),
      meeting.meetLink ? `Google Meet: ${meeting.meetLink}` : null,
      meeting.attendees?.length ? `Asistentes: ${meeting.attendees.map((a) => a.name || a.email).join(', ')}` : null,
      agenda.length ? `Agenda:\n${agenda.map((l) => `- ${l}`).join('\n')}` : null,
    ].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* sin permiso de portapapeles: no hay nada que hacer */ }
  };
  return (
    <button type="button" className="knx-canvas-mini" onClick={copy} aria-live="polite">
      {copied ? 'Copiado ✓' : 'Copiar datos'}
    </button>
  );
}

function MeetingDetailPanel({ tenant, basePath, meetingId, occurrence = null, userName, userEmail, roster, projects = [], onClose, onDeleted, onReschedule, onDuplicate, onTasksChanged }) {
  const [closing, handleClose] = useSidePanelClose(onClose);
  const [meeting, setMeeting] = useState(undefined);
  const [removeConfirm, setRemoveConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [proposeOpen, setProposeOpen] = useState(false);
  const [resolvingId, setResolvingId] = useState(null);

  const load = () => {
    setMeeting(undefined);
    fetch(`/api/kai-next/${tenant}/dev-meetings/${meetingId}`).then((r) => r.json()).then((d) => setMeeting(d.meeting ?? null)).catch(() => setMeeting(null));
  };
  useEffect(load, [tenant, meetingId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Clic afuera del panel lo cierra — se excluyen eventos/tarjetas de reunión (clickear otra ya
  // navega directo a esa, no hace falta cerrar-y-reabrir) y los modals propios (Editar/Proponer),
  // que tienen su propio backdrop fullscreen por encima del panel.
  const panelRef = useRef(null);
  useEffect(() => {
    const onDocMouseDown = (e) => {
      if (e.target.closest('.knx-week-event') || e.target.closest('.knx-meeting-card') || e.target.closest('.knx-meetings-modal-backdrop')) return;
      if (panelRef.current && !panelRef.current.contains(e.target)) handleClose();
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [handleClose]);

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      await fetch(`/api/kai-next/${tenant}/dev-meetings?meetingId=${meetingId}`, { method: 'DELETE' });
      handleClose(() => onDeleted(meetingId));
    } finally {
      setDeleting(false);
      setRemoveConfirm(false);
    }
  };

  // "Insight de Kai" en la tarjeta de propuesta del organizador — no es IA generativa, es un
  // freebusy real (mismo endpoint que el asistente de disponibilidad) contra la hora PROPUESTA,
  // resumido en una frase. Un fetch por propuesta pendiente, memoizado en `insights` para no
  // repetirlo en cada render.
  const [insights, setInsights] = useState({});
  useEffect(() => {
    if (!meeting?.proposals?.length) return;
    const internalAttendees = (meeting.attendees ?? []).filter((a) => roster.some((p) => p.email === a.email));
    const externalCount = (meeting.attendees ?? []).length - internalAttendees.length;
    meeting.proposals.forEach((p) => {
      if (insights[p.id] !== undefined) return;
      if (!internalAttendees.length) {
        setInsights((prev) => ({ ...prev, [p.id]: externalCount ? 'No veo el calendario de los invitados externos.' : null }));
        return;
      }
      const [h, m] = p.startTime.split(':').map(Number);
      const timeMin = new Date(`${p.date}T00:00:00`); timeMin.setHours(h, m, 0, 0);
      const timeMax = new Date(timeMin.getTime() + p.duration * 60000);
      fetch(`/api/kai-next/${tenant}/dev-meetings/freebusy`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emails: internalAttendees.map((a) => a.email), timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString() }),
      }).then((r) => r.json()).then((d) => {
        const busyNames = internalAttendees.filter((a) => (d.busy?.[a.email]?.busy ?? []).length > 0).map((a) => a.name?.split(' ')[0] || a.email);
        let text = busyNames.length
          ? `${busyNames.join(', ')} no ${busyNames.length > 1 ? 'están' : 'está'} libre a esa hora.`
          : `A esa hora están libres los ${internalAttendees.length} de tu equipo.`;
        if (externalCount) text += ' No veo el calendario de los invitados externos.';
        setInsights((prev) => ({ ...prev, [p.id]: text }));
      }).catch(() => setInsights((prev) => ({ ...prev, [p.id]: null })));
    });
  }, [meeting, roster]); // eslint-disable-line react-hooks/exhaustive-deps

  const resolveProposal = async (proposalId, accept) => {
    setResolvingId(proposalId);
    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      await fetch(`/api/kai-next/${tenant}/dev-meetings/${meetingId}/propose`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalId, accept, timeZone }),
      });
      load();
    } finally {
      setResolvingId(null);
    }
  };

  if (meeting === undefined) {
    return <div className="knx-side-panel"><p className="knx-knowledge-empty" style={{ padding: 20 }}>Cargando…</p></div>;
  }
  if (!meeting) {
    return <div className="knx-side-panel"><p className="knx-canvas-error" style={{ padding: 20 }}>No se pudo cargar la reunión.</p></div>;
  }
  const info = tipoInfo(meeting.tipo);
  // Dos caminos distintos, no el mismo botón con otro texto: si lo organizaste vos, "Editar"
  // cambia el evento real al toque (onReschedule → PATCH). Si te invitaron, "Proponer otra hora"
  // solo deja una propuesta pendiente (ProposeTimeModal → POST .../propose) — el organizador es
  // quien decide si se aplica de verdad al abrir el panel y aceptarla.
  // Por email, no por nombre (dos personas pueden compartir nombre) — mismo criterio que el
  // backend (ver isMeetingOwner en dev-meetings/route.js). Solo cae a comparar por nombre si a
  // la reunión le falta el email de creador (dato de antes de este campo).
  const isOrganizer = meeting.createdByEmail && userEmail
    ? meeting.createdByEmail === userEmail
    : !!meeting.createdByName && meeting.createdByName === userName;
  const proposals = meeting.proposals ?? [];

  return (
    <div className={`knx-side-panel${closing ? ' knx-side-panel--closing' : ''}`} ref={panelRef}>
      <div className="knx-side-panel-header">
        <span className="knx-meeting-detail-type" style={{ color: info.color, background: info.chipBg }}>{info.label}</span>
        <span style={{ marginLeft: 'auto' }} />
        <button type="button" className="knx-side-panel-close" onClick={() => handleClose()} aria-label="Cerrar">×</button>
      </div>
      <div className="knx-side-panel-thread knx-board-detail-body">
        <h2 className="knx-meeting-detail-title">{meeting.title}</h2>
        {(() => {
          // De una reunión que se repite se muestra la fecha de la sesión que se abrió.
          const st = occurrence ? new Date(occurrence) : new Date(meeting.start);
          const en = new Date(st.getTime() + (new Date(meeting.end) - new Date(meeting.start)));
          return <p className="knx-meeting-detail-meta">{fmtDateTime(st.toISOString())} – {fmtTime(en.toISOString())}{recurrenceLabel(meeting.recurrence) && ` · ↻ ${recurrenceLabel(meeting.recurrence)}`}</p>;
        })()}
        {meeting.meetLink && <p className="knx-meeting-detail-meta">Google Meet</p>}

        <div className="knx-meeting-detail-organizer">
          <Avatar name={meeting.createdByName} size={36} />
          <span>
            <span className="knx-meeting-detail-organizer-label">Organizada por</span>
            <span className="knx-meeting-detail-organizer-name">{meeting.createdByName ?? 'Equipo Bonsight'}</span>
          </span>
        </div>

        {proposals.length > 0 && (
          <div className="knx-proposal-list">
            {proposals.map((p) => {
              const newStart = new Date(`${p.date}T${p.startTime}:00`);
              const newEndMin = Number(p.startTime.split(':')[0]) * 60 + Number(p.startTime.split(':')[1]) + p.duration;
              const newEndLabel = `${String(Math.floor(newEndMin / 60) % 24).padStart(2, '0')}:${String(newEndMin % 60).padStart(2, '0')}`;
              return (
                <div key={p.id} className="knx-proposal-card">
                  <div className="knx-proposal-head">
                    <Avatar name={p.proposedByName} size={28} />
                    <span>
                      <span className="knx-proposal-head-name">{p.proposedByName} propone otro horario</span>
                      <span className="knx-proposal-head-time">{relTime(p.createdAt)}</span>
                    </span>
                  </div>
                  <p className="knx-proposal-change">
                    <s>{fmtDateTime(meeting.start)}</s> → <b>{newStart.toLocaleDateString('es', { day: 'numeric', month: 'short' })} {p.startTime}–{newEndLabel}</b>
                  </p>
                  {p.motivo && <p className="knx-epica-notas" style={{ marginLeft: 0 }}>«{p.motivo}»</p>}
                  {insights[p.id] && (
                    <div className="knx-meeting-detail-organizer" style={{ padding: '7px 10px', gap: 7 }}>
                      <span className="knx-meeting-avatar" style={{ width: 18, height: 18, fontSize: 9, background: 'var(--knx-deep)' }}>K</span>
                      <span style={{ fontSize: 12 }}>{insights[p.id]}</span>
                    </div>
                  )}
                  {isOrganizer ? (
                    <div className="knx-proposal-actions">
                      <button type="button" className="knx-new-chat" disabled={resolvingId === p.id} onClick={() => resolveProposal(p.id, true)}>
                        {resolvingId === p.id ? 'Aplicando…' : 'Aceptar y mover'}
                      </button>
                      <button type="button" className="knx-canvas-mini" disabled={resolvingId === p.id} onClick={() => resolveProposal(p.id, false)}>Rechazar</button>
                    </div>
                  ) : (
                    <span className="knx-canvas-ficha-progress">Pendiente de que {meeting.createdByName?.split(' ')[0] ?? 'el organizador'} decida.</span>
                  )}
                  {isOrganizer && (
                    <button type="button" className="knx-proposal-counter-link" onClick={() => onReschedule(meeting)}>Proponer otra</button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          {meeting.meetLink && <a href={meeting.meetLink} target="_blank" rel="noreferrer" className="knx-new-chat">Unirse</a>}
          <button type="button" className="knx-canvas-mini" onClick={() => (isOrganizer ? onReschedule(meeting) : setProposeOpen(true))}>
            {isOrganizer ? 'Editar' : 'Proponer otra hora'}
          </button>
          <button type="button" className="knx-canvas-mini" onClick={() => onDuplicate(meeting)}>Duplicar</button>
          <CopyMeetingButton meeting={meeting} />
        </div>

        <div className="knx-board-field">
          <label>Asistentes</label>
          <ul className="knx-meeting-attendee-list">
            {(meeting.attendees ?? []).map((a) => {
              const proposal = proposals.find((p) => p.proposedByName === a.name);
              return (
                <li key={a.email}>
                  <Avatar name={a.name || a.email} size={22} /> {a.name || a.email}
                  {a.optional && <span className="knx-rsvp-badge knx-rsvp--optional">Opcional</span>}
                  {proposal ? (
                    <span className="knx-rsvp-badge knx-rsvp--maybe">Propuso otro horario</span>
                  ) : (
                    <span className={`knx-rsvp-badge ${RESPONSE_CLASS[a.responseStatus] ?? 'knx-rsvp--pending'}`}>{RESPONSE_LABELS[a.responseStatus] ?? 'Pendiente'}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        {meeting.description?.trim() && (
          <div className="knx-board-field">
            <label>Agenda</label>
            <ol className="knx-meeting-agenda-list">
              {meeting.description.split('\n').filter((l) => l.trim() && !/^(Organizada por .* desde Kai\.|Kai se suma a esta reunión)/.test(l.trim())).map((line, i) => <li key={i}>{line}</li>)}
            </ol>
          </div>
        )}

        <KaiMeetingSection tenant={tenant} basePath={basePath} meetingId={meetingId} meeting={meeting} occurrence={occurrence} canManage={isOrganizer} roster={roster} projects={projects} userName={userName} userEmail={userEmail} onChanged={(task) => { load(); if (task) onTasksChanged?.(); }} />

        {meeting.projectName && (
          <a className="knx-meeting-project-chip" href={`${basePath}/${tenant}/proyectos?p=${meeting.projectId}`}>
            📁 Proyecto: {meeting.projectName}
          </a>
        )}

        {isOrganizer && (
          <button type="button" className="knx-delete-task-btn" onClick={() => setRemoveConfirm(true)}>Cancelar reunión</button>
        )}
      </div>

      <KaiNextConfirmDialog
        open={removeConfirm}
        title="¿Cancelar esta reunión?"
        message="Se borra el evento del calendario y se les avisa a todos los invitados por mail. No se puede deshacer."
        confirmLabel={deleting ? 'Cancelando…' : 'Cancelar reunión'}
        onConfirm={confirmDelete}
        onCancel={() => setRemoveConfirm(false)}
      />

      {proposeOpen && (
        <ProposeTimeModal
          tenant={tenant} meeting={meeting} roster={roster}
          onClose={() => setProposeOpen(false)}
          onProposed={() => { setProposeOpen(false); load(); }}
        />
      )}
    </div>
  );
}

export default function KaiNextMeetings({ tenant, tenantName, basePath, userName, userHandle, userEmail, isTeamUser }) {
  const [loggingOut, setLoggingOut] = useState(false);
  const [chats, setChats] = useState([]);
  const [projects, setProjects] = useState([]);
  const [allProjects, setAllProjects] = useState([]);
  const [roster, setRoster] = useState([]);
  const [externalContacts, setExternalContacts] = useState([]);
  const [meetings, setMeetings] = useState(null);
  const [view, setView] = useState('semana'); // 'semana' | 'lista'
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [meOnly, setMeOnly] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalInitial, setModalInitial] = useState(null);
  const [selectedMeetingId, setSelectedMeetingIdRaw] = useState(null);
  // Reunión que se repite: cada fecha es una sesión distinta (su grabación, resumen y tareas). El
  // calendario pasa la fecha que se tocó; desde la lista o un enlace no hay fecha y se ve la serie.
  const [selectedOccurrence, setSelectedOccurrence] = useState(null);
  const setSelectedMeetingId = (id, occurrence = null) => { setSelectedMeetingIdRaw(id); setSelectedOccurrence(occurrence); };
  // Enlace directo a una reunión (?m=id): lo usa el correo con el resumen de Kai.
  useEffect(() => {
    try {
      const m = new URLSearchParams(window.location.search).get('m');
      if (m && /^[A-Za-z0-9_-]+$/.test(m)) setSelectedMeetingId(m);
    } catch { /* sin URL: nada */ }
  }, []);
  const [unimported, setUnimported] = useState([]);
  const [unimportedBusyId, setUnimportedBusyId] = useState(null);

  // Invitaciones de organizadores de fuera del equipo (el servidor revisa Calendar una vez al
  // día) — se cargan solo al abrir Reuniones, no en el refresco de cada minuto.
  const loadUnimported = () => {
    fetch(`/api/kai-next/${tenant}/dev-meetings/unimported`).then((r) => r.json()).then((d) => setUnimported(d.candidates ?? [])).catch(() => null);
  };
  useEffect(() => { loadUnimported(); }, [tenant]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleImportCandidate = async (calendarEventId) => {
    setUnimportedBusyId(calendarEventId);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/dev-meetings/unimported`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ calendarEventId, action: 'import' }),
      });
      const d = await res.json();
      if (res.ok) {
        setMeetings((prev) => [d.meeting, ...(prev ?? [])]);
        setUnimported((prev) => prev.filter((c) => c.calendarEventId !== calendarEventId));
      }
    } finally {
      setUnimportedBusyId(null);
    }
  };
  const handleDismissCandidate = async (calendarEventId) => {
    setUnimported((prev) => prev.filter((c) => c.calendarEventId !== calendarEventId));
    await fetch(`/api/kai-next/${tenant}/dev-meetings/unimported`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ calendarEventId, action: 'dismiss' }),
    }).catch(() => null);
  };

  // Tareas tipo Google Tasks (fila arriba de la grilla semanal) — intenta sincronizar de verdad
  // al Google Tasks de quien la crea; si esa cuenta no es una identidad real de Workspace, el
  // backend la guarda igual, solo que sin espejo (ver lib/kai/tasks.js).
  const [tasks, setTasks] = useState([]);
  // El carril de tareas cambia de alto recién cuando esto llega — WeekCalendarView lo usa para
  // no posicionar el scroll ("ahora" a un tercio) hasta que esa altura ya es la final, y para
  // no reaccionar a cada actualización posterior de `tasks` (tildar una, agregar otra).
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const loadTasks = () => {
    fetch(`/api/kai-next/${tenant}/dev-meetings/tasks`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setTasks(d.tasks ?? []); }).catch(() => null).finally(() => setTasksLoaded(true));
  };
  useEffect(() => { loadTasks(); }, [tenant]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleToggleTask = async (task) => {
    const done = !task.done;
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, done } : t)));
    await fetch(`/api/kai-next/${tenant}/dev-meetings/tasks`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: task.id, done }),
    }).catch(() => null);
  };
  // A diferencia de marcar hecha, no es optimista: la tarjeta cambia de día, así que solo se
  // mueve cuando el servidor confirmó, y si falla el popover sigue abierto con el error.
  const handleUpdateTaskDates = async (task, dates) => {
    const res = await fetch(`/api/kai-next/${tenant}/dev-meetings/tasks`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: task.id, ...dates }),
    });
    if (!res.ok) throw new Error('No se pudo guardar.');
    const { task: updated } = await res.json();
    setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
  };
  const handleDeleteTask = async (task) => {
    setTasks((prev) => prev.filter((t) => t.id !== task.id));
    await fetch(`/api/kai-next/${tenant}/dev-meetings/tasks?taskId=${task.id}`, { method: 'DELETE' }).catch(() => null);
  };
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [taskModalDate, setTaskModalDate] = useState(null); // string YYYY-MM-DD, o null = cerrado
  const openTaskModal = (dateStr) => setTaskModalDate(dateStr);
  const onTaskCreated = (task) => { setTasks((prev) => [...prev, task]); setTaskModalDate(null); };

  useEffect(() => {
    fetch(`/api/kai-next/${tenant}`).then((r) => r.json()).then((d) => setChats(d.conversations ?? [])).catch(() => null);
    fetch(`/api/kai/${tenant}/team-roster`).then((r) => r.json()).then((d) => setRoster(d.roster ?? [])).catch(() => null);
    fetch(`/api/kai-next/${tenant}/dev-meetings/external-contacts`).then((r) => r.json()).then((d) => setExternalContacts(d.contacts ?? [])).catch(() => null);
    fetch(`/api/kai-next/${tenant}/projects`).then((r) => r.json())
      .then((d) => {
        // Bonsight: reuniones de proyectos de Desarrollo. Otros tenants (Sesuveca): cualquier proyecto.
        setProjects((d.projects ?? []).filter((p) => tenant !== 'bonsight' || p.projectKind === 'desarrollo'));
        // Las tareas (a diferencia de las reuniones) pueden colgar de cualquier tipo de
        // proyecto, no solo 'desarrollo' — por eso van con la lista completa, sin filtrar.
        setAllProjects(d.projects ?? []);
      })
      .catch(() => null);
  }, [tenant]);

  const loadMeetings = () => {
    fetch(`/api/kai-next/${tenant}/dev-meetings`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setMeetings(d.meetings ?? []); }).catch(() => null);
  };
  useEffect(() => { loadMeetings(); }, [tenant]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pantalla siempre al día: reuniones y tareas cada minuto (y al volver a la pestaña). El
  // re-render de cada minuto también mueve la línea de "ahora" y el "la próxima empieza en N
  // min". En pestaña oculta no se consulta nada.
  const [, setTick] = useState(0);
  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      last = Date.now();
      loadMeetings();
      loadTasks();
      setTick((n) => n + 1);
    };
    const onVisible = () => { if (Date.now() - last > 15_000) refresh(); };
    const id = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, [tenant]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const openSchedule = (initial) => { setModalInitial(initial ?? null); setModalOpen(true); };
  const onMeetingCreated = (meeting, wasEditing) => {
    setMeetings((prev) => (wasEditing
      ? (prev ?? []).map((m) => (m.id === meeting.id ? meeting : m))
      : [meeting, ...(prev ?? [])]));
    setModalOpen(false);
    setModalInitial(null);
    // Si era tipo Cliente, puede haber externos nuevos guardados — se refresca para que la
    // próxima vez que se abra el picker ya los sugiera sin tener que recargar la página.
    if (meeting.tipo === 'cliente') {
      fetch(`/api/kai-next/${tenant}/dev-meetings/external-contacts`).then((r) => r.json()).then((d) => setExternalContacts(d.contacts ?? [])).catch(() => null);
    }
  };
  const onMeetingDeleted = (id) => {
    setMeetings((prev) => (prev ?? []).filter((m) => m.id !== id));
    setSelectedMeetingId(null);
  };
  const REPEAT_BY_RECURRENCE = { 'WEEKLY-1': 'weekly', 'WEEKLY-2': 'biweekly', 'MONTHLY-1': 'monthly' };
  const handleReschedule = (meeting) => {
    const startDate = new Date(meeting.start);
    const endDate = new Date(meeting.end);
    openSchedule({
      meetingId: meeting.id,
      title: meeting.title, tipo: meeting.tipo, description: meeting.description,
      attendees: (meeting.attendees ?? []).map((a) => ({ email: a.email, name: a.name || a.email, external: !roster.some((p) => p.email === a.email), optional: !!a.optional })),
      projectId: meeting.projectId ?? '',
      date: toDateInput(startDate), startTime: `${String(startDate.getHours()).padStart(2, '0')}:${String(startDate.getMinutes()).padStart(2, '0')}`,
      duration: Math.round((endDate - startDate) / 60000),
      repeat: meeting.recurrence
        ? (meeting.recurrence.freq === 'MONTHLY_WEEKDAY' ? 'monthly_weekday' : (REPEAT_BY_RECURRENCE[`${meeting.recurrence.freq}-${meeting.recurrence.interval}`] ?? 'weekly'))
        : 'none',
    });
    setSelectedMeetingId(null);
  };
  // Mismo pre-llenado que "Editar" (título, tipo, invitados, proyecto, recurrencia) pero SIN
  // meetingId — el modal lo detecta (isEditing = !!meetingId) y hace POST en vez de PATCH, así
  // que al guardar queda una reunión nueva y separada, no se toca la original. Fecha/hora se
  // dejan vacías a propósito: no tiene sentido duplicar al mismo horario exacto, quien duplica
  // elige cuándo va la nueva.
  const handleDuplicate = (meeting) => {
    openSchedule({
      title: meeting.title, tipo: meeting.tipo, description: meeting.description,
      attendees: (meeting.attendees ?? []).map((a) => ({ email: a.email, name: a.name || a.email, external: !roster.some((p) => p.email === a.email), optional: !!a.optional })),
      projectId: meeting.projectId ?? '',
      duration: Math.round((new Date(meeting.end) - new Date(meeting.start)) / 60000),
      repeat: meeting.recurrence
        ? (meeting.recurrence.freq === 'MONTHLY_WEEKDAY' ? 'monthly_weekday' : (REPEAT_BY_RECURRENCE[`${meeting.recurrence.freq}-${meeting.recurrence.interval}`] ?? 'weekly'))
        : 'none',
    });
    setSelectedMeetingId(null);
  };
  // Click (o arrastre, como Google Calendar) en un hueco vacío de la grilla semanal — abre el
  // modal de agendar con esa fecha/hora/duración ya cargadas, nada más (sin asistentes/tipo
  // precargados, eso lo completa quien agenda). Un click simple (sin arrastrar) manda 30min.
  const handleCreateAt = (day, time, duration) => {
    openSchedule({ date: toDateInput(day), startTime: time, duration: duration || 30 });
  };

  const today = new Date();
  const todaysMeetings = (meetings ?? []).filter((m) => m.start && sameDay(new Date(m.start), today)).sort((a, b) => a.start.localeCompare(b.start));
  const nextMeeting = todaysMeetings.find((m) => new Date(m.start) > today);
  const minutesToNext = nextMeeting ? Math.round((new Date(nextMeeting.start) - today) / 60000) : null;

  return (
    <div className="knx-shell">
      <KaiNextSidebar
        tenant={tenant} tenantName={tenantName} userName={userName} userHandle={userHandle}
        isTeamUser={isTeamUser} basePath={basePath} chats={chats}
        onDeleteChat={handleDeleteChat} onLogout={handleLogout} loggingOut={loggingOut} active="meetings"
      />
      <main className="knx-main">
        <div className="knx-analisis-page">
          <div className="knx-analisis-top">
            <div className="knx-analisis-head">
              <h1>Reuniones</h1>
              <p>
                {meetings === null ? 'Cargando…' : todaysMeetings.length
                  ? `Hoy tienes ${todaysMeetings.length} ${todaysMeetings.length === 1 ? 'reunión' : 'reuniones'}${minutesToNext != null ? ` · la próxima empieza en ${minutesToNext} min` : ''}`
                  : 'Sin reuniones hoy.'}
              </p>
            </div>
            <div className="knx-menu-wrap">
              <button type="button" className="knx-new-chat" onClick={() => setCreateMenuOpen((v) => !v)}>+ Crear ▾</button>
              {createMenuOpen && (
                <>
                  <div className="knx-menu-backdrop" onClick={() => setCreateMenuOpen(false)} />
                  <div className="knx-menu">
                    <button type="button" onClick={() => { setCreateMenuOpen(false); openSchedule(null); }}>📅 Reunión</button>
                    <button type="button" onClick={() => { setCreateMenuOpen(false); openTaskModal(toDateInput(new Date())); }}>☑️ Tarea</button>
                  </div>
                </>
              )}
            </div>
          </div>

          {unimported.map((c) => (
            <div key={c.calendarEventId} className="knx-meetings-import-banner">
              <span>
                {c.organizer ? <>{c.organizer} te invitó a </> : <>Te invitaron a </>}<strong>&ldquo;{c.title}&rdquo;</strong> — {fmtDateTime(c.start)} → {fmtTime(c.end)}. ¿La agregamos a Kai?
              </span>
              <div className="knx-meetings-import-banner-actions">
                <button type="button" className="knx-canvas-mini" disabled={unimportedBusyId === c.calendarEventId} onClick={() => handleDismissCandidate(c.calendarEventId)}>Ignorar</button>
                <button type="button" className="knx-analisis-sources-save" disabled={unimportedBusyId === c.calendarEventId} onClick={() => handleImportCandidate(c.calendarEventId)}>
                  {unimportedBusyId === c.calendarEventId ? 'Importando…' : 'Importar'}
                </button>
              </div>
            </div>
          ))}

          <div className="knx-meetings-toolbar">
            {view === 'semana' && (
              <div className="knx-meetings-week-nav">
                <button type="button" aria-label="Semana anterior" onClick={() => setWeekStart((w) => addDays(w, -7))}>‹</button>
                <button type="button" className="knx-canvas-mini" onClick={() => setWeekStart(startOfWeek(new Date()))}>Hoy</button>
                <button type="button" aria-label="Semana siguiente" onClick={() => setWeekStart((w) => addDays(w, 7))}>›</button>
                <span className="knx-meetings-week-range">
                  {weekStart.toLocaleDateString('es', { day: 'numeric', month: 'short' })} – {addDays(weekStart, 6).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })}
                </span>
              </div>
            )}
            <span style={{ flexGrow: 1 }} />
            <button type="button" className={`knx-filter-pill${!meOnly ? ' knx-filter-pill--active' : ''}`} onClick={() => setMeOnly(false)}>Todo el equipo</button>
            <button type="button" className={`knx-filter-pill${meOnly ? ' knx-filter-pill--active' : ''}`} onClick={() => setMeOnly(true)}>Solo las mías</button>
            <div className="knx-meetings-view-toggle">
              <button type="button" className={view === 'semana' ? 'knx-meetings-view-toggle--active' : ''} onClick={() => setView('semana')}>Semana</button>
              <button type="button" className={view === 'lista' ? 'knx-meetings-view-toggle--active' : ''} onClick={() => setView('lista')}>Lista</button>
            </div>
          </div>

          {view === 'semana' && (
            <div className="knx-meetings-legend">
              {TIPO_OPTIONS.map((t) => (
                <span key={t.id}><span className="knx-meetings-legend-dot" style={{ background: t.chipBg, borderLeft: `3px solid ${t.border}` }} />{t.label}</span>
              ))}
            </div>
          )}

          {meetings === null ? (
            <p className="knx-knowledge-empty">Cargando…</p>
          ) : view === 'semana' ? (
            <WeekCalendarView
              meetings={meetings} weekStart={weekStart} meOnly={meOnly} userEmail={userEmail} userName={userName}
              onSelectMeeting={setSelectedMeetingId} onCreateAt={handleCreateAt}
              tasks={tasks} tasksLoaded={tasksLoaded} onToggleTask={handleToggleTask} onDeleteTask={handleDeleteTask} onUpdateTaskDates={handleUpdateTaskDates} onOpenTaskModal={openTaskModal}
              basePath={basePath} tenant={tenant}
            />
          ) : !meetings.length ? (
            <p className="knx-knowledge-empty">Sin reuniones agendadas todavía.</p>
          ) : (
            <div className="knx-meeting-card-list">
              {meetings.filter((m) => !meOnly || (m.attendees ?? []).some((a) => a.email === userEmail)).map((m) => (
                <MeetingCard key={m.id} meeting={m} onOpen={setSelectedMeetingId} />
              ))}
            </div>
          )}
        </div>
      </main>

      {modalOpen && (
        <ScheduleMeetingModal
          tenant={tenant} roster={roster} externalContacts={externalContacts} projects={projects} organizerName={userName}
          initialData={modalInitial}
          onClose={() => { setModalOpen(false); setModalInitial(null); }}
          onCreated={onMeetingCreated}
        />
      )}

      {taskModalDate && (
        <TaskModal
          tenant={tenant} roster={roster} projects={allProjects} organizerName={userName} organizerEmail={userEmail}
          initialDate={taskModalDate}
          onClose={() => setTaskModalDate(null)}
          onCreated={onTaskCreated}
        />
      )}

      {selectedMeetingId && (
        <MeetingDetailPanel
          key={`${selectedMeetingId}-${selectedOccurrence ?? ''}`}
          tenant={tenant} basePath={basePath} meetingId={selectedMeetingId} occurrence={selectedOccurrence} userName={userName} userEmail={userEmail} roster={roster}
          projects={allProjects} onTasksChanged={loadTasks}
          onClose={() => setSelectedMeetingId(null)}
          onDeleted={onMeetingDeleted}
          onReschedule={handleReschedule}
          onDuplicate={handleDuplicate}
        />
      )}
    </div>
  );
}
