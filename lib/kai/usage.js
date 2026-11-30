import { Redis } from '@upstash/redis';
import { FEATURE_LABELS } from './usageFeatureLabels';

export { FEATURE_LABELS };

const kv = new Redis({
  url: process.env.KV_REST_API_URL,
  token: process.env.KV_REST_API_TOKEN,
});

// USD por millón de tokens (precios de lista de Anthropic). Caché: leer cuesta 0,1× el input y
// escribir 1,25×. Si se cambia de modelo, agregarlo acá o el costo cae al precio de Sonnet.
const PRICING = {
  'claude-sonnet-4-6':         { input: 3.00,  output: 15.00 },
  'claude-haiku-4-5-20251001': { input: 1.00,  output: 5.00  },
  'claude-haiku-4-5':          { input: 1.00,  output: 5.00  },
  'claude-opus-4-8':           { input: 5.00,  output: 25.00 },
  'claude-opus-5-5':           { input: 4.00,  output: 20.00 },
  'claude-haiku-5-5':          { input: 0.10,  output: 0.50  },
  'gpt-4o-mini':               { input: 0.15,  output: 0.60  },
  'gpt-4o':                    { input: 2.50,  output: 10.00 },
};

function calcCost(model, inputTokens, outputTokens, cacheReadTokens = 0, cacheWriteTokens = 0) {
  const p = PRICING[model] ?? { input: 3.00, output: 15.00 };
  return (inputTokens * p.input + outputTokens * p.output
    + cacheReadTokens * p.input * 0.1 + cacheWriteTokens * p.input * 1.25) / 1_000_000;
}

// Acepta el `usage` crudo de Anthropic (input_tokens, cache_read_input_tokens…) o el acumulado
// de runAgenticLoop (inputTokens, cacheReadTokens…).
function fromUsage(u) {
  if (!u) return null;
  return {
    inputTokens: u.inputTokens ?? u.input_tokens ?? 0,
    outputTokens: u.outputTokens ?? u.output_tokens ?? 0,
    cacheReadTokens: u.cacheReadTokens ?? u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cacheWriteTokens ?? u.cache_creation_input_tokens ?? 0,
  };
}

export function currentMonth() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

