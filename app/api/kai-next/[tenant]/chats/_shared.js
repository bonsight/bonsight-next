import { after } from 'next/server';
import { isAuthorizedForTenant, getCurrentKaiNextIdentity } from '@/lib/kaiNext/auth';
import { verifyChatToken, signChatToken, plainText } from '@/lib/kaiNext/teamChat';
import { loadRecipients, sendMilestone, tenantUrl } from '@/lib/kaiNext/notifications';

// Identidad completa (lee la lista de usuarios): solo al abrir Mensajes o crear una conversación.
export async function fullAuth(tenant) {
  if (!(await isAuthorizedForTenant(tenant))) return { error: Response.json({ error: 'No autorizado.' }, { status: 401 }) };
  const identity = await getCurrentKaiNextIdentity(tenant);
  if (!identity.personEmail) return { error: Response.json({ error: 'Tu cuenta no tiene correo: no puede usar Mensajes.' }, { status: 403 }) };
  return { me: { email: identity.personEmail.toLowerCase(), name: identity.personName }, token: signChatToken(tenant, identity.personEmail) };
}

// Pase firmado (ver teamChat.js): para el refresco cada pocos segundos, sin leer Redis.
export function tokenAuth(req, tenant) {
  const email = verifyChatToken(tenant, req.headers.get('x-chat-token'));
  if (!email) return { error: Response.json({ error: 'Sesión de Mensajes vencida. Recarga la página.', expired: true }, { status: 401 }) };
  return { email };
}

// Personas que se pueden sumar a una conversación: el equipo del tenant con acceso a Kai.
export async function teamRoster(tenant) {
  return (await loadRecipients(tenant)).map((p) => ({ id: p.id, email: p.email.toLowerCase(), name: p.name, notifyEmail: p.notifyEmail }));
}

const chatName = (chat) => chat.title || chat.members.map((m) => m.name.split(' ')[0]).join(', ');

// Avisos (bandeja de Kai + correo) a quienes sumaron a una conversación, en segundo plano.
export function notifyAdded(tenant, chat, added, byName) {
  if (!added.length) return;
  after(async () => {
    const roster = await loadRecipients(tenant).catch(() => []);
    const emails = new Set(added.map((m) => m.email));
    const to = roster.filter((p) => emails.has(p.email.toLowerCase()));
    await sendMilestone(tenant, to, {
      subject: `${byName} te sumó a una conversación en Kai`,
      title: `${byName} te sumó a la conversación «${chatName(chat)}»`,
      body: `Participan: ${chat.members.map((m) => m.name).join(', ')}.`,
      actionUrl: tenantUrl(tenant, `/mensajes?c=${chat.id}`),
      actionLabel: 'Abrir la conversación →',
      actorName: byName,
    }).catch((err) => console.error('[kai-chat] aviso de alta:', err.message));
  });
}

// Avisos a los mencionados con @.
export function notifyMentions(tenant, chat, message) {
  if (!message.mentions?.length) return;
  after(async () => {
    const roster = await loadRecipients(tenant).catch(() => []);
    const emails = new Set(message.mentions);
    const to = roster.filter((p) => emails.has(p.email.toLowerCase()));
    await sendMilestone(tenant, to, {
      subject: `${message.by.name} te mencionó en «${chatName(chat)}»`,
      title: `${message.by.name} te mencionó en «${chatName(chat)}»`,
      body: plainText(message, chat).slice(0, 1200),
      actionUrl: tenantUrl(tenant, `/mensajes?c=${chat.id}`),
      actionLabel: 'Responder en Kai →',
      actorName: message.by.name,
    }).catch((err) => console.error('[kai-chat] aviso de mención:', err.message));
  });
}
