import { tokenAuth, teamRoster, notifyAdded, notifyMentions } from '../_shared';
import { getChat, isMember, readMessages, readSince, readOlder, markRead, postMessage, updateChat } from '@/lib/kaiNext/teamChat';

const notFound = () => Response.json({ error: 'Conversación no encontrada.' }, { status: 404 });

// GET ?after=n → mensajes nuevos (el refresco cada pocos segundos: si no hay nada, no lee más).
// GET ?before=n → mensajes anteriores. GET sin nada → los últimos y los datos de la conversación.
export async function GET(req, { params }) {
  const { tenant, chatId } = await params;
  const auth = tokenAuth(req, tenant);
  if (auth.error) return auth.error;
  const sp = new URL(req.url).searchParams;
  const before = Number(sp.get('before'));

  if (sp.has('after')) {
    const messages = await readSince(tenant, chatId, Number(sp.get('after')));
    if (!messages.length) return Response.json({ messages: [] });
    const chat = await getChat(tenant, chatId);
    if (!isMember(chat, auth.email)) return notFound();
    await markRead(tenant, chatId, auth.email);
    return Response.json({ messages, chat });
  }
  const chat = await getChat(tenant, chatId);
  if (!isMember(chat, auth.email)) return notFound();
  if (Number.isFinite(before) && before > 0) return Response.json({ messages: await readOlder(tenant, chatId, before) });
  const messages = await readMessages(tenant, chatId, { limit: 150 });
  await markRead(tenant, chatId, auth.email);
  return Response.json({ messages, chat });
}

// Enviar un mensaje.
export async function POST(req, { params }) {
  const { tenant, chatId } = await params;
  const auth = tokenAuth(req, tenant);
  if (auth.error) return auth.error;
  const chat = await getChat(tenant, chatId);
  if (!isMember(chat, auth.email)) return notFound();
  const body = await req.json().catch(() => ({}));
  const me = chat.members.find((m) => m.email === auth.email);
  try {
    const { message, chat: saved } = await postMessage(tenant, chatId, { by: me, text: body.text, refs: body.refs });
    notifyMentions(tenant, saved, message);
    return Response.json({ message });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}

// Cambiar el nombre, sumar personas del equipo o salir/sacar a alguien. Cualquier participante.
export async function PATCH(req, { params }) {
  const { tenant, chatId } = await params;
  const auth = tokenAuth(req, tenant);
  if (auth.error) return auth.error;
  const chat = await getChat(tenant, chatId);
  if (!isMember(chat, auth.email)) return notFound();
  const body = await req.json().catch(() => ({}));
  let addMembers = [];
  if (Array.isArray(body.addEmails) && body.addEmails.length) {
    const roster = await teamRoster(tenant);
    const byEmail = new Map(roster.map((p) => [p.email, p]));
    addMembers = body.addEmails.map((e) => byEmail.get(String(e).toLowerCase())).filter(Boolean).map((p) => ({ email: p.email, name: p.name }));
  }
  const removeEmails = Array.isArray(body.removeEmails) ? body.removeEmails : [];
  const me = chat.members.find((m) => m.email === auth.email);
  try {
    const { chat: saved, added } = await updateChat(tenant, chatId, { title: body.title, addMembers, removeEmails });
    if (saved.members.length && !saved.members.some((m) => m.email === auth.email) && !removeEmails.map((e) => String(e).toLowerCase()).includes(auth.email)) {
      return Response.json({ error: 'No se pudo actualizar.' }, { status: 400 });
    }
    notifyAdded(tenant, saved, added, me.name);
    return Response.json({ chat: saved });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
