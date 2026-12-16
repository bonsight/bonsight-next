import { Redis } from '@upstash/redis';
import { createHmac, timingSafeEqual } from 'crypto';

// Mensajes: conversaciones entre personas del equipo dentro de Kai (no es el chat con Kai). Cada
// mensaje puede mencionar personas (@) y referenciar proyectos, pruebas o tareas (#).
//
// Pensado para el tráfico de Upstash (ver devMeetings.js, 2026-12-11): el chat se refresca cada
// pocos segundos, así que ese refresco no puede leer nada grande.
//   - Con la conversación abierta se piden solo los mensajes nuevos (LRANGE desde el último visto).
//   - La sesión no se valida en cada refresco (eso lee la lista de usuarios del tenant): al abrir
//     Mensajes se entrega un pase firmado por 12 h (chatToken) y el refresco solo verifica la firma.
//   - Los no leídos son un contador por persona (HINCRBY al llegar, HDEL al leer), no una cuenta
//     sobre todos los mensajes.
//
// Keys:
//   kainext:{t}:chats                  hash chatId → { id, title, members:[{email,name}], createdBy,
//                                      createdAt, lastAt, lastBy, lastPreview, count }
//   kainext:{t}:chat:{id}:msgs         list de mensajes (RPUSH): { by:{email,name}, text, refs,
//                                      mentions, at }. Su número n (1, 2, 3…) es la posición en la
//                                      lista: se agrega al leer.
//   kainext:{t}:chat-unread:{email}    hash chatId → mensajes sin leer
//   kainext:{t}:chat-index:{email}     set de chatIds de esa persona (su lista lee solo las suyas)
//   kainext:{t}:chat:{id}:seen         hash email → número del último mensaje que vio (el «visto»)
//   kainext:{t}:chat:{id}:reactions    hash n → { emoji: [emails] } (reacciones a cada mensaje)
//   kainext:{t}:chat:{id}:rv           contador de cambios de reacciones: el refresco solo lee esto
//                                      (bytes) y baja las reacciones cuando cambió
const kv = new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN });
const chatsKey = (t) => `kainext:${t}:chats`;
const msgsKey = (t, id) => `kainext:${t}:chat:${id}:msgs`;
const unreadKey = (t, email) => `kainext:${t}:chat-unread:${String(email).toLowerCase()}`;
const seenKey = (t, id) => `kainext:${t}:chat:${id}:seen`;
const reactionsKey = (t, id) => `kainext:${t}:chat:${id}:reactions`;
const rvKey = (t, id) => `kainext:${t}:chat:${id}:rv`;
const indexKey = (t, email) => `kainext:${t}:chat-index:${String(email).toLowerCase()}`;

const MAX_TEXT = 4000;
// Kai como participante (ver lib/kaiNext/kaiInChat.js). No tiene contador de no leídos ni índice.
export const KAI_MEMBER = { email: 'kai', name: 'Kai' };
const isKai = (email) => email === KAI_MEMBER.email;
const MAX_MEMBERS = 40;
const norm = (email) => String(email || '').trim().toLowerCase();
const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

// ── Pase firmado para el refresco ──────────────────────────────────────────────────────────────
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
function tokenKey() {
  const secret = process.env.TENANT_SESSION_SECRET;
  if (!secret) throw new Error('TENANT_SESSION_SECRET no está configurado.');
  return createHmac('sha256', secret).update('kai-team-chat').digest();
}
const b64 = (s) => Buffer.from(s).toString('base64url');

