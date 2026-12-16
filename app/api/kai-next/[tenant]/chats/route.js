import { fullAuth, teamRoster, notifyAdded } from './_shared';
import { listChatsFor, createChat, verifyChatToken, KAI_MEMBER } from '@/lib/kaiNext/teamChat';

// Mensajes entre personas del equipo (lib/kaiNext/teamChat.js). GET: mis conversaciones, el equipo
// que se puede sumar y el pase firmado para el refresco.
export async function GET(req, { params }) {
  const { tenant } = await params;
  // Refresco de la lista (cada 30 s): con el pase firmado, solo mis conversaciones y no leídos.
  const email = verifyChatToken(tenant, req.headers.get('x-chat-token'));
  if (email) return Response.json({ chats: await listChatsFor(tenant, email) });
  const auth = await fullAuth(tenant);
  if (auth.error) return auth.error;
  const [chats, roster] = await Promise.all([listChatsFor(tenant, auth.me.email), teamRoster(tenant)]);
  return Response.json({ chats, roster: roster.map(({ email, name }) => ({ email, name })), me: auth.me, token: auth.token });
}

// Nueva conversación con personas del equipo.
export async function POST(req, { params }) {
  const { tenant } = await params;
  const auth = await fullAuth(tenant);
  if (auth.error) return auth.error;
  const body = await req.json().catch(() => ({}));
  const roster = await teamRoster(tenant);
  const byEmail = new Map(roster.map((p) => [p.email, p]));
  const emails = Array.isArray(body.memberEmails) ? body.memberEmails.map((e) => String(e).toLowerCase()) : [];
  const members = emails.map((e) => byEmail.get(e)).filter(Boolean).map((p) => ({ email: p.email, name: p.name }));
  if (emails.includes(KAI_MEMBER.email)) members.push(KAI_MEMBER);
  try {
    const chat = await createChat(tenant, { title: body.title, members, by: auth.me });
    notifyAdded(tenant, chat, chat.members.filter((m) => m.email !== auth.me.email), auth.me.name);
    return Response.json({ chat: { ...chat, unread: 0 } });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
