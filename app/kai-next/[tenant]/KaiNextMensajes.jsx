'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import KaiNextSidebar, { chatTokenStorageKey } from './KaiNextSidebar';
import { Avatar } from './KaiNextMeetings';
import { PriorityLinkChip, usePriorityLinkItems } from './KaiNextPriorityLink';
import { renderMessage } from '@/lib/shared/markdown';

// Mensajes entre personas del equipo (lib/kaiNext/teamChat.js): conversaciones con una o más
// personas, menciones con @ (avisan por la bandeja de Kai y por correo) y referencias con # a
// proyectos, pruebas o tareas (se ven como chips con su estado al día).
//
// Refresco: con la conversación abierta, cada 3 s se piden solo los mensajes nuevos (?after=n) con
// el pase firmado; la lista de conversaciones, cada 30 s. Nada con la pestaña oculta.

const POLL_MS = 3000;
// Kai como participante (lib/kaiNext/kaiInChat.js): responde cuando lo mencionan con @Kai, o a todo
// si la conversación es solo entre una persona y Kai.
const KAI_EMAIL = 'kai';
const KAI_OPTION = { email: KAI_EMAIL, name: 'Kai', hint: 'Responde cuando lo mencionas con @Kai' };
const KAI_THINK_MS = 150000;
function PersonAvatar({ email, name, size }) {
  if (email === KAI_EMAIL) return <span className="knx-meeting-avatar knx-tc-kai-av" style={{ width: size, height: size, fontSize: Math.round(size * 0.45) }} aria-hidden="true">K</span>;
  return <Avatar name={name} size={size} />;
}
const LIST_MS = 30000;
const TYPE_LABEL = { proyecto: 'Proyecto', prueba: 'Prueba', tarea: 'Tarea' };

const chatName = (chat, me) => chat.title || chat.members.filter((m) => m.email !== me?.email).map((m) => m.name.split(' ')[0]).join(', ') || 'Solo tú';
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
function fmtDay(iso) {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(today); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Hoy';
  if (d.toDateString() === y.toDateString()) return 'Ayer';
  const s = d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function fmtListTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? fmtTime(iso) : d.toLocaleDateString('es', { day: 'numeric', month: 'short' });
}
// Emoticones más usados en un chat de trabajo (pedido del equipo, 2026-12-16).
const EMOJIS = ['😀', '😂', '🙂', '😉', '😊', '😍', '🤔', '😅', '😬', '😮', '😢', '😡', '🙏', '👍', '👎', '👏', '🙌', '💪', '👀', '🤝', '✅', '❌', '⚠️', '🔥', '🚀', '🎉', '💡', '📌', '📎', '📅', '⏰', '📈', '📉', '💰', '🐛', '🔧', '☕', '❤️', '💯', '👌'];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ── Mensaje: texto con @{email} y #{i} ─────────────────────────────────────────────────────────
function MessageText({ msg, members, me, items, basePath, tenant }) {
  const names = useMemo(() => new Map(members.map((m) => [m.email, m.name])), [members]);
  if (msg.by.email === KAI_EMAIL) return <div className="knx-tc-text knx-tc-text--kai">{renderMessage(msg.text, { prefix: "knx-tc-md" })}</div>;
  const parts = String(msg.text).split(/(@\{[^}]+\}|#\{\d+\})/g);
  // Solo emoticones (hasta 3): se muestran grandes.
  const jumbo = /^(\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic})*\s*){1,3}$/u.test(String(msg.text).trim());
  return (
    <p className={`knx-tc-text${jumbo ? ' knx-tc-text--jumbo' : ''}`}>
      {parts.map((part, i) => {
        const mention = part.match(/^@\{([^}]+)\}$/);
        if (mention) {
          const email = mention[1].toLowerCase();
          return <span key={i} className={`knx-tc-mention${email === me?.email ? ' knx-tc-mention--me' : ''}`}>@{(names.get(email) || email).split(' ')[0]}</span>;
        }
        const ref = part.match(/^#\{(\d+)\}$/);
        if (ref) {
          const r = msg.refs?.[Number(ref[1])];
          return r ? <PriorityLinkChip key={i} link={r} items={items} basePath={basePath} tenant={tenant} /> : null;
        }
        return <span key={i}>{part}</span>;
      })}
    </p>
  );
}

// ── Reacciones ─────────────────────────────────────────────────────────────────────────────────
const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '🙏'];