export function signChatToken(tenant, email) {
  const payload = b64(JSON.stringify({ t: tenant, e: norm(email), x: Date.now() + TOKEN_TTL_MS }));
  const sig = createHmac('sha256', tokenKey()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

// Devuelve el email si el pase es válido para ese tenant y no venció; si no, null.
export function verifyChatToken(tenant, token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = createHmac('sha256', tokenKey()).update(payload).digest();
  const got = Buffer.from(sig || '', 'base64url');
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (data.t !== tenant || !data.e || data.x < Date.now()) return null;
    return data.e;
  } catch { return null; }
}

// ── Conversaciones ─────────────────────────────────────────────────────────────────────────────
function cleanMembers(members) {
  const byEmail = new Map();
  for (const m of members ?? []) {
    const email = norm(m?.email);
    if (email && !byEmail.has(email)) byEmail.set(email, { email, name: String(m.name || email).slice(0, 120) });
  }
  return [...byEmail.values()].slice(0, MAX_MEMBERS);
}

export const isMember = (chat, email) => !!chat?.members?.some((m) => m.email === norm(email));

export async function getChat(tenant, chatId) {
  const raw = await kv.hget(chatsKey(tenant), chatId);
  return raw ? parse(raw) : null;
}

async function saveChat(tenant, chat) {
  await kv.hset(chatsKey(tenant), { [chat.id]: JSON.stringify(chat) });
  return chat;
}

// Conversaciones de una persona, con sus no leídos, la más reciente primero.
export async function listChatsFor(tenant, email) {
  const [ids, unread] = await Promise.all([kv.smembers(indexKey(tenant, email)), kv.hgetall(unreadKey(tenant, email))]);
  if (!ids?.length) return [];
  const raw = await kv.hmget(chatsKey(tenant), ...ids);
  return Object.values(raw ?? {}).filter(Boolean).map(parse)
    .filter((c) => isMember(c, email))
    .map((c) => ({ ...c, unread: Number(unread?.[c.id] ?? 0) }))
    .sort((a, b) => String(b.lastAt || b.createdAt).localeCompare(String(a.lastAt || a.createdAt)));
}

export async function unreadTotal(tenant, email) {
  const unread = await kv.hgetall(unreadKey(tenant, email));
  return Object.values(unread ?? {}).reduce((n, v) => n + (Number(v) || 0), 0);
}

export async function createChat(tenant, { title, members, by }) {
  const list = cleanMembers([by, ...(members ?? [])]);
  if (list.length < 2) throw new Error('Agrega al menos a una persona más.');
  const now = new Date().toISOString();
  const chat = {
    id: `ch${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    title: String(title || '').trim().slice(0, 120) || null,
    members: list,
    createdBy: { email: norm(by.email), name: by.name },
    createdAt: now,
    lastAt: now,
    lastBy: null,
    lastPreview: null,
    count: 0,
  };
  await saveChat(tenant, chat);
  const pipe = kv.pipeline();
  for (const m of chat.members) if (!isKai(m.email)) pipe.sadd(indexKey(tenant, m.email), chat.id);
  await pipe.exec();
  return chat;
}

export async function updateChat(tenant, chatId, { title, addMembers, removeEmails }) {
  const chat = await getChat(tenant, chatId);
  if (!chat) throw new Error('Conversación no encontrada.');
  const before = new Set(chat.members.map((m) => m.email));
  if (title !== undefined) chat.title = String(title || '').trim().slice(0, 120) || null;
  if (addMembers?.length) chat.members = cleanMembers([...chat.members, ...addMembers]);
  if (removeEmails?.length) {
    const drop = new Set(removeEmails.map(norm));
    chat.members = chat.members.filter((m) => !drop.has(m.email));
    await Promise.all([...drop].flatMap((e) => [kv.hdel(unreadKey(tenant, e), chatId), kv.srem(indexKey(tenant, e), chatId)]));
  }
  await saveChat(tenant, chat);
  const added = chat.members.filter((m) => !before.has(m.email));
  if (added.length) {
    const pipe = kv.pipeline();
    for (const m of added) if (!isKai(m.email)) pipe.sadd(indexKey(tenant, m.email), chatId);
    await pipe.exec();
  }
  return { chat, added };
}

// ── Mensajes ───────────────────────────────────────────────────────────────────────────────────
// text: con marcadores @{email} (mención) y #{i} (referencia i de refs).
function cleanRefs(refs) {
  return (Array.isArray(refs) ? refs : []).slice(0, 20).map((r) => ({
    type: ['proyecto', 'prueba', 'tarea'].includes(r?.type) ? r.type : 'proyecto',
    id: String(r?.id || '').slice(0, 80),
    projectId: String(r?.projectId || '').slice(0, 80),
    label: String(r?.label || '').slice(0, 200),
    projectName: r?.projectName ? String(r.projectName).slice(0, 200) : null,
  })).filter((r) => r.id && r.projectId);
}

// Texto legible (para la vista previa y los correos): sin marcadores.
export function plainText(msg, chat) {
  const names = new Map((chat?.members ?? []).map((m) => [m.email, m.name]));
  return String(msg.text || '')
    .replace(/@\{([^}]+)\}/g, (_, e) => `@${(names.get(norm(e)) || e).split(' ')[0]}`)
    .replace(/#\{(\d+)\}/g, (_, i) => `#${msg.refs?.[Number(i)]?.label ?? ''}`);
}

export async function postMessage(tenant, chatId, { by, text, refs }) {
  const chat = await getChat(tenant, chatId);
  if (!chat) throw new Error('Conversación no encontrada.');
  if (!isMember(chat, by.email)) throw new Error('No estás en esta conversación.');
  const body = String(text || '').trim().slice(0, MAX_TEXT);
  if (!body) throw new Error('El mensaje está vacío.');
  const memberEmails = new Set(chat.members.map((m) => m.email));
  const mentions = [...new Set([...body.matchAll(/@\{([^}]+)\}/g)].map((m) => norm(m[1])))]
    .filter((e) => memberEmails.has(e) && e !== norm(by.email));
  const msg = {
    by: { email: norm(by.email), name: by.name },
    text: body,
    refs: cleanRefs(refs),
    mentions,
    at: new Date().toISOString(),
  };
  const n = await kv.rpush(msgsKey(tenant, chatId), JSON.stringify(msg));
  const saved = { ...msg, n };
  // Quien escribe ya vio hasta su propio mensaje.
  await kv.hset(seenKey(tenant, chatId), { [msg.by.email]: n });
  const pipe = kv.pipeline();
  for (const m of chat.members) if (m.email !== msg.by.email && !isKai(m.email)) pipe.hincrby(unreadKey(tenant, m.email), chatId, 1);
  await pipe.exec().catch(() => null);
  // Vista previa sin formato (las respuestas de Kai traen **negritas** y listas).
  const preview = plainText(saved, chat).replace(/\*\*|__|`/g, '').replace(/^\s*[-*]\s+/gm, '').replace(/\s+/g, ' ').trim();
  await saveChat(tenant, { ...chat, lastAt: msg.at, lastBy: by.name, lastPreview: preview.slice(0, 140), count: n });
  return { message: saved, chat };
}

// Solo los mensajes posteriores al número `after` (el refresco). Una sola lectura; vacía si no hay nuevos.
export async function readSince(tenant, chatId, after) {
  const from = Math.max(0, Math.floor(after) || 0);
  const raw = await kv.lrange(msgsKey(tenant, chatId), from, -1);
  return (raw ?? []).map((m, i) => ({ ...parse(m), n: from + 1 + i }));
}

// Mensajes después del número `after` (0 = desde el principio; con `limit`, los últimos).
export async function readMessages(tenant, chatId, { after = 0, limit = 200 } = {}) {
  if (after > 0) {
    const raw = await kv.lrange(msgsKey(tenant, chatId), after, -1);
    return (raw ?? []).map((m, i) => ({ ...parse(m), n: after + 1 + i }));
  }
  const total = await kv.llen(msgsKey(tenant, chatId));
  const start = Math.max(0, total - limit);
  const raw = total ? await kv.lrange(msgsKey(tenant, chatId), start, -1) : [];
  return (raw ?? []).map((m, i) => ({ ...parse(m), n: start + 1 + i }));
}

// Mensajes anteriores al número `before` (para "ver más arriba").
export async function readOlder(tenant, chatId, before, limit = 100) {
  if (before <= 1) return [];
  const end = before - 2;
  const start = Math.max(0, end - limit + 1);
  return ((await kv.lrange(msgsKey(tenant, chatId), start, end)) ?? []).map((m, i) => ({ ...parse(m), n: start + 1 + i }));
}

// Leído hasta el mensaje n: limpia el contador de no leídos y deja el «visto».
export async function markRead(tenant, chatId, email, n) {
  const pipe = kv.pipeline();
  pipe.hdel(unreadKey(tenant, email), chatId);
  if (n > 0) pipe.hset(seenKey(tenant, chatId), { [norm(email)]: n });
  await pipe.exec();
}

// email → último mensaje visto, de toda la conversación (unas pocas decenas de bytes).
export async function getSeen(tenant, chatId) {
  const raw = await kv.hgetall(seenKey(tenant, chatId));
  return Object.fromEntries(Object.entries(raw ?? {}).map(([e, n]) => [e, Number(n) || 0]));
}

// ── Reacciones ─────────────────────────────────────────────────────────────────────────────────
// Un emoticón (o una secuencia corta de ellos), nunca texto.
const isEmoji = (e) => typeof e === 'string' && e.length > 0 && e.length <= 16 && !/[A-Za-z0-9<>{}"'`]/.test(e);

export async function getReactionsVersion(tenant, chatId) {
  return Number(await kv.get(rvKey(tenant, chatId))) || 0;
}

export async function getReactions(tenant, chatId) {
  const [raw, rv] = await Promise.all([kv.hgetall(reactionsKey(tenant, chatId)), getReactionsVersion(tenant, chatId)]);
  return { reactions: Object.fromEntries(Object.entries(raw ?? {}).map(([n, v]) => [n, parse(v)])), rv };
}

// Pone o saca la reacción de esa persona con ese emoticón en el mensaje n.
export async function toggleReaction(tenant, chatId, n, emoji, email) {
  if (!isEmoji(emoji)) throw new Error('Reacción inválida.');
  const field = String(Math.floor(Number(n)));
  if (!(Number(field) > 0)) throw new Error('Mensaje inválido.');
  const me = norm(email);
  const cur = parse(await kv.hget(reactionsKey(tenant, chatId), field)) ?? {};
  const list = new Set(cur[emoji] ?? []);
  if (list.has(me)) list.delete(me); else list.add(me);
  if (list.size) cur[emoji] = [...list]; else delete cur[emoji];
  const pipe = kv.pipeline();
  if (Object.keys(cur).length) pipe.hset(reactionsKey(tenant, chatId), { [field]: JSON.stringify(cur) });
  else pipe.hdel(reactionsKey(tenant, chatId), field);
  pipe.incr(rvKey(tenant, chatId));
  const [, rv] = await pipe.exec();
  return { reactions: cur, rv: Number(rv) || 0 };
}