// actorId/actorName: opcionales — hoy solo los manda el chat de Kai Next (app/api/kai-next/
// [tenant]/route.js), que ya conoce la identidad de quien escribe. No hay un índice aparte por
// persona (como PRODUCTS/FEATURES); "quién lo usa más" se arma del lado del cliente agrupando
// los últimos eventos crudos (ver CostsTab), suficiente para una tabla de "top personas", no
// para un conteo exacto de todo el historial.
export async function trackUsage({ tenant, product, feature, model, usage, inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0, actorId, actorName }) {
  const u = fromUsage(usage);
  if (u) ({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = u);
  // El caché cuenta como tokens de entrada (los leyó el modelo), pero con su propio precio.
  const cost = calcCost(model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens);
  inputTokens += cacheReadTokens + cacheWriteTokens;
  const month = currentMonth();

  const keys = [
    `ai_usage:${month}:total`,
    `ai_usage:${month}:${product}`,
    `ai_usage:${month}:${product}:feature:${feature}`,  // cross-tenant feature aggregate
    `ai_usage:${month}:${product}:${tenant}`,
    `ai_usage:${month}:${product}:${tenant}:${feature}`,
  ];

  const event = JSON.stringify({
    tenant, product, feature, model,
    inputTokens, outputTokens, cost,
    ...(actorId ? { actorId, actorName: actorName ?? null } : {}),
    createdAt: new Date().toISOString(),
  });

  const today = new Date().toISOString().slice(0, 10);
  const dayKey = `ai_usage_daily:${tenant}:${today}`;

  const pipeline = kv.pipeline();
  for (const key of keys) {
    pipeline.hincrbyfloat(key, 'cost', cost);
    pipeline.hincrby(key, 'input_tokens', inputTokens);
    pipeline.hincrby(key, 'output_tokens', outputTokens);
    pipeline.hincrby(key, 'calls', 1);
  }
  // Daily aggregate per tenant (permanent — used for spend chart)
  pipeline.hincrbyfloat(dayKey, 'cost', cost);
  pipeline.hincrby(dayKey, 'input_tokens', inputTokens);
  pipeline.hincrby(dayKey, 'output_tokens', outputTokens);
  pipeline.hincrby(dayKey, 'calls', 1);

  pipeline.lpush(`ai_usage_events:${tenant}`, event);
  pipeline.ltrim(`ai_usage_events:${tenant}`, 0, 999);

  await pipeline.exec().catch(() => null);
}

// ── Read functions ─────────────────────────────────────────────────────────

function parseHash(h) {
  if (!h) return { cost: 0, input_tokens: 0, output_tokens: 0, calls: 0 };
  return {
    cost:          parseFloat(h.cost ?? 0),
    input_tokens:  parseInt(h.input_tokens  ?? 0, 10),
    output_tokens: parseInt(h.output_tokens ?? 0, 10),
    calls:         parseInt(h.calls         ?? 0, 10),
  };
}

// Kai Next llama trackUsage con product: 'kai-next' en varios puntos (app/api/kai-next/**,
// lib/kaiNext/**) — faltaba acá, así que ese gasto se escribía bien en Redis pero jamás se leía
// de vuelta en ningún resumen mensual (total/byProduct/byFeature quedaban cortos). La lista de
// eventos crudos (ai_usage_events) y el agregado diario nunca filtraron por PRODUCTS, por eso
// "Hoy"/"Últimos 7 días" sí incluían ese gasto y "Costo este mes" no — alcanzaban a verse cifras
// de hoy más altas que las del mes entero.
const PRODUCTS  = ['kai', 'aria', 'labs', 'kai-next'];
const FEATURES  = Object.keys(FEATURE_LABELS);

export async function getMonthlyUsageSummary(month) {
  const pipe = kv.pipeline();
  pipe.hgetall(`ai_usage:${month}:total`);
  for (const p of PRODUCTS) {
    pipe.hgetall(`ai_usage:${month}:${p}`);
    for (const f of FEATURES) {
      pipe.hgetall(`ai_usage:${month}:${p}:feature:${f}`);
    }
  }
  const results = await pipe.exec();

  const total = parseHash(results[0]);
  let idx = 1;
  const byProduct = {};
  const byFeature = [];

  for (const p of PRODUCTS) {
    byProduct[p] = parseHash(results[idx++]);
    for (const f of FEATURES) {
      const h = parseHash(results[idx++]);
      if (h.calls > 0) {
        byFeature.push({ product: p, feature: f, label: FEATURE_LABELS[f], ...h });
      }
    }
  }

  byFeature.sort((a, b) => b.cost - a.cost);
  return { total, byProduct, byFeature };
}

export async function getTenantMonthlyUsage(tenant, month) {
  const pipe = kv.pipeline();
  for (const p of PRODUCTS) {
    pipe.hgetall(`ai_usage:${month}:${p}:${tenant}`);
    for (const f of FEATURES) {
      pipe.hgetall(`ai_usage:${month}:${p}:${tenant}:${f}`);
    }
  }
  const results = await pipe.exec();

  let idx = 0;
  const byProduct = {};
  const byFeature = [];

  for (const p of PRODUCTS) {
    byProduct[p] = parseHash(results[idx++]);
    for (const f of FEATURES) {
      const h = parseHash(results[idx++]);
      if (h.calls > 0) {
        byFeature.push({ product: p, feature: f, label: FEATURE_LABELS[f], ...h });
      }
    }
  }

  byFeature.sort((a, b) => b.cost - a.cost);

  // Aggregate total across products
  const total = PRODUCTS.reduce((acc, p) => ({
    cost:          acc.cost          + byProduct[p].cost,
    input_tokens:  acc.input_tokens  + byProduct[p].input_tokens,
    output_tokens: acc.output_tokens + byProduct[p].output_tokens,
    calls:         acc.calls         + byProduct[p].calls,
  }), { cost: 0, input_tokens: 0, output_tokens: 0, calls: 0 });

  return { total, byProduct, byFeature };
}

export async function getAllTenantsMonthlyUsage(tenants, month) {
  // tenants: [{ slug, name }]
  if (!tenants.length) return [];

  const pipe = kv.pipeline();
  for (const t of tenants) {
    for (const p of PRODUCTS) {
      pipe.hgetall(`ai_usage:${month}:${p}:${t.slug}`);
    }
  }
  const results = await pipe.exec();

  let idx = 0;
  return tenants.map((t) => {
    const totals = { cost: 0, input_tokens: 0, output_tokens: 0, calls: 0 };
    for (const p of PRODUCTS) {
      const h = parseHash(results[idx++]);
      totals.cost          += h.cost;
      totals.input_tokens  += h.input_tokens;
      totals.output_tokens += h.output_tokens;
      totals.calls         += h.calls;
    }
    return { slug: t.slug, name: t.name, ...totals };
  }).filter((t) => t.calls > 0).sort((a, b) => b.cost - a.cost);
}

export async function getRecentEvents(tenant, limit = 50) {
  const raw = await kv.lrange(`ai_usage_events:${tenant}`, 0, limit - 1);
  return raw
    .map((e) => { try { return typeof e === 'string' ? JSON.parse(e) : e; } catch { return null; } })
    .filter(Boolean);
}

// Returns daily aggregates for a date range — [{date, cost, input_tokens, output_tokens, calls}]
export async function getTenantDailyUsage(tenant, fromDate, toDate) {
  const days = [];
  const from = new Date(fromDate);
  const to   = new Date(toDate);
  for (let d = new Date(from); d <= to; d.setDate(d.getDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
  }
  if (!days.length) return [];

  const pipe = kv.pipeline();
  for (const day of days) {
    pipe.hgetall(`ai_usage_daily:${tenant}:${day}`);
  }
  const results = await pipe.exec();

  return days
    .map((date, i) => results[i] ? { date, ...parseHash(results[i]) } : null)
    .filter(Boolean);
}

// ── Reuniones (Recall.ai) ──────────────────────────────────────────────────
// Recall cobra por hora de bot en la llamada (grabación + transcripción). La tarifa por defecto
// es la de lista pay-as-you-go (USD 0,50 grabación + 0,15 transcripción); si el contrato es otro,
// se ajusta con RECALL_USD_PER_HOUR en Vercel sin tocar código.
export const RECALL_USD_PER_HOUR = Number(process.env.RECALL_USD_PER_HOUR) || 0.65;

// Un registro por bot (SET NX): processKaiRecording puede volver a entrar por el webhook o por un
// reintento tras error, y no debe sumar los minutos dos veces.
export async function trackMeetingUsage({ tenant, botId, meetingId, title, startedAt, completedAt }) {
  if (!botId || !startedAt || !completedAt) return;
  const minutes = Math.max(0, (new Date(completedAt) - new Date(startedAt)) / 60000);
  if (!Number.isFinite(minutes) || minutes <= 0) return;
  const first = await kv.set(`meeting_usage_bot:${botId}`, 1, { nx: true, ex: 60 * 60 * 24 * 120 });
  if (!first) return;
  const cost = (minutes / 60) * RECALL_USD_PER_HOUR;
  const month = String(startedAt).slice(0, 7);
  const event = JSON.stringify({ tenant, botId, meetingId, title: title ?? null, minutes, cost, startedAt, completedAt });
  const pipe = kv.pipeline();
  for (const key of [`meeting_usage:${month}:total`, `meeting_usage:${month}:${tenant}`]) {
    pipe.hincrbyfloat(key, 'minutes', minutes);
    pipe.hincrbyfloat(key, 'cost', cost);
    pipe.hincrby(key, 'meetings', 1);
  }
  pipe.lpush(`meeting_usage_events:${tenant}`, event);
  pipe.ltrim(`meeting_usage_events:${tenant}`, 0, 499);
  await pipe.exec().catch(() => null);
}

function parseMeetingHash(h) {
  return {
    minutes:  parseFloat(h?.minutes ?? 0),
    cost:     parseFloat(h?.cost ?? 0),
    meetings: parseInt(h?.meetings ?? 0, 10),
  };
}

export async function getMeetingUsageSummary(tenants, month) {
  const pipe = kv.pipeline();
  pipe.hgetall(`meeting_usage:${month}:total`);
  for (const t of tenants) pipe.hgetall(`meeting_usage:${month}:${t.slug}`);
  const results = await pipe.exec();
  const total = parseMeetingHash(results[0]);
  const byTenant = tenants
    .map((t, i) => ({ slug: t.slug, name: t.name, ...parseMeetingHash(results[i + 1]) }))
    .filter((t) => t.meetings > 0)
    .sort((a, b) => b.cost - a.cost);
  return { total, byTenant, ratePerHour: RECALL_USD_PER_HOUR };
}

export async function getRecentMeetingEvents(tenant, limit = 20) {
  const raw = await kv.lrange(`meeting_usage_events:${tenant}`, 0, limit - 1);
  return raw
    .map((e) => { try { return typeof e === 'string' ? JSON.parse(e) : e; } catch { return null; } })
    .filter(Boolean);
}
