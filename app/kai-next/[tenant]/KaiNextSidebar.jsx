'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useEmpresaScope } from '@/lib/kaiNext/useEmpresaScope';
import KaiNextUserMenu from './KaiNextUserMenu';

// Sidebar de Kai Next en tres zonas (pedido de Rafa, 2026-12-16):
//   1. Arriba, fija: marca, tenant/empresa y la navegación principal. Nunca hace scroll.
//   2. Al medio, la ÚNICA con scroll: grupos por tipo (Proyectos, Chats con Kai, Mensajes), cada uno
//      plegable desde su título, con fijados primero y luego lo más reciente, máximo 5 y «Ver todos».
//      Los grupos sin uso reciente arrancan plegados. Fijados y plegados se guardan en la cuenta de la
//      persona (lib/kaiNext/sidebarPrefs.js), y llegan junto con /capabilities.
//   3. Abajo, fija: Admin y la persona (avisos).
// Nunca un scroll dentro de otro: las listas no tienen alto propio, cede la zona del medio entera.

const MAX_PER_GROUP = 5;
const RECENT_DAYS = 14;

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '·';
}
const ts = (x) => new Date(x || 0).getTime() || 0;

// Mensajes entre personas del equipo (lib/kaiNext/teamChat.js). Usa el pase firmado guardado en el
// navegador: la lista se refresca cada minuto sin leer la sesión (ver chats/route.js).
export function chatTokenStorageKey(tenant) { return `kaiChatToken:${tenant}`; }
function useTeamChats(tenant, onMessagesPage) {
  const [chats, setChats] = useState(null);
  useEffect(() => {
    let stop = false;
    const getToken = () => { try { return localStorage.getItem(chatTokenStorageKey(tenant)); } catch { return null; } };
    const setToken = (t) => { try { localStorage.setItem(chatTokenStorageKey(tenant), t); } catch { /* nada */ } };
    const tick = async () => {
      if (document.hidden) return;
      try {
        let token = getToken();
        if (!token) {
          // Primera vez en este navegador: valida la sesión una vez y entrega el pase.
          const d = await (await fetch(`/api/kai-next/${tenant}/chats/unread`)).json();
          if (!d.token) return;
          token = d.token; setToken(token);
        }
        let res = await fetch(`/api/kai-next/${tenant}/chats`, { headers: { 'x-chat-token': token } });
        if (res.status === 401) {
          const d = await (await fetch(`/api/kai-next/${tenant}/chats/unread`)).json();
          if (!d.token) return;
          setToken(d.token);
          res = await fetch(`/api/kai-next/${tenant}/chats`, { headers: { 'x-chat-token': d.token } });
        }
        const d = await res.json();
        if (!stop && Array.isArray(d.chats)) setChats(d.chats);
      } catch { /* sin red: se reintenta */ }
    };
    tick();
    if (onMessagesPage) return () => { stop = true; }; // ahí la pantalla lleva su propio refresco
    const id = setInterval(tick, 60000);
    return () => { stop = true; clearInterval(id); };
  }, [tenant, onMessagesPage]);
  return chats;
}

// Un grupo de la zona del medio.
function SidebarGroup({ id, title, collapsed, onToggle, action, children, footer }) {
  return (
    <section className={`knx-sb-group${collapsed ? ' knx-sb-group--closed' : ''}`} aria-labelledby={`knx-sb-${id}`}>
      <div className="knx-sb-group-h">
        <button type="button" id={`knx-sb-${id}`} className="knx-sb-group-title" aria-expanded={!collapsed} onClick={onToggle}>
          <span>{title}</span>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d={collapsed ? 'M9 6l6 6-6 6' : 'M6 9l6 6 6-6'} /></svg>
        </button>
        {action}
      </div>
      {!collapsed && <div className="knx-sb-group-body">{children}{footer}</div>}
    </section>
  );
}

const PinIcon = ({ filled }) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 17v5M9 10.8V5h6v5.8l2.5 3.2H6.5z" />
  </svg>
);