// Barra que aparece al pasar el mouse por un mensaje: reacciones rápidas y «+» con todos.
function ReactBar({ mine, onReact }) {
  const [more, setMore] = useState(false);
  return (
    <div className={`knx-tc-reactbar${mine ? ' knx-tc-reactbar--mine' : ''}${more ? ' knx-tc-reactbar--open' : ''}`} role="toolbar" aria-label="Reaccionar">
      {QUICK_REACTIONS.map((e) => <button key={e} type="button" onClick={() => onReact(e)} aria-label={`Reaccionar con ${e}`}>{e}</button>)}
      <button type="button" className="knx-tc-reactbar-more" onClick={() => setMore((v) => !v)} aria-label="Más emoticones" aria-expanded={more}>+</button>
      {more && (
        <>
          <div className="knx-tc-emoji-scrim" onClick={() => setMore(false)} aria-hidden="true" />
          <div className="knx-tc-emoji-pop knx-tc-react-pop" role="dialog" aria-label="Elegir reacción">
            {EMOJIS.map((e) => <button key={e} type="button" onClick={() => { onReact(e); setMore(false); }} aria-label={`Reaccionar con ${e}`}>{e}</button>)}
          </div>
        </>
      )}
    </div>
  );
}

// Reacciones bajo un mensaje: «👍 2», resaltada si la mía está; clic pone o saca la mía.
function Reactions({ list, me, members, onReact, mine }) {
  const entries = Object.entries(list ?? {}).filter(([, who]) => who?.length);
  if (!entries.length) return null;
  const names = new Map(members.map((m) => [m.email, m.name.split(' ')[0]]));
  return (
    <div className={`knx-tc-reactions${mine ? ' knx-tc-reactions--mine' : ''}`}>
      {entries.map(([e, who]) => {
        const iDid = who.includes(me.email);
        const others = who.filter((x) => x !== me.email).map((x) => names.get(x) || x);
        const label = iDid
          ? (others.length ? `Tú y ${others.join(', ')} reaccionaron` : 'Reaccionaste')
          : `${others.join(', ')} ${others.length > 1 ? 'reaccionaron' : 'reaccionó'}`;
        return (
          <button key={e} type="button" className={`knx-tc-reaction${iDid ? ' knx-tc-reaction--me' : ''}`} onClick={() => onReact(e)} title={`${label} con ${e}`} aria-pressed={iDid}>
            <span>{e}</span><b>{who.length}</b>
          </button>
        );
      })}
    </div>
  );
}

