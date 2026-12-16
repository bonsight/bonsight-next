import { getTenantMeta } from '@/lib/kai/tenants';
import { listTenantUsers } from '@/lib/kai/tenantUsers';
import { getIntelligenceSources } from '@/lib/kai/intelligenceSources';
import { getDbSources, buildDbSourcesContext } from '@/lib/aria/databases';
import { getKaiNextMemory } from '@/lib/kaiNext/memory';
import { buildSystemPrompt } from '@/lib/kaiNext/prompt';
import { buildBIC, formatBICForPrompt } from '@/lib/kai/bic';
import { getEmpresaScope } from '@/lib/kaiNext/empresas';
import { listProjectsForPerson, resolveProjectAccessLevel } from '@/lib/kaiNext/projects';
import { MODEL, TOOLS, anthropic, executeTool } from '@/lib/kaiNext/agentShared';
import { filterToolsByCapabilities } from '@/lib/kaiNext/capabilities';
import { runAgenticLoop } from '@/lib/shared/agents/agenticLoop';
import { trackUsage } from '@/lib/kai/usage';
import { getChat, readMessages, postMessage, KAI_MEMBER } from '@/lib/kaiNext/teamChat';

// Kai como participante de una conversación de Mensajes (lib/kaiNext/teamChat.js). Responde cuando
// lo mencionan con @Kai, o a cada mensaje si la conversación es solo entre una persona y Kai.
// Mismo cerebro que el chat con Kai (system prompt, memoria, fuentes), pero:
//   - solo con tools de consulta: en una conversación del equipo no guarda memoria, no cambia
//     estados ni genera documentos o tarjetas (no hay dónde mostrarlos);
//   - con los permisos de quien lo mencionó (sus proyectos, sus secciones), nunca más;
//   - responde en texto, como un mensaje más.
const READ_ONLY_TOOLS = new Set([
  'query_ga4', 'query_search_console', 'query_google_ads', 'query_database', 'query_knowledge', 'search_archive',
  'query_projects', 'query_activities', 'query_meetings', 'query_project_history', 'read_shared_document', 'query_code_repository',
]);
const HISTORY = 40;
const MAX_TOKENS = 4000;

// Identidad de quien llamó a Kai, armada desde su correo (el refresco de Mensajes no trae cookies
// de sesión; el correo viene del pase firmado). Misma forma que getCurrentKaiNextIdentity.
async function identityForEmail(tenant, email, name, users) {
  const user = users.find((u) => u.email?.toLowerCase() === email);
  if (user) {
    return {
      isTeamUser: false,
      personId: user.id ?? null,
      empresaIds: await getEmpresaScope(tenant, user),
      personName: user.name || name || email,
      personEmail: user.email,
      chatOwnerId: user.id ?? null,
      access: { sections: user.access?.kaiNextSections ?? [], capabilities: user.access?.kaiNextCapabilities ?? [] },
      user,
    };
  }
  // Cuenta del equipo Bonsight (no es usuario del tenant): mismo acceso que en el chat con Kai.
  return {
    isTeamUser: true, personId: null, empresaIds: null, personName: name || email, personEmail: email,
    chatOwnerId: null, access: { sections: [], capabilities: [] }, user: null,
  };
}

const hhmm = (iso) => new Date(iso).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' });

// La conversación como texto para Kai: menciones con nombre y referencias con sus ids, para que
// pueda consultarlas con las tools (query_projects, query_project_history…).
function transcript(messages, chat) {
  const names = new Map(chat.members.map((m) => [m.email, m.name]));
  return messages.map((m) => {
    const text = String(m.text || '')
      .replace(/@\{([^}]+)\}/g, (_, e) => `@${names.get(e.toLowerCase()) || e}`)
      .replace(/#\{(\d+)\}/g, (_, i) => {
        const r = m.refs?.[Number(i)];
        return r ? `[${r.type} «${r.label}»${r.projectName ? ` del proyecto «${r.projectName}»` : ''} (id ${r.id}, proyecto ${r.projectId})]` : '';
      });
    return `[${hhmm(m.at)}] ${m.by.name}: ${text}`;
  }).join('\n');
}

// Saca bloques internos que el system prompt del chat le pide a Kai en otros contextos.
const clean = (text) => String(text || '')
  .replace(/\[(KAI|ARIA)_[A-Z_]+\][\s\S]*?\[\/(KAI|ARIA)_[A-Z_]+\]/g, '')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