// Fila de 32 px, una línea; el nombre completo en el tooltip.
function SidebarRow({ href, onClick, label, active, pinned, onPin, badge, extra }) {
  const Main = href ? 'a' : 'button';
  return (
    <div className={`knx-sb-row${active ? ' knx-sb-row--active' : ''}${pinned ? ' knx-sb-row--pinned' : ''}`}>
      <Main className="knx-sb-row-main" {...(href ? { href } : { type: 'button', onClick })} title={label} aria-current={active ? 'page' : undefined}>
        {pinned && <span className="knx-sb-row-pin-mark"><PinIcon filled /></span>}
        <span className="knx-sb-row-label">{label}</span>
        {badge > 0 && <span className="knx-nav-count knx-nav-count--alert">{badge > 99 ? '99+' : badge}</span>}
      </Main>
      {onPin && (
        <button type="button" className="knx-sb-row-btn" onClick={onPin} aria-label={pinned ? `Desfijar «${label}»` : `Fijar «${label}»`} title={pinned ? 'Desfijar' : 'Fijar arriba'}>
          <PinIcon filled={pinned} />
        </button>
      )}
      {extra}
    </div>
  );
}

// Fijados primero (en el orden en que se fijaron), luego lo más reciente; máximo 5. El activo siempre
// se muestra aunque no entre en los 5.
function pickItems(items, pins, activeId, recentOf) {
  const pinSet = new Set(pins ?? []);
  const pinned = (pins ?? []).map((id) => items.find((x) => x.id === id)).filter(Boolean);
  const rest = items.filter((x) => !pinSet.has(x.id)).sort((a, b) => recentOf(b) - recentOf(a));
  const shown = [...pinned, ...rest].slice(0, Math.max(MAX_PER_GROUP, pinned.length));
  if (activeId && !shown.some((x) => x.id === activeId)) {
    const act = items.find((x) => x.id === activeId);
    if (act) shown.push(act);
  }
  return { shown, total: items.length, pinSet };
}

