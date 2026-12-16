import { Redis } from '@upstash/redis';

// Preferencias del sidebar por persona (en su cuenta, iguales en todos sus dispositivos): qué fijó
// en cada grupo y qué grupos tiene plegados. Una clave chica; se lee junto con /capabilities (que el
// sidebar ya pide al cargar) y se escribe solo cuando la persona fija o pliega algo.
const kv = new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN });
const key = (tenant, owner) => `kainext:${tenant}:sidebar-prefs:${owner}`;

export const SIDEBAR_GROUPS = ['proyectos', 'chats', 'mensajes'];
const MAX_PINS = 20;

// Dueño: el id de la persona del tenant, o «team:{id}» para las cuentas del equipo Bonsight.
export const prefsOwner = ({ tenantUserId, teamUserId }) => tenantUserId || (teamUserId ? `team:${teamUserId}` : null);

export async function getSidebarPrefs(tenant, owner) {
  if (!owner) return { pins: {}, collapsed: {} };
  const v = await kv.get(key(tenant, owner));
  return { pins: v?.pins ?? {}, collapsed: v?.collapsed ?? {} };
}

export async function updateSidebarPrefs(tenant, owner, { group, pins, collapsed }) {
  if (!owner || !SIDEBAR_GROUPS.includes(group)) throw new Error('Grupo inválido.');
  const prev = await getSidebarPrefs(tenant, owner);
  const next = { pins: { ...prev.pins }, collapsed: { ...prev.collapsed } };
  if (Array.isArray(pins)) next.pins[group] = [...new Set(pins.map(String))].slice(0, MAX_PINS);
  if (typeof collapsed === 'boolean') next.collapsed[group] = collapsed;
  await kv.set(key(tenant, owner), next);
  return next;
}