export function shouldKaiReply(chat, message) {
  if (!chat?.members?.some((m) => m.email === KAI_MEMBER.email)) return false;
  if (message.by.email === KAI_MEMBER.email) return false;
  if (message.mentions?.includes(KAI_MEMBER.email)) return true;
  // Conversación solo entre una persona y Kai: responde siempre.
  return chat.members.filter((m) => m.email !== KAI_MEMBER.email).length === 1;
}

export async function runKaiReply(tenant, chatId, invoker) {
  const chat = await getChat(tenant, chatId);
  if (!chat) return;
  const [meta, users, intelligenceSources, dbSources, memory, bic, messages] = await Promise.all([
    getTenantMeta(tenant),
    listTenantUsers(tenant),
    getIntelligenceSources(tenant),
    getDbSources(tenant),
    getKaiNextMemory(tenant),
    buildBIC(tenant),
    readMessages(tenant, chatId, { limit: HISTORY }),
  ]);
  const identity = await identityForEmail(tenant, invoker.email, invoker.name, users);
  const projects = identity.personId
    ? await listProjectsForPerson(tenant, { ...resolveProjectAccessLevel(identity), personId: identity.personId, empresaIds: identity.empresaIds }).catch(() => [])
    : [];
  const sourceStatus = (id) => intelligenceSources.find((s) => s.id === id)?.status;
  const base = buildSystemPrompt({
    tenantName: meta?.name || tenant,
    ga4Status: sourceStatus('ga4'),
    searchConsoleStatus: sourceStatus('search_console'),
    googleAdsStatus: sourceStatus('google_ads'),
    dbSourcesContext: buildDbSourcesContext(dbSources),
    bicText: formatBICForPrompt({ ...bic, knowledge_digest: null }),
    currentUser: {
      name: identity.personName,
      cargo: identity.user?.cargo ?? null,
      projects: projects.filter((p) => p.status === 'activo').map((p) => p.name),
      timezone: identity.user?.timezone ?? null,
    },
    sharedDocuments: [],
    team: users.filter((u) => u.active !== false && u.name?.trim()).map((u) => ({ name: u.name, cargo: u.cargo })),
    memory,
    activeRef: null,
    codeRepos: [],
  });
  const system = `${base}

## Ahora estás en Mensajes (conversación del equipo)
No es tu chat de siempre: es una conversación entre personas del equipo («${chat.title || chat.members.map((m) => m.name).join(', ')}») en la que participas como Kai. Participan: ${chat.members.map((m) => m.name).join(', ')}.
- Te llamó ${identity.personName}: responde a lo que te pidió en su último mensaje, para todo el grupo.
- Sé breve y directo, como un mensaje de chat (2 a 8 líneas; una lista corta si hace falta). Sin saludos largos ni despedidas.
- Texto simple: puedes usar **negrita** y listas con guiones; no tablas, no bloques especiales, no tarjetas ni documentos (aquí no se pueden mostrar).
- Las referencias [proyecto/prueba/tarea «…» (id …, proyecto …)] son ítems reales de Kai: consúltalos con tus herramientas antes de opinar sobre su estado.
- Solo consultas: aquí no guardas memoria ni cambias el estado de nada. Si te piden algo así, explica que se hace desde el chat con Kai o desde la pantalla correspondiente.
- Si no tienes el dato, dilo y sugiere dónde encontrarlo. No inventes.`;

  const tools = filterToolsByCapabilities(TOOLS, identity.access).filter((t) => READ_ONLY_TOOLS.has(t.name));
  const { finalText, usage } = await runAgenticLoop({
    anthropic,
    model: MODEL,
    maxTokens: MAX_TOKENS,
    maxIterations: 5,
    system,
    messages: [{ role: 'user', content: `Conversación (lo más reciente al final):\n\n${transcript(messages, chat)}\n\n${identity.personName} te mencionó. Responde ahora.` }],
    tools,
    context: { tenant, intelligenceSources, dbSources, identity, conversationId: null, attachDocument: () => {} },
    executeTool,
  });
  const reply = clean(finalText) || 'No pude armar una respuesta esta vez. ¿Me lo preguntas de nuevo?';
  await postMessage(tenant, chatId, { by: KAI_MEMBER, text: reply.slice(0, 3900), refs: [] });
  trackUsage({ tenant, product: 'kai-next', feature: 'team_chat', model: MODEL, usage, actorId: identity.personId, actorName: identity.personName }).catch(() => null);
}