export default function KaiNextSidebar({
  tenant, tenantName, userName, userHandle, isTeamUser, isAdmin, basePath,
  chats = [], activeChatId = null, onNewChat, onOpenChat, onDeleteChat, onLogout, loggingOut,
  active = 'chat',
}) {
  const navLinkClass = (id) => `knx-nav-link${active === id ? ' knx-nav-link--active' : ''}`;
  const searchParams = useSearchParams();
  const activeProjectId = searchParams.get('p');
  const activeTeamChatId = active === 'mensajes' ? searchParams.get('c') : null;

  // Rollout por tiers (ver lib/kaiNext/capabilities.js) + preferencias del sidebar, en una consulta.
  const [sections, setSections] = useState(null); // null = todavía sin cargar, se asume todo visible
  const [adminFromAccess, setAdminFromAccess] = useState(false);
  const [prefs, setPrefs] = useState(null); // { pins: { grupo: [ids] }, collapsed: { grupo: bool } }
  useEffect(() => {
    fetch(`/api/kai-next/${tenant}/capabilities`)
      .then((r) => r.json())
      .then((d) => { setSections(d.access?.sections ?? []); setAdminFromAccess(!!d.isAdmin); setPrefs(d.sidebar ?? { pins: {}, collapsed: {} }); })
      .catch(() => setPrefs({ pins: {}, collapsed: {} }));
  }, [tenant]);
  const showSection = (id) => !sections?.length || sections.includes(id);

  const savePrefs = useCallback((group, patch) => {
    setPrefs((prev) => {
      const next = { pins: { ...(prev?.pins ?? {}) }, collapsed: { ...(prev?.collapsed ?? {}) } };
      if (patch.pins) next.pins[group] = patch.pins;
      if (typeof patch.collapsed === 'boolean') next.collapsed[group] = patch.collapsed;
      return next;
    });
    fetch(`/api/kai-next/${tenant}/sidebar-prefs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ group, ...patch }) }).catch(() => null);
  }, [tenant]);
  const togglePin = (group, id) => {
    const cur = prefs?.pins?.[group] ?? [];
    savePrefs(group, { pins: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] });
  };

  // Mensajes del equipo: lista y no leídos.
  const teamChats = useTeamChats(tenant, active === 'mensajes');
  const chatUnread = (teamChats ?? []).reduce((n, c) => n + (c.id === activeTeamChatId ? 0 : (c.unread || 0)), 0);

  // Título de la pestaña con lo pendiente (mensajes + avisos de Kai): «(4) Reuniones · Bonsight».
  const [avisos, setAvisos] = useState(0);
  useEffect(() => {
    const on = (e) => setAvisos(Number(e.detail) || 0);
    window.addEventListener('kai-avisos', on);
    return () => window.removeEventListener('kai-avisos', on);
  }, []);
  useEffect(() => {
    const total = chatUnread + avisos;
    const base = document.title.replace(/^\(\d+\+?\)\s*/, '');
    document.title = total > 0 ? `(${total > 99 ? '99+' : total}) ${base}` : base;
  }, [chatUnread, avisos]);

  // Empresas (lib/kaiNext/empresas.js): con empresas, el nav muestra "Empresas" en vez de "Proyectos"
  // y la sección del perfil de negocio pasa a llamarse "Perfil".
  const emp = useEmpresaScope(tenant);
  const [scopeOpen, setScopeOpen] = useState(false);
  const scopeName = emp.scope === 'all' ? 'Todas mis empresas' : (emp.empresas.find((e) => e.id === emp.scope)?.name ?? 'Todas mis empresas');
  const activeEmpresaId = active.startsWith('empresa:') ? active.slice(8) : null;

  // Celular: la barra lateral es un menú que se abre desde la barra superior.
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  // Proyectos: versión liviana (sin el resumen de cada uno, ver projects/route.js ?light=1).
  const [projects, setProjects] = useState(null);
  const [canCreateProject, setCanCreateProject] = useState(false);
  useEffect(() => {
    if (!showSection('proyectos')) return;
    fetch(`/api/kai-next/${tenant}/projects?light=1`)
      .then((r) => r.json())
      .then((d) => { setProjects(d.projects ?? []); setCanCreateProject(!!d.level?.isSupervisorLevel); })
      .catch(() => null);
  }, [tenant, sections]); // eslint-disable-line react-hooks/exhaustive-deps
  const projectsInScope = (projects ?? []).filter((p) => !emp.hasEmpresas || emp.scope === 'all' || p.empresaId === emp.scope);

  // ── Grupos del medio ──────────────────────────────────────────────────────────────────────────
  const proj = useMemo(() => pickItems(projectsInScope, prefs?.pins?.proyectos, activeProjectId, (p) => ts(p.updatedAt || p.createdAt)),
    [projectsInScope, prefs, activeProjectId]);
  const kaiChats = useMemo(() => pickItems(chats, prefs?.pins?.chats, activeChatId, (c) => ts(c.updatedAt || c.createdAt)),
    [chats, prefs, activeChatId]);
  const [allKaiChats, setAllKaiChats] = useState(false);
  const shownKaiChats = allKaiChats
    ? [...kaiChats.shown, ...chats.filter((c) => !kaiChats.shown.some((x) => x.id === c.id)).sort((a, b) => ts(b.updatedAt || b.createdAt) - ts(a.updatedAt || a.createdAt))]
    : kaiChats.shown;
  const team = useMemo(() => pickItems(teamChats ?? [], prefs?.pins?.mensajes, activeTeamChatId, (c) => ts(c.lastAt || c.createdAt)),
    [teamChats, prefs, activeTeamChatId]);
  const isMe = (m) => m.email === String(userHandle || '').toLowerCase() || m.name === userName;
  const teamName = (c) => c.title || c.members.filter((m) => !isMe(m)).map((m) => m.name.split(' ')[0]).join(', ') || 'Conversación';

  // Plegado: lo que eligió la persona; si nunca eligió, plegado cuando el grupo no tiene uso reciente.
  const recentCut = Date.now() - RECENT_DAYS * 86400000;
  const usedRecently = {
    // Proyectos es el acceso principal al trabajo: abierto si hay alguno, aunque no se haya movido.
    proyectos: projectsInScope.length > 0,
    chats: chats.some((c) => ts(c.updatedAt || c.createdAt) > recentCut) || !!activeChatId,
    mensajes: (teamChats ?? []).some((c) => ts(c.lastAt) > recentCut || c.unread > 0),
  };
  const isCollapsed = (g) => (typeof prefs?.collapsed?.[g] === 'boolean' ? prefs.collapsed[g] : !usedRecently[g]);
  const toggleGroup = (g) => savePrefs(g, { collapsed: !isCollapsed(g) });

  // Si el elemento activo queda fuera de vista al cargar, la zona del medio se desplaza hasta él.
  const midRef = useRef(null);
  const scrolledRef = useRef(false);
  useEffect(() => {
    if (scrolledRef.current || !prefs) return;
    const el = midRef.current?.querySelector('[aria-current="page"]');
    if (!el) return;
    scrolledRef.current = true;
    el.scrollIntoView({ block: 'nearest' });
  }, [prefs, projects, chats, teamChats]);

  const plus = (label, props) => (
    <a className="knx-sb-group-add" aria-label={label} title={label} {...props}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
    </a>
  );
  const seeAll = (href, total, onClick) => (
    <a className="knx-sb-see-all" href={href} onClick={onClick}>Ver todos{total ? ` (${total})` : ''} →</a>
  );

  return (
    <>
    <div className="knx-mobile-bar">
      <button type="button" className="knx-mobile-menu-btn" aria-label="Abrir menú" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        {chatUnread + avisos > 0 && <span className="knx-mobile-menu-dot" aria-hidden="true" />}
      </button>
      <span className="knx-mobile-title">
        <img src="/assets/bonsight-isotipo.svg" alt="" width="20" height="11" />
        Kai · {tenantName}
      </span>
      {emp.hasEmpresas && <span className="knx-mobile-scope">{scopeName}</span>}
    </div>
    {menuOpen && <div className="knx-sidebar-scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />}
    <aside className={`knx-sidebar knx-sb${menuOpen ? ' knx-sidebar--open' : ''}`}>
      <button type="button" className="knx-sidebar-close" aria-label="Cerrar menú" onClick={() => setMenuOpen(false)}>×</button>

      {/* ── 1. Arriba, fija ─────────────────────────────────────────────────────────────── */}
      <div className="knx-sb-top">
        <div className="knx-brand">
          <img src="/assets/bonsight-isotipo.svg" alt="" width="22" height="12" />
          Kai
        </div>
        <div className="knx-sb-tenant">
          <span className="knx-tenant-avatar">{initials(tenantName)[0]}</span>
          <span className="knx-sb-tenant-text">
            <span className="knx-sb-tenant-name" title={tenantName}>{tenantName}</span>
            {emp.hasEmpresas && emp.selectable.length > 0 && (
              <button type="button" className="knx-sb-scope" aria-haspopup="menu" aria-expanded={scopeOpen} disabled={emp.fixed} onClick={() => setScopeOpen((v) => !v)}>
                <span>{scopeName}</span>
                {!emp.fixed && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>}
              </button>
            )}
          </span>
          {scopeOpen && !emp.fixed && (
            <>
              <div className="knx-scope-scrim" onClick={() => setScopeOpen(false)} aria-hidden="true" />
              <div className="knx-scope-pop knx-sb-scope-pop" role="menu">
                <button type="button" role="menuitemradio" aria-checked={emp.scope === 'all'} onClick={() => { emp.setScope('all'); setScopeOpen(false); }}>
                  <span className="knx-scope-sw knx-scope-sw--all" />Todas mis empresas
                  <em>{emp.selectable.reduce((n, e) => n + e.projectCount, 0)}</em>
                </button>
                <hr />
                {emp.selectable.map((e) => (
                  <button key={e.id} type="button" role="menuitemradio" aria-checked={emp.scope === e.id} onClick={() => { emp.setScope(e.id); setScopeOpen(false); }}>
                    <span className="knx-scope-sw" style={{ background: e.color }} />{e.name}<em>{e.projectCount}</em>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <nav className="knx-sidebar-nav knx-sb-nav" aria-label="Navegación principal">
          {showSection('chat') && (
            <a className={navLinkClass('chat')} href={`${basePath}/${tenant}`} onClick={onNewChat ? (e) => { e.preventDefault(); onNewChat(); } : undefined}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8z" /><path d="M19 15l.8 1.9 1.9.8-1.9.8L19 20.4l-.8-1.9-1.9-.8 1.9-.8z" /></svg>
              Kai
            </a>
          )}
          {showSection('empresa') && (
            <a className={navLinkClass('empresa')} href={`${basePath}/${tenant}/empresa`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16" /><path d="M15 9h4a1 1 0 0 1 1 1v11M3 21h18M8 8h3M8 12h3M8 16h3" /></svg>
              {emp.hasEmpresas ? 'Perfil' : 'Empresa'}
            </a>
          )}
          {showSection('fuentes') && (
            <a className={navLinkClass('fuentes')} href={`${basePath}/${tenant}/fuentes`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z" /><path d="M4 19V5" /></svg>
              Fuentes
            </a>
          )}
          {showSection('analisis') && (
            <a className={navLinkClass('analisis')} href={`${basePath}/${tenant}/analisis`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18" /><path d="M7 15l4-5 3 3 5-7" /></svg>
              Análisis
            </a>
          )}
          {showSection('activities') && (
            <a className={navLinkClass('activities')} href={`${basePath}/${tenant}/activities`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>
              Activities
            </a>
          )}
          <a className={`${navLinkClass('mensajes')}${chatUnread > 0 ? ' knx-nav-link--alert' : ''}`} href={`${basePath}/${tenant}/mensajes`}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></svg>
            Mensajes
            {chatUnread > 0 && <span className="knx-nav-count knx-nav-count--alert" aria-label={`${chatUnread} sin leer`}>{chatUnread > 99 ? '99+' : chatUnread}</span>}
          </a>
          {showSection('reuniones') && (
            <a className={navLinkClass('meetings')} href={`${basePath}/${tenant}/meetings`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>
              Reuniones
            </a>
          )}
          {showSection('reuniones') && (
            <a className={navLinkClass('grabaciones')} href={`${basePath}/${tenant}/grabaciones`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="6" width="14" height="12" rx="2" /><path d="M16 10l6-3v10l-6-3z" /></svg>
              Grabaciones
            </a>
          )}
          {showSection('proyectos') && (
            <a
              className={emp.hasEmpresas ? `knx-nav-link${active === 'empresas' || activeEmpresaId ? ' knx-nav-link--active' : ''}` : navLinkClass('proyectos')}
              href={`${basePath}/${tenant}/${emp.hasEmpresas ? 'empresas' : 'proyectos'}`}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>
              {emp.hasEmpresas ? 'Empresas' : 'Proyectos'}
            </a>
          )}
        </nav>
      </div>

      {/* ── 2. Al medio: única zona con scroll ──────────────────────────────────────────────── */}
      <div className="knx-sb-mid" ref={midRef}>
        {showSection('proyectos') && projects !== null && (projectsInScope.length > 0 || canCreateProject) && (
          <SidebarGroup
            id="proyectos" title="Proyectos" collapsed={isCollapsed('proyectos')} onToggle={() => toggleGroup('proyectos')}
            action={canCreateProject && plus('Nuevo proyecto', { href: `${basePath}/${tenant}/proyectos?new=1` })}
            footer={proj.total > proj.shown.length && seeAll(`${basePath}/${tenant}/${emp.hasEmpresas ? 'empresas' : 'proyectos'}`, proj.total)}
          >
            {!projectsInScope.length && <p className="knx-sb-empty">Sin proyectos todavía.</p>}
            {proj.shown.map((p) => (
              <SidebarRow
                key={p.id} href={`${basePath}/${tenant}/proyectos?p=${p.id}`} label={p.name}
                active={p.id === activeProjectId} pinned={proj.pinSet.has(p.id)} onPin={() => togglePin('proyectos', p.id)}
              />
            ))}
          </SidebarGroup>
        )}

        {showSection('chat') && (
          <SidebarGroup
            id="chats" title="Chats con Kai" collapsed={isCollapsed('chats')} onToggle={() => toggleGroup('chats')}
            action={plus('Nuevo chat con Kai', onNewChat ? { href: `${basePath}/${tenant}`, onClick: (e) => { e.preventDefault(); onNewChat(); } } : { href: `${basePath}/${tenant}` })}
            footer={chats.length > kaiChats.shown.length && !allKaiChats
              ? seeAll('#', chats.length, (e) => { e.preventDefault(); setAllKaiChats(true); })
              : allKaiChats && chats.length > MAX_PER_GROUP && <a className="knx-sb-see-all" href="#" onClick={(e) => { e.preventDefault(); setAllKaiChats(false); }}>Ver menos</a>}
          >
            {!chats.length && <p className="knx-sb-empty">Todavía no conversas con Kai.</p>}
            {shownKaiChats.map((c) => (
              <SidebarRow
                key={c.id} label={c.title || 'Nuevo chat'}
                {...(onOpenChat ? { onClick: () => onOpenChat(c.id) } : { href: `${basePath}/${tenant}?c=${c.id}` })}
                active={c.id === activeChatId} pinned={kaiChats.pinSet.has(c.id)} onPin={() => togglePin('chats', c.id)}
                extra={onDeleteChat && (
                  <button type="button" className="knx-sb-row-btn" onClick={(e) => { e.stopPropagation(); onDeleteChat(c.id); }} aria-label={`Eliminar «${c.title || 'Nuevo chat'}»`} title="Eliminar conversación">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>
                  </button>
                )}
              />
            ))}
          </SidebarGroup>
        )}

        {teamChats !== null && (
          <SidebarGroup
            id="mensajes" title="Mensajes" collapsed={isCollapsed('mensajes')} onToggle={() => toggleGroup('mensajes')}
            action={plus('Nueva conversación', { href: `${basePath}/${tenant}/mensajes` })}
            footer={team.total > team.shown.length && seeAll(`${basePath}/${tenant}/mensajes`, team.total)}
          >
            {!teamChats.length && <p className="knx-sb-empty">Sin conversaciones con el equipo.</p>}
            {team.shown.map((c) => (
              <SidebarRow
                key={c.id} href={`${basePath}/${tenant}/mensajes?c=${c.id}`} label={teamName(c)}
                active={c.id === activeTeamChatId} badge={c.id === activeTeamChatId ? 0 : c.unread}
                pinned={team.pinSet.has(c.id)} onPin={() => togglePin('mensajes', c.id)}
              />
            ))}
          </SidebarGroup>
        )}
      </div>

      {/* ── 3. Abajo, fija ─────────────────────────────────────────────────────────────────── */}
      <div className="knx-sidebar-footer knx-sb-bottom">
        {(isTeamUser || isAdmin || adminFromAccess) && (
          <a className={`knx-admin-link${active === 'admin' ? ' knx-admin-link--active' : ''}`} href={`${basePath}/${tenant}/admin`}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" /></svg>
            Admin
          </a>
        )}
        <KaiNextUserMenu tenant={tenant} basePath={basePath} userName={userName} userHandle={userHandle} isTeamUser={isTeamUser} onLogout={onLogout} loggingOut={loggingOut} />
      </div>
    </aside>
    </>
  );
}
