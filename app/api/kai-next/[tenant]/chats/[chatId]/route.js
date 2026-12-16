import { tokenAuth, teamRoster, notifyAdded, notifyMentions } from '../_shared';
import { after } from 'next/server';
import { getChat, isMember, readMessages, readSince, readOlder, markRead, getSeen, postMessage, updateChat, KAI_MEMBER, getReactions, getReactionsVersion, toggleReaction } from '@/lib/kaiNext/teamChat';
import { shouldKaiReply, runKaiReply } from '@/lib/kaiNext/kaiInChat';

// Kai responde en segundo plano (after): puede tardar varias consultas.
export const maxDuration = 300;

const notFound = () => Response.json({ error: 'Conversación no encontrada.' }, { status: 404 });

// GET ?after=n → mensajes nuevos (el refresco cada pocos segundos: si no hay nada, no lee más).
//   &seen=1 → además el «visto» de cada persona: el cliente lo pide solo mientras tenga un mensaje
//   suyo que alguien todavía no vio.
// GET ?before=n → mensajes anteriores. GET sin nada → los últimos y los datos de la conversación.
export async function GET(req, { params }) {
  const { tenant, chatId } = await params;
  const auth = tokenAuth(req, tenant);
  if (auth.error) return auth.error;
  const sp = new URL(req.url).searchParams;
  const before = Number(sp.get('before'));

  if (sp.has('after')) {
    const wantSeen = sp.get('seen') === '1';
    // &rv=n: versión de reacciones que ya tiene el cliente; si cambió, se mandan de nuevo.
    const knownRv = Number(sp.get('rv')) || 0;
    const [messages, rv] = await Promise.all([readSince(tenant, chatId, Number(sp.get('after'))), getReactionsVersion(tenant, chatId)]);
    const reactionsChanged = rv !== knownRv;
    if (!messages.length && !wantSeen && !reactionsChanged) return Response.json({ messages: [] });
    const chat = await getChat(tenant, chatId);
    if (!isMember(chat, auth.email)) return notFound();
    if (messages.length) await markRead(tenant, chatId, auth.email, messages[messages.length - 1].n);
    const seen = wantSeen ? await getSeen(tenant, chatId) : undefined;
    const reactions = reactionsChanged ? await getReactions(tenant, chatId) : undefined;
    return Response.json({ messages, ...(messages.length ? { chat } : {}), ...(seen ? { seen } : {}), ...(reactions ?? {}) });
  }
  const chat = await getChat(tenant, chatId);
  if (!isMember(chat, auth.email)) return notFound();
  if (Number.isFinite(before) && before > 0) return Response.json({ messages: await readOlder(tenant, chatId, before) });
  const messages = await readMessages(tenant, chatId, { limit: 150 });
  await markRead(tenant, chatId, auth.email, messages[messages.length - 1]?.n ?? 0);
  const [seen, reactions] = await Promise.all([getSeen(tenant, chatId), getReactions(tenant, chatId)]);
  return Response.json({ messages, chat, seen, ...reactions });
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
  // Reaccionar a un mensaje: { react: { n, emoji } } pone o saca la reacción.
  if (body.react) {
    try {
      return Response.json(await toggleReaction(tenant, chatId, body.react.n, body.react.emoji, auth.email));
    } catch (err) {
      return Response.json({ error: err.message }, { status: 400 });
    }
  }
  try {
    const { message, chat: saved } = await postMessage(tenant, chatId, { by: me, text: body.text, refs: body.refs });
    notifyMentions(tenant, saved, message);
    const kaiReplies = shouldKaiReply(saved, message);
    if (kaiReplies) {
      after(() => runKaiReply(tenant, chatId, me).catch(async (err) => {
        console.error(`[kai-chat] Kai no pudo responder (${tenant}/${chatId}):`, err.message);
        await postMessage(tenant, chatId, { by: KAI_MEMBER, text: 'No pude responder esta vez (hubo un error). Prueba de nuevo en un momento.', refs: [] }).catch(() => null);
      }));
    }
    return Response.json({ message, kaiReplies });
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
    if (body.addEmails.map((e) => String(e).toLowerCase()).includes(KAI_MEMBER.email)) addMembers.push(KAI_MEMBER);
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