// ── Elegir personas (nueva conversación y sumar personas) ──────────────────────────────────────
function PeoplePicker({ roster, exclude = [], selected, onToggle }) {
  const [q, setQ] = useState('');
  const skip = new Set(exclude);
  const list = roster.filter((p) => !skip.has(p.email) && (!q.trim() || `${p.name} ${p.email}`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <div className="knx-tc-picker">
      <input type="search" placeholder="Buscar persona" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar persona" autoFocus />
      <ul>
        {list.map((p) => (
          <li key={p.email}>
            <label>
              <input type="checkbox" checked={selected.includes(p.email)} onChange={() => onToggle(p.email)} />
              <PersonAvatar email={p.email} name={p.name} size={24} />
              <span>{p.name}<small>{p.hint || p.email}</small></span>
            </label>
          </li>
        ))}
        {!list.length && <li className="knx-tc-picker-empty">Nadie coincide.</li>}
      </ul>
    </div>
  );
}

function Modal({ title, children, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="knx-meetings-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="knx-tc-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="knx-tc-modal-h"><b>{title}</b><button type="button" className="knx-side-panel-close" onClick={onClose} aria-label="Cerrar">×</button></div>
        {children}
      </div>
    </div>
  );
}

// ── Editor: @ menciona a alguien de la conversación, # referencia un proyecto, prueba o tarea ──
function Composer({ chat, me, items, loadItems, onSend, disabled }) {
  const [text, setText] = useState('');
  const [mentions, setMentions] = useState([]); // [{ email, name }]
  const [refs, setRefs] = useState([]); // [{ type, id, projectId, label, projectName }]
  const [suggest, setSuggest] = useState(null); // { kind: '@'|'#', query, start }
  const [sel, setSel] = useState(0);
  const [sending, setSending] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const ref = useRef(null);
  // Inserta el emoji donde está el cursor (o al final) y deja el foco en el texto.
  const insertEmoji = (emoji) => {
    const el = ref.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    setText(text.slice(0, start) + emoji + text.slice(end));
    setEmojiOpen(false);
    requestAnimationFrame(() => { if (!el) return; el.focus(); const pos = start + emoji.length; el.setSelectionRange(pos, pos); });
  };

  const others = chat.members.filter((m) => m.email !== me.email);
  const options = useMemo(() => {
    if (!suggest) return [];
    const q = suggest.query.toLowerCase();
    if (suggest.kind === '@') return others.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 8).map((m) => ({ key: m.email, label: m.name, sub: null, value: m }));
    return (items ?? []).filter((it) => `${it.label} ${it.projectName ?? ''}`.toLowerCase().includes(q)).slice(0, 8)
      .map((it) => ({ key: `${it.type}:${it.id}`, label: it.label, sub: `${TYPE_LABEL[it.type]}${it.projectName ? ` · ${it.projectName}` : ''} · ${it.status}`, value: it }));
  }, [suggest, others, items]);

  const detect = (value, caret) => {
    const before = value.slice(0, caret);
    const m = before.match(/(^|\s)([@#])([^\s@#]{0,40})$/u);
    if (!m) { setSuggest(null); return; }
    if (m[2] === '#') loadItems();
    setSuggest({ kind: m[2], query: m[3], start: caret - m[3].length - 1 });
    setSel(0);
  };

  const pick = (opt) => {
    const el = ref.current;
    const caret = el.selectionStart;
    const label = suggest.kind === '@' ? opt.value.name.split(' ')[0] : opt.value.label;
    const insert = `${suggest.kind}${label} `;
    const next = text.slice(0, suggest.start) + insert + text.slice(caret);
    setText(next);
    if (suggest.kind === '@') setMentions((prev) => (prev.some((x) => x.email === opt.value.email) ? prev : [...prev, opt.value]));
    else setRefs((prev) => (prev.some((x) => x.type === opt.value.type && x.id === opt.value.id) ? prev : [...prev, opt.value]));
    setSuggest(null);
    requestAnimationFrame(() => { el.focus(); const pos = suggest.start + insert.length; el.setSelectionRange(pos, pos); });
  };

  // "@Rafa" → "@{rafa@…}", "#Nombre de tarea" → "#{0}". Solo lo que sigue en el texto.
  const build = () => {
    let out = text.trim();
    for (const m of mentions) out = out.replace(new RegExp(`@${escapeRe(m.name.split(' ')[0])}(?![\\p{L}\\p{N}])`, 'gu'), `@{${m.email}}`);
    const used = [];
    for (const r of refs) {
      const re = new RegExp(`#${escapeRe(r.label)}`, 'g');
      if (!re.test(out)) continue;
      const i = used.length;
      used.push({ type: r.type, id: r.id, projectId: r.projectId, label: r.label, projectName: r.projectName ?? null });
      out = out.replace(new RegExp(`#${escapeRe(r.label)}`, 'g'), `#{${i}}`);
    }
    return { text: out, refs: used };
  };

  const send = async () => {
    if (!text.trim() || sending || disabled) return;
    setSending(true);
    const ok = await onSend(build());
    setSending(false);
    if (ok) { setText(''); setMentions([]); setRefs([]); setSuggest(null); }
  };

  const onKeyDown = (e) => {
    if (suggest && options.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => (s + 1) % options.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => (s - 1 + options.length) % options.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(options[sel]); return; }
      if (e.key === 'Escape') { setSuggest(null); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  return (
    <div className="knx-tc-composer">
      {suggest && (
        <div className="knx-tc-suggest" role="listbox" aria-label={suggest.kind === '@' ? 'Mencionar a' : 'Referenciar'}>
          <div className="knx-tc-suggest-h">{suggest.kind === '@' ? 'Mencionar a' : 'Proyecto, prueba o tarea'}</div>
          {suggest.kind === '#' && !items && <div className="knx-tc-suggest-empty">Cargando…</div>}
          {options.map((o, i) => (
            <button key={o.key} type="button" role="option" aria-selected={i === sel} className={`knx-tc-suggest-opt${i === sel ? ' knx-tc-suggest-opt--on' : ''}`} onMouseDown={(e) => { e.preventDefault(); pick(o); }}>
              <span>{o.label}</span>{o.sub && <small>{o.sub}</small>}
            </button>
          ))}
          {(suggest.kind === '@' || items) && !options.length && <div className="knx-tc-suggest-empty">{suggest.kind === '@' ? 'Nadie de esta conversación coincide.' : 'Nada coincide.'}</div>}
        </div>
      )}
      <textarea
        ref={ref}
        rows={1}
        value={text}
        placeholder="Escribe un mensaje · @ para mencionar · # para un proyecto o tarea"
        onChange={(e) => { setText(e.target.value); detect(e.target.value, e.target.selectionStart); }}
        onKeyDown={onKeyDown}
        onClick={(e) => detect(e.target.value, e.target.selectionStart)}
        onBlur={() => setTimeout(() => setSuggest(null), 150)}
        aria-label="Mensaje"
        disabled={disabled}
      />
      <div className="knx-tc-emoji-wrap">
        <button type="button" className="knx-tc-emoji-btn" onClick={() => setEmojiOpen((v) => !v)} aria-label="Emoticones" aria-expanded={emojiOpen} title="Emoticones" disabled={disabled}>😊</button>
        {emojiOpen && (
          <>
            <div className="knx-tc-emoji-scrim" onClick={() => setEmojiOpen(false)} aria-hidden="true" />
            <div className="knx-tc-emoji-pop" role="dialog" aria-label="Elegir emoticón">
              {EMOJIS.map((e) => <button key={e} type="button" onClick={() => insertEmoji(e)} aria-label={`Insertar ${e}`}>{e}</button>)}
            </div>
          </>
        )}
      </div>
      <button type="button" className="knx-new-chat knx-tc-send" onClick={send} disabled={!text.trim() || sending || disabled}>{sending ? 'Enviando…' : 'Enviar'}</button>
    </div>
  );
}

export default function KaiNextMensajes({ tenant, tenantName, basePath, userName, userHandle, isTeamUser }) {
  const [loggingOut, setLoggingOut] = useState(false);
  const [aiChats, setAiChats] = useState([]);
  const [state, setState] = useState(null); // { me, roster, token }
  const [chats, setChats] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingChat, setLoadingChat] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [err, setErr] = useState(null);
  const [newOpen, setNewOpen] = useState(false);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [needItems, setNeedItems] = useState(false);
  const [seen, setSeen] = useState({}); // email → último mensaje que vio (el «visto»)
  const [reactions, setReactions] = useState({}); // n → { emoji: [emails] }
  const rvRef = useRef(0); // versión de reacciones que ya tenemos (ver teamChat.js)
  const [kaiThinking, setKaiThinking] = useState(null); // { chatId, after: n, at } mientras Kai arma su respuesta
  const seenRef = useRef({});
  const messagesRef = useRef([]);
  useEffect(() => { seenRef.current = seen; }, [seen]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  const items = usePriorityLinkItems(tenant, needItems);
  const tokenRef = useRef(null);
  const lastNRef = useRef(0);
  const listRef = useRef(null);
  const stickRef = useRef(true);

  const active = chats?.find((c) => c.id === activeId) ?? null;
  const chatsRef = useRef(null);
  useEffect(() => { chatsRef.current = chats; }, [chats]);

  // ── Carga inicial: sesión completa una vez → pase firmado ────────────────────────────────────
  const bootstrap = useCallback(async () => {
    const res = await fetch(`/api/kai-next/${tenant}/chats`);
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(d.error || 'No se pudo abrir Mensajes.'); return null; }
    tokenRef.current = d.token;
    try { localStorage.setItem(chatTokenStorageKey(tenant), d.token); } catch { /* nada */ }
    setState({ me: d.me, roster: d.roster });
    setChats(d.chats);
    return d;
  }, [tenant]);

  useEffect(() => {
    fetch(`/api/kai-next/${tenant}`).then((r) => r.json()).then((d) => setAiChats(d.conversations ?? [])).catch(() => null);
    bootstrap().then((d) => {
      if (!d) return;
      let c = null;
      try { c = new URLSearchParams(window.location.search).get('c'); } catch { /* nada */ }
      if (c && d.chats.some((x) => x.id === c)) setActiveId(c);
      else if (d.chats.length && window.matchMedia('(min-width: 900px)').matches) setActiveId(d.chats[0].id);
    });
  }, [tenant, bootstrap]);

  // Llamadas con el pase; si venció, se renueva una vez.
  const api = useCallback(async (path, opts = {}) => {
    const call = () => fetch(`/api/kai-next/${tenant}/chats${path}`, {
      ...opts,
      headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), 'x-chat-token': tokenRef.current || '' },
    });
    let res = await call();
    if (res.status === 401) { await bootstrap(); res = await call(); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo.');
    return data;
  }, [tenant, bootstrap]);

  const scrollToEnd = () => requestAnimationFrame(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; });
  const mergeSeen = (patch) => setSeen((prev) => {
    const next = { ...prev };
    for (const [e, n] of Object.entries(patch ?? {})) next[e] = Math.max(next[e] ?? 0, Number(n) || 0);
    return next;
  });
  const mergeMessages = (incoming) => {
    if (!incoming?.length) return;
    mergeSeen(Object.fromEntries(incoming.map((m) => [m.by.email, m.n])));
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.n));
      const next = [...prev, ...incoming.filter((m) => !seen.has(m.n))].sort((a, b) => a.n - b.n);
      lastNRef.current = next.length ? next[next.length - 1].n : 0;
      return next;
    });
    if (stickRef.current) scrollToEnd();
  };

  // ── Abrir una conversación ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!activeId || !state) return;
    let cancelled = false;
    setLoadingChat(true); setMessages([]); setSeen({}); setReactions({}); rvRef.current = 0; lastNRef.current = 0; stickRef.current = true;
    try { const u = new URL(window.location.href); u.searchParams.set('c', activeId); window.history.replaceState(null, '', u); } catch { /* nada */ }
    api(`/${activeId}`).then((d) => {
      if (cancelled) return;
      setMessages(d.messages);
      // Quien escribió después de un mensaje, lo vio: completa el «visto» guardado.
      const implied = {};
      for (const m of d.messages) implied[m.by.email] = Math.max(implied[m.by.email] ?? 0, m.n);
      const base = d.seen ?? {};
      setSeen(Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(implied)])].map((e) => [e, Math.max(base[e] ?? 0, implied[e] ?? 0)])));
      setReactions(d.reactions ?? {});
      rvRef.current = d.rv ?? 0;
      lastNRef.current = d.messages.length ? d.messages[d.messages.length - 1].n : 0;
      setHasOlder((d.messages[0]?.n ?? 1) > 1);
      setChats((prev) => prev?.map((c) => (c.id === activeId ? { ...d.chat, unread: 0 } : c)));
      if (d.messages.some((m) => m.refs?.length)) setNeedItems(true);
      scrollToEnd();
    }).catch((e) => { if (!cancelled) setErr(e.message); }).finally(() => { if (!cancelled) setLoadingChat(false); });
    return () => { cancelled = true; };
  }, [activeId, state, api]);

  // ── Refresco: mensajes nuevos de la abierta (3 s) y lista (30 s) ─────────────────────────────
  useEffect(() => {
    if (!activeId || !state) return undefined;
    const id = setInterval(async () => {
      if (document.hidden || !lastNRef.current && loadingChat) return;
      try {
        // El «visto» se pregunta solo mientras haya un mensaje mío que alguien todavía no vio.
        const me = state.me.email;
        const myLast = [...messagesRef.current].reverse().find((m) => m.by.email === me)?.n ?? 0;
        const chat = chatsRef.current?.find((c) => c.id === activeId);
        const pending = myLast > 0 && (chat?.members ?? []).some((m) => m.email !== me && (seenRef.current[m.email] ?? 0) < myLast);
        const d = await api(`/${activeId}?after=${lastNRef.current || 0}&rv=${rvRef.current}${pending ? '&seen=1' : ''}`);
        if (d.seen) mergeSeen(d.seen);
        if (d.reactions) { setReactions(d.reactions); rvRef.current = d.rv ?? rvRef.current; }
        if (d.messages?.length) {
          mergeMessages(d.messages);
          if (d.messages.some((m) => m.refs?.length)) setNeedItems(true);
          if (d.chat) setChats((prev) => prev?.map((c) => (c.id === activeId ? { ...d.chat, unread: 0 } : c)));
        }
      } catch { /* se reintenta */ }
    }, POLL_MS);
    return () => clearInterval(id);
  }, [activeId, state, api, loadingChat]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!state) return undefined;
    const id = setInterval(async () => {
      if (document.hidden) return;
      try {
        const d = await api('');
        setChats(d.chats.map((c) => (c.id === activeId ? { ...c, unread: 0 } : c)));
      } catch { /* se reintenta */ }
    }, LIST_MS);
    return () => clearInterval(id);
  }, [state, api, activeId]);

  useEffect(() => {
    if (!kaiThinking) return undefined;
    if (messages.some((m) => m.by.email === KAI_EMAIL && m.n > kaiThinking.after)) { setKaiThinking(null); return undefined; }
    const t = setTimeout(() => setKaiThinking(null), Math.max(0, KAI_THINK_MS - (Date.now() - kaiThinking.at)));
    return () => clearTimeout(t);
  }, [kaiThinking, messages]);

  const loadOlder = async () => {
    const first = messages[0]?.n;
    if (!first || first <= 1) return;
    const el = listRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    const d = await api(`/${activeId}?before=${first}`).catch(() => null);
    if (!d) return;
    setMessages((prev) => [...d.messages, ...prev]);
    setHasOlder((d.messages[0]?.n ?? 1) > 1);
    requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - prevHeight; });
  };

  // Reaccionar: se ve al instante y se confirma con lo que devuelve el servidor.
  const react = async (n, emoji) => {
    const me = state.me.email;
    setReactions((prev) => {
      const cur = { ...(prev[n] ?? {}) };
      const who = new Set(cur[emoji] ?? []);
      if (who.has(me)) who.delete(me); else who.add(me);
      if (who.size) cur[emoji] = [...who]; else delete cur[emoji];
      return { ...prev, [n]: cur };
    });
    try {
      const d = await api(`/${activeId}`, { method: 'POST', body: JSON.stringify({ react: { n, emoji } }) });
      setReactions((prev) => ({ ...prev, [n]: d.reactions }));
      rvRef.current = d.rv ?? rvRef.current;
    } catch (e) { setErr(e.message); }
  };

  const send = async ({ text, refs }) => {
    try {
      const d = await api(`/${activeId}`, { method: 'POST', body: JSON.stringify({ text, refs }) });
      stickRef.current = true;
      mergeMessages([d.message]);
      if (d.kaiReplies) setKaiThinking({ chatId: activeId, after: d.message.n, at: Date.now() });
      if (refs.length) setNeedItems(true);
      setChats((prev) => prev?.map((c) => (c.id === activeId ? { ...c, lastAt: d.message.at, lastBy: state.me.name, lastPreview: text.replace(/@\{([^}]+)\}/g, '@').replace(/#\{\d+\}/g, '#').slice(0, 140) } : c))
        .sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt))));
      return true;
    } catch (e) {
      setErr(e.message);
      return false;
    }
  };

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
    setAiChats((prev) => prev.filter((c) => c.id !== id));
  };

  return (
    <div className="knx-shell">
      <KaiNextSidebar
        tenant={tenant} tenantName={tenantName} userName={userName} userHandle={userHandle}
        isTeamUser={isTeamUser} basePath={basePath} chats={aiChats}
        onDeleteChat={handleDeleteChat} onLogout={handleLogout} loggingOut={loggingOut} active="mensajes"
      />
      <main className="knx-main">
        <div className={`knx-tc${activeId ? ' knx-tc--open' : ''}`}>
          <aside className="knx-tc-list" aria-label="Conversaciones">
            <div className="knx-tc-list-h">
              <h1>Mensajes</h1>
              <button type="button" className="knx-new-chat" onClick={() => setNewOpen(true)} disabled={!state}>+ Nueva</button>
            </div>
            {chats === null && !err && <p className="knx-tc-empty">Cargando…</p>}
            {chats?.length === 0 && <p className="knx-tc-empty">Todavía no tienes conversaciones. Crea una con una o más personas del equipo.</p>}
            <ul>
              {chats?.map((c) => (
                <li key={c.id}>
                  <button type="button" className={`knx-tc-item${c.id === activeId ? ' knx-tc-item--on' : ''}${c.unread ? ' knx-tc-item--unread' : ''}`} onClick={() => setActiveId(c.id)}>
                    <Avatar name={chatName(c, state?.me)} size={32} />
                    <span className="knx-tc-item-main">
                      <span className="knx-tc-item-top"><b>{chatName(c, state?.me)}</b><small>{fmtListTime(c.lastAt)}</small></span>
                      <span className="knx-tc-item-prev">{c.lastPreview ? `${c.lastBy ? `${c.lastBy.split(' ')[0]}: ` : ''}${c.lastPreview}` : 'Sin mensajes todavía'}</span>
                    </span>
                    {c.unread > 0 && <span className="knx-nav-count">{c.unread}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          <section className="knx-tc-pane" aria-label="Conversación">
            {!active && <div className="knx-tc-placeholder"><p>{chats?.length ? 'Elige una conversación.' : 'Las conversaciones con tu equipo aparecen aquí.'}</p></div>}
            {active && state && (
              <>
                <header className="knx-tc-pane-h">
                  <button type="button" className="knx-tc-back" onClick={() => setActiveId(null)} aria-label="Volver a la lista">←</button>
                  <div className="knx-tc-pane-title">
                    <b>{chatName(active, state.me)}</b>
                    <small>{active.members.map((m) => (m.email === state.me.email ? 'Tú' : m.name.split(' ')[0])).join(', ')}</small>
                  </div>
                  <button type="button" className="knx-canvas-mini" onClick={() => setPeopleOpen(true)}>Personas ({active.members.length})</button>
                </header>
                <div className="knx-tc-messages" ref={listRef} onScroll={(e) => { const el = e.currentTarget; stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
                  {hasOlder && <button type="button" className="knx-canvas-mini knx-tc-older" onClick={loadOlder}>Ver mensajes anteriores</button>}
                  {loadingChat && <p className="knx-tc-empty">Cargando…</p>}
                  {!loadingChat && !messages.length && <p className="knx-tc-empty">Escribe el primer mensaje. Usa @ para mencionar a alguien y # para referenciar un proyecto o una tarea.</p>}
                  {messages.map((m, i) => {
                    const prev = messages[i - 1];
                    const newDay = !prev || new Date(prev.at).toDateString() !== new Date(m.at).toDateString();
                    const grouped = !newDay && prev && prev.by.email === m.by.email && new Date(m.at) - new Date(prev.at) < 5 * 60000;
                    const mine = m.by.email === state.me.email;
                    const others = active.members.filter((x) => x.email !== state.me.email);
                    const seenBy = mine ? others.filter((x) => (seen[x.email] ?? 0) >= m.n) : [];
                    const allSeen = mine && others.length > 0 && seenBy.length === others.length;
                    const isMyLast = mine && !messages.slice(i + 1).some((x) => x.by.email === state.me.email);
                    return (
                      <div key={m.n}>
                        {newDay && <div className="knx-tc-day"><span>{fmtDay(m.at)}</span></div>}
                        <div className={`knx-tc-row${mine ? ' knx-tc-row--mine' : ''}${grouped ? ' knx-tc-row--grouped' : ''}${m.mentions?.includes(state.me.email) ? ' knx-tc-row--mentioned' : ''}`}>
                          {!mine && <span className="knx-tc-av">{!grouped && <PersonAvatar email={m.by.email} name={m.by.name} size={28} />}</span>}
                          <div className="knx-tc-bubble" tabIndex={0}>
                            {!grouped && <div className="knx-tc-meta">{!mine && <b>{m.by.name}</b>}<small>{fmtTime(m.at)}</small></div>}
                            <MessageText msg={m} members={active.members} me={state.me} items={items} basePath={basePath} tenant={tenant} />
                            {mine && <span className={`knx-tc-check${allSeen ? ' knx-tc-check--seen' : ''}`} title={allSeen ? 'Visto' : 'Enviado'} aria-label={allSeen ? 'Visto' : 'Enviado'}>{allSeen ? '✓✓' : '✓'}</span>}
                            <ReactBar mine={mine} onReact={(e) => react(m.n, e)} />
                          </div>
                        </div>
                        <Reactions list={reactions[m.n]} me={state.me} members={active.members} mine={mine} onReact={(e) => react(m.n, e)} />
                        {isMyLast && (
                          <div className="knx-tc-seen">
                            {allSeen && others.length > 1 ? 'Visto por todos' : seenBy.length ? `Visto por ${seenBy.map((x) => x.name.split(' ')[0]).join(', ')}` : 'Enviado'}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {kaiThinking?.chatId === activeId && <div className="knx-tc-thinking" role="status"><PersonAvatar email={KAI_EMAIL} name="Kai" size={22} /> Kai está pensando<span className="knx-tc-dots" aria-hidden="true"><i /><i /><i /></span></div>}
                <Composer chat={active} me={state.me} items={items} loadItems={() => setNeedItems(true)} onSend={send} />
              </>
            )}
            {err && <p className="knx-canvas-error knx-tc-err" role="alert">{err} <button type="button" className="knx-canvas-mini" onClick={() => setErr(null)}>Cerrar</button></p>}
          </section>
        </div>
      </main>

      {newOpen && state && (
        <NewChatModal
          roster={state.roster} me={state.me}
          onClose={() => setNewOpen(false)}
          onCreate={async ({ memberEmails, title }) => {
            const res = await fetch(`/api/kai-next/${tenant}/chats`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ memberEmails, title }) });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d.error || 'No se pudo crear.');
            setChats((prev) => [d.chat, ...(prev ?? [])]);
            setActiveId(d.chat.id);
            setNewOpen(false);
          }}
        />
      )}
      {peopleOpen && active && state && (
        <PeopleModal
          chat={active} roster={state.roster} me={state.me}
          onClose={() => setPeopleOpen(false)}
          onSave={async (body) => {
            const d = await api(`/${active.id}`, { method: 'PATCH', body: JSON.stringify(body) });
            if (body.removeEmails?.includes(state.me.email)) {
              setChats((prev) => prev.filter((c) => c.id !== active.id));
              setActiveId(null);
            } else {
              setChats((prev) => prev.map((c) => (c.id === active.id ? { ...d.chat, unread: 0 } : c)));
            }
            setPeopleOpen(false);
          }}
        />
      )}
    </div>
  );
}

function NewChatModal({ roster, me, onClose, onCreate }) {
  const [selected, setSelected] = useState([]);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const toggle = (email) => setSelected((prev) => (prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email]));
  return (
    <Modal title="Nueva conversación" onClose={onClose}>
      <PeoplePicker roster={[KAI_OPTION, ...roster]} exclude={[me.email]} selected={selected} onToggle={toggle} />
      {selected.length > 1 && (
        <input className="knx-tc-title-input" type="text" placeholder="Nombre de la conversación (opcional)" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} aria-label="Nombre de la conversación" />
      )}
      {err && <p className="knx-canvas-error">{err}</p>}
      <div className="knx-tc-modal-actions">
        <button type="button" className="knx-canvas-mini" onClick={onClose}>Cancelar</button>
        <button type="button" className="knx-new-chat" disabled={!selected.length || busy} onClick={async () => {
          setBusy(true); setErr(null);
          try { await onCreate({ memberEmails: selected, title }); } catch (e) { setErr(e.message); setBusy(false); }
        }}>{busy ? 'Creando…' : selected.length ? `Crear con ${selected.length} persona${selected.length === 1 ? '' : 's'}` : 'Elige personas'}</button>
      </div>
    </Modal>
  );
}

function PeopleModal({ chat, roster, me, onClose, onSave }) {
  const [adding, setAdding] = useState([]);
  const [title, setTitle] = useState(chat.title || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const run = async (body) => {
    setBusy(true); setErr(null);
    try { await onSave(body); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title="Personas de la conversación" onClose={onClose}>
      <input className="knx-tc-title-input" type="text" placeholder="Nombre de la conversación (opcional)" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} aria-label="Nombre de la conversación" />
      <ul className="knx-tc-members">
        {chat.members.map((m) => (
          <li key={m.email}><PersonAvatar email={m.email} name={m.name} size={24} /><span>{m.name}{m.email === me.email ? ' (tú)' : ''}{m.email === KAI_EMAIL ? ' · responde cuando lo mencionas con @Kai' : ''}</span></li>
        ))}
      </ul>
      <p className="knx-tc-sub">Sumar personas del equipo</p>
      <PeoplePicker roster={[KAI_OPTION, ...roster]} exclude={chat.members.map((m) => m.email)} selected={adding} onToggle={(email) => setAdding((prev) => (prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email]))} />
      {err && <p className="knx-canvas-error">{err}</p>}
      <div className="knx-tc-modal-actions">
        <button type="button" className="knx-canvas-mini knx-tc-leave" disabled={busy} onClick={() => run({ removeEmails: [me.email] })}>Salir de la conversación</button>
        <button type="button" className="knx-new-chat" disabled={busy || (!adding.length && title === (chat.title || ''))} onClick={() => run({ addEmails: adding, title })}>{busy ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </Modal>
  );
}
