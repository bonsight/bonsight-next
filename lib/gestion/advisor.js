import Anthropic from '@anthropic-ai/sdk';
import { randomUUID } from 'node:crypto';
import { query, audit } from './db.js';
import * as c from './consultas.js';
import { registrarConsumo } from './shared/usage.js';
import { forecast, contratosLista } from './comercial.js';

// Advisor interno (spec §5): responde con datos reales de Gestión vía herramientas del servidor que
// aplican los permisos del usuario; nunca toca la base directo. Escribir = PROPONER: devuelve
// propuestas que la persona confirma en pantalla (advisor_propuestas).
const MODEL = 'claude-opus-5-5';
const MAX_VUELTAS = 8;
const client = new Anthropic();

const FINANZAS = ['founder', 'contador'];
const COMERCIAL = ['founder', 'comercial'];
const TODOS = ['founder', 'comercial', 'lider', 'contador'];

const cents = (x) => Math.round(Number(x ?? 0)) / 100;
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());

// Cada herramienta: definición para Claude + roles que pueden usarla + ejecución.
const HERRAMIENTAS = {
  resumen_mes: {
    roles: FINANZAS,
    def: { description: 'Ingresos facturados, egresos clasificados por categoría, resultado, márgenes y cobros de un mes. Úsala para preguntas de cómo va el mes, resultado, márgenes o en qué se gastó.', input_schema: { type: 'object', properties: { mes: { type: 'string', description: 'YYYY-MM. Si no se indica, el mes actual.' } }, additionalProperties: false } },
    run: async ({ mes }, { base }) => {
      const m = /^\d{4}-\d{2}$/.test(mes ?? '') ? mes : hoy().slice(0, 7);
      const r = await c.resumenMes(m);
      return { mes: m, ingresos_facturados_usd: cents(r.ingresos), facturas: r.facturas, cobrado_usd: cents(r.cobros), egresos_usd: cents(r.egresos),
        egresos_por_categoria: r.egresosPorCategoria.map((x) => ({ categoria: x.nombre, usd: cents(x.total) })), resultado_usd: cents(r.resultado),
        margen_servicios: r.margenServicios, margen_neto: r.margenNeto, sin_clasificar: { movimientos: r.porClasificar.n, usd: cents(r.porClasificar.total) },
        nota: 'Solo cuenta lo clasificado. Ingresos = facturado en el mes.', enlace: `${base}/?mes=${m}` };
    },
  },
  cuentas_por_cobrar: {
    roles: [...FINANZAS, 'comercial'],
    def: { description: 'Facturas pendientes de cobro con saldo, cliente y días de atraso.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
    run: async (_, { base }) => (await c.cuentasPorCobrar()).map((f) => ({ factura: f.numero, cliente: f.cliente, saldo: cents(f.saldo), moneda: f.moneda, emitida: f.fecha_emision, vence: f.fecha_vencimiento, dias_vencida: Math.max(0, f.dias), enlace: `${base}/finanzas?vista=cobrar` })),
  },
  caja: {
    roles: FINANZAS,
    def: { description: 'Saldo actual de la cuenta bancaria de Bonsight según el último extracto importado.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
    run: async () => (await c.cajaActual()).map((x) => ({ cuenta: x.nombre, saldo_usd: cents(x.saldo), al: x.al })),
  },
  buscar_clientes: {
    roles: TODOS,
    def: { description: 'Busca clientes y prospectos por nombre. Devuelve estado, facturado y por cobrar.', input_schema: { type: 'object', properties: { texto: { type: 'string' } }, required: ['texto'], additionalProperties: false } },
    run: async ({ texto }, { base, rol }) => {
      const t = String(texto ?? '').toLowerCase();
      return (await c.clientesLista()).filter((x) => x.nombre.toLowerCase().includes(t) || (x.razon_social ?? '').toLowerCase().includes(t)).slice(0, 15)
        .map((x) => ({ id: Number(x.id), nombre: x.nombre, estado: x.estado, pais: x.pais, ...(FINANZAS.includes(rol) || rol === 'comercial' ? { facturado_usd: cents(x.facturado), por_cobrar_usd: cents(x.saldo) } : {}), enlace: `${base}/clientes/${x.id}` }));
    },
  },
  ver_cliente: {
    roles: TODOS,
    def: { description: 'Ficha de un cliente: datos, contactos, facturas, cobros, actividades y notas.', input_schema: { type: 'object', properties: { cliente_id: { type: 'integer' } }, required: ['cliente_id'], additionalProperties: false } },
    run: async ({ cliente_id: id }, { base, rol }) => {
      const d = await c.clienteDetalle(Number(id));
      if (!d) return { error: 'No existe ese cliente.' };
      const act = (await query('SELECT fecha, tipo, descripcion, responsable_texto FROM actividades WHERE cliente_id = $1 ORDER BY fecha DESC LIMIT 10', [id])).rows;
      const plata = FINANZAS.includes(rol) || rol === 'comercial';
      return { nombre: d.cliente.nombre, estado: d.cliente.estado, pais: d.cliente.pais, estado_prospeccion: d.cliente.estado_prospeccion, proximo_seguimiento: d.cliente.proximo_seguimiento, notas: d.cliente.notas,
        contactos: d.involucrados.map((i) => ({ nombre: i.nombre, cargo: i.cargo, email: i.email })),
        ...(plata ? { facturas: d.facturas.map((f) => ({ numero: f.numero, emitida: f.fecha_emision, monto: cents(f.monto), moneda: f.moneda, estado: f.estado })) } : {}),
        actividades: act, enlace: `${base}/clientes/${id}` };
    },
  },
  pipeline: {
    roles: TODOS,
    def: { description: 'Oportunidades comerciales: abiertas por etapa con monto y siguiente paso, pipeline total y ponderado, y las cerradas.', input_schema: { type: 'object', properties: { incluir_cerradas: { type: 'boolean' } }, additionalProperties: false } },
    run: async ({ incluir_cerradas: cerr }, { base, rol }) => {
      const ops = await c.oportunidadesLista();
      const montos = rol !== 'lider';
      const abiertas = ops.filter((o) => !o.cerrada);
      const fila = (o) => ({ id: Number(o.id), codigo: o.codigo, nombre: o.nombre, cliente: o.cliente, etapa: o.etapa, ...(montos ? { monto_usd: o.monto_estimado == null ? null : cents(o.monto_estimado), probabilidad: o.prob } : {}), siguiente_paso: o.siguiente_paso, fecha_siguiente_paso: o.fecha_siguiente_paso, motivo_perdida: o.motivo_perdida });
      return { abiertas: abiertas.map(fila), ...(montos ? { total_usd: cents(abiertas.reduce((s, o) => s + (o.monto_estimado ?? 0), 0)), ponderado_usd: cents(abiertas.reduce((s, o) => s + (o.monto_estimado ?? 0) * o.prob / 100, 0)) } : {}),
        ...(cerr ? { cerradas: ops.filter((o) => o.cerrada).map(fila) } : {}), etapas_validas: (await c.etapas()).map((e) => e.id), enlace: `${base}/comercial` };
    },
  },
  seguimientos_pendientes: {
    roles: TODOS,
    def: { description: 'Lo que hay que mover: prospectos con seguimiento vencido o en los próximos 7 días, oportunidades abiertas sin siguiente paso y facturas vencidas.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
    run: async (_, { base, rol }) => {
      const seg = (await query(`SELECT id, nombre, estado, estado_prospeccion, proximo_seguimiento FROM clientes
        WHERE proximo_seguimiento IS NOT NULL AND proximo_seguimiento <= current_date + 7 AND estado IN ('prospecto', 'activo', 'pausado') ORDER BY proximo_seguimiento`)).rows;
      const abiertas = (await c.oportunidadesLista()).filter((o) => !o.cerrada);
      const sinPaso = abiertas.filter((o) => !o.siguiente_paso);
      const vencidas = FINANZAS.includes(rol) || rol === 'comercial' ? (await c.cuentasPorCobrar()).filter((f) => f.dias > 0) : [];
      return { hoy: hoy(), oportunidades_abiertas: abiertas.length, seguimientos: seg.map((x) => ({ cliente: x.nombre, proximo_seguimiento: x.proximo_seguimiento, estado_prospeccion: x.estado_prospeccion, enlace: `${base}/clientes/${x.id}` })),
        oportunidades_sin_siguiente_paso: sinPaso.map((o) => ({ id: Number(o.id), nombre: o.nombre, cliente: o.cliente, etapa: o.etapa })),
        facturas_vencidas: vencidas.map((f) => ({ factura: f.numero, cliente: f.cliente, saldo: cents(f.saldo), moneda: f.moneda, dias: f.dias })) };
    },
  },
  movimientos: {
    roles: FINANZAS,
    def: { description: 'Movimientos (ingresos y egresos) de un mes, opcionalmente filtrados por categoría (costo_directo, gasto_operativo, gasto_bancario, arriendo, personal, impuestos, otros, servicio). Máximo 80 filas.', input_schema: { type: 'object', properties: { mes: { type: 'string', description: 'YYYY-MM' }, categoria: { type: 'string' } }, required: ['mes'], additionalProperties: false } },
    run: async ({ mes, categoria }, { base }) => {
      const ms = (await c.movimientosMes(mes)).filter((m) => !categoria || (m.categoria_id ?? m.categoria_sugerida) === categoria);
      return { mes, total_usd: cents(ms.reduce((s, m) => s + (m.tipo === 'egreso' ? m.monto_usd : -m.monto_usd), 0)), filas: ms.length,
        movimientos: ms.slice(0, 80).map((m) => ({ fecha: m.fecha, tipo: m.tipo, usd: cents(m.monto_usd), categoria: m.categoria ?? `sugerido: ${m.sugerida ?? 'sin regla'}`, tercero: m.tercero, descripcion: m.descripcion })),
        enlace: `${base}/finanzas?vista=movimientos&mes=${mes}` };
    },
  },
  rentabilidad_proyectos: {
    roles: FINANZAS,
    def: { description: 'Proyectos con estado, cliente, equipo, ingresos y costos directos ligados (solo repartos confirmados) y margen.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
    run: async (_, { base }) => (await c.proyectosLista()).map((p) => ({ proyecto: p.nombre, estado: p.estado, cliente: p.cliente, equipo: p.equipo, ingresos_usd: cents(p.ingresos), costos_directos_usd: cents(p.costos), margen: p.ingresos ? (p.ingresos - p.costos) / p.ingresos : null, enlace: `${base}/operaciones/${p.id}` })),
  },
  estructura_costos: {
    roles: FINANZAS,
    def: { description: 'Licencias y servicios con costo mensual equivalente, medio de pago y qué sostienen; y el calendario de obligaciones de la LLC con fechas, montos y multas. Úsala para costos fijos, cuánto cuesta mantener Kai u otra cosa, renovaciones u obligaciones.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
    run: async (_, { base }) => ({
      licencias: (await c.licenciasConCosto()).map((l) => ({ proveedor: l.proveedor, servicio: l.servicio, estado: l.estado, tipo: l.tipo_costo, usd_mes: cents(l.mensual), sostiene: l.sostiene, se_paga_con: l.cuenta, medio_personal: l.cuenta ? !l.de_bonsight : null, proxima_renovacion: l.proxima_renovacion, notas: l.notas })),
      obligaciones: (await c.obligaciones()).map((o) => ({ nombre: o.nombre, fecha_limite: o.fecha_limite, dias_restantes: o.dias, monto_usd: o.monto_estimado == null ? null : cents(o.monto_estimado), multa: o.multa_si_atrasa, estado: o.estado, responsable: o.responsable })),
      enlace: `${base}/costos`,
    }),
  },
  ver_forecast: {
    roles: [...COMERCIAL, 'contador'],
    def: { description: 'Forecast: pipeline ponderado por mes de cierre estimado, y contratos (activos, pausados, terminados) con monto mensual o total.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
    run: async (_, { base }) => ({
      forecast: (await forecast()).map((f) => ({ mes: f.mes === 'sin_fecha' ? 'sin fecha de cierre' : f.mes, oportunidades: f.n, total_usd: cents(f.total), ponderado_usd: cents(f.ponderado) })),
      contratos: (await contratosLista()).map((k) => ({ codigo: k.codigo, nombre: k.nombre, cliente: k.cliente, tipo: k.tipo, estado: k.estado, mensual_usd: k.monto_mensual == null ? null : cents(k.monto_mensual), total_usd: k.monto_total == null ? null : cents(k.monto_total), inicio: k.fecha_inicio, fin: k.fecha_fin })),
      enlace: `${base}/comercial?vista=forecast`,
    }),
  },
  ver_biblioteca: {
    roles: COMERCIAL,
    def: { description: 'Biblioteca comercial: presentaciones, one pagers, brochures y plantillas, con versión, si está vigente y enlace. Úsala antes de preparar una propuesta o un mensaje comercial.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
    run: async (_, { base }) => ({ documentos: (await c.bibliotecaLista()).map((d) => ({ titulo: d.titulo, tipo: d.tipo, version: d.version, vigente: d.vigente, enlace: d.archivo_url ?? d.notion_url ?? null })), lineas_de_negocio: ['Analytics', 'Tech', 'People'], enlace: `${base}/comercial?vista=biblioteca` }),
  },
  proponer_cambio_etapa: {
    roles: COMERCIAL,
    def: { description: 'PROPONE mover una oportunidad a otra etapa. No la mueve: la persona confirma con un botón. Usa los ids de pipeline.', input_schema: { type: 'object', properties: { oportunidad_id: { type: 'integer' }, etapa_id: { type: 'string' }, motivo: { type: 'string' } }, required: ['oportunidad_id', 'etapa_id'], additionalProperties: false } },
    run: async (i, ctx) => proponer(ctx, 'cambio_etapa', i),
  },
  proponer_actividad: {
    roles: COMERCIAL,
    def: { description: 'PROPONE registrar una actividad o seguimiento con un cliente (llamada, reunión, correo, whatsapp, nota). No la crea: la persona confirma.', input_schema: { type: 'object', properties: { cliente_id: { type: 'integer' }, tipo: { type: 'string', enum: ['llamada', 'reunion', 'correo', 'whatsapp', 'nota', 'otro'] }, fecha: { type: 'string', description: 'YYYY-MM-DD' }, descripcion: { type: 'string' }, proximo_seguimiento: { type: 'string', description: 'YYYY-MM-DD, opcional' } }, required: ['cliente_id', 'tipo', 'fecha', 'descripcion'], additionalProperties: false } },
    run: async (i, ctx) => proponer(ctx, 'actividad', i),
  },
};

async function proponer(ctx, tipo, datos) {
  const id = randomUUID();
  let resumen;
  if (tipo === 'cambio_etapa') {
    const o = (await query('SELECT o.nombre, e.nombre AS etapa FROM oportunidades o JOIN etapas e ON e.id = o.etapa_id WHERE o.id = $1', [datos.oportunidad_id])).rows[0];
    const e = (await query('SELECT nombre FROM etapas WHERE id = $1', [datos.etapa_id])).rows[0];
    if (!o || !e) return { error: 'Oportunidad o etapa inválida.' };
    resumen = `Mover «${o.nombre}» de ${o.etapa} a ${e.nombre}${datos.motivo ? ` (${datos.motivo})` : ''}`;
  } else {
    const cl = (await query('SELECT nombre FROM clientes WHERE id = $1', [datos.cliente_id])).rows[0];
    if (!cl) return { error: 'Cliente inválido.' };
    resumen = `Registrar ${datos.tipo} con ${cl.nombre} el ${datos.fecha}: ${datos.descripcion}${datos.proximo_seguimiento ? ` · próximo seguimiento ${datos.proximo_seguimiento}` : ''}`;
  }
  await query('INSERT INTO advisor_propuestas (id, usuario_id, tipo, datos) VALUES ($1, $2, $3, $4)', [id, ctx.usuario.id, tipo, JSON.stringify(datos)]);
  ctx.propuestas.push({ id, tipo, resumen });
  return { propuesta_creada: true, id, resumen, nota: 'Queda pendiente de que la persona la confirme en pantalla.' };
}

function sistema({ usuario, base, pantalla, herramientas }) {
  return `Eres Advisor, el asesor de negocio integrado en Kai Gestión, el sistema de Comercial, Operaciones y Finanzas de Bonsight (consultora de Analytics, Tech y People). Hablas en español latino neutro, con «tú», cálido y directo.

Quién te escribe: ${usuario.nombre} (${usuario.rol}). Hoy es ${hoy()} (Chile). Pantalla actual: ${pantalla || 'desconocida'}.
Lo que este rol puede consultar contigo es exactamente esto, nada más: ${herramientas.join(', ')}. Cuando algo quede fuera, di que no está disponible para su rol sin enumerar ni exagerar lo que sí puede ver.

Cómo trabajas:
- Toda cifra que des sale de una herramienta. Si no hay datos, dilo; nunca estimes ni inventes montos.
- Cita el origen con un enlace markdown al registro (usa el campo «enlace» que devuelven las herramientas tal cual; ya incluyen la ruta base «${base || '/'}»).
- Si una herramienta no está disponible para el rol de la persona, dile con naturalidad que esa información no está disponible para su rol.
- Para cambiar algo (mover una oportunidad, registrar una actividad) usa las herramientas «proponer_*»: la persona confirma con un botón; nunca digas que ya quedó hecho.
- Distingue: una oportunidad no es una venta, una venta no es una factura, una factura no es un cobro, y la utilidad no es la caja. Lo «sin clasificar» no entra en los indicadores: avísalo cuando pese.
- Montos en USD con separador de miles, sin decimales salvo que importen. Respuestas cortas: primero la respuesta, después el detalle mínimo útil. Tablas markdown solo si hay varias filas comparables.
- Si te piden una propuesta o un mensaje y faltan datos, igual entrega un borrador: apóyate en el documento vigente de la biblioteca (ver_biblioteca) y en lo que haya del cliente, deja entre [corchetes] lo que falta (alcance, monto, plazo) y al final lista en 2-4 viñetas lo que necesitas para completarlo. No lo reemplaces por un cuestionario.
- Para mensajes de seguimiento: WhatsApp corto y cálido; correo directo con viñetas. Bonsight es socio, no agencia: habla de resultados y capacidad, nunca de horas ni nombres del equipo.`;
}

const textoDe = (content) => content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();

// Una vuelta de conversación: historial (solo texto) + mensaje nuevo → respuesta y propuestas.
export async function preguntarAdvisor({ usuario, historial = [], mensaje, pantalla, base }) {
  const permitidas = Object.entries(HERRAMIENTAS).filter(([, h]) => h.roles.includes(usuario.rol_id));
  const tools = permitidas.map(([name, h]) => ({ name, ...h.def }));
  const ctx = { usuario, rol: usuario.rol_id, base, propuestas: [] };
  const messages = [...historial.map((m) => ({ role: m.rol, content: m.texto })), { role: 'user', content: mensaje }];
  const system = sistema({ usuario, base, pantalla, herramientas: permitidas.map(([n]) => n) });

  for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
    const response = await client.beta.messages.create({
      model: MODEL,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // si Opus 5.5 rechaza por un falso positivo, el servidor reintenta con otro modelo
      max_tokens: 16000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      system,
      tools,
      messages,
    });
    registrarConsumo({ feature: 'advisor', model: MODEL, usage: response.usage, actorId: usuario.id, actorName: usuario.nombre });

    if (response.stop_reason === 'refusal') return { texto: 'No puedo ayudar con eso.', propuestas: ctx.propuestas };
    if (response.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: response.content }); continue; }
    if (response.stop_reason !== 'tool_use') {
      const texto = textoDe(response.content);
      return { texto: response.stop_reason === 'max_tokens' ? `${texto}\n\n_(La respuesta quedó cortada.)_` : texto, propuestas: ctx.propuestas };
    }

    messages.push({ role: 'assistant', content: response.content });
    const usos = response.content.filter((b) => b.type === 'tool_use');
    const resultados = await Promise.all(usos.map(async (u) => {
      const h = HERRAMIENTAS[u.name];
      try {
        if (!h || !h.roles.includes(usuario.rol_id)) return { type: 'tool_result', tool_use_id: u.id, content: 'Herramienta no disponible para el rol de esta persona.', is_error: true };
        return { type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(await h.run(u.input ?? {}, ctx)) };
      } catch (err) {
        console.error('[advisor]', u.name, err.message);
        return { type: 'tool_result', tool_use_id: u.id, content: `Error al consultar: ${err.message}`, is_error: true };
      }
    }));
    messages.push({ role: 'user', content: resultados });
  }
  return { texto: 'Me tomó demasiados pasos responder. ¿Puedes acotar la pregunta?', propuestas: ctx.propuestas };
}

// Confirmar o descartar una propuesta (la acción real pasa por las mismas funciones que la UI).
export async function resolverPropuesta({ id, accion, usuario }) {
  const p = (await query('SELECT * FROM advisor_propuestas WHERE id = $1 AND usuario_id = $2', [id, usuario.id])).rows[0];
  if (!p) throw new Error('No existe la propuesta.');
  if (p.estado !== 'pendiente') throw new Error(`La propuesta ya fue ${p.estado}.`);
  if (accion === 'confirmar') {
    if (p.tipo === 'cambio_etapa') {
      const cambios = { etapa_id: p.datos.etapa_id, ...(p.datos.etapa_id === 'perdida' && p.datos.motivo ? { motivo_perdida: p.datos.motivo } : {}) };
      await c.actualizarOportunidad(Number(p.datos.oportunidad_id), cambios, usuario.id);
    } else if (p.tipo === 'actividad') {
      const d = p.datos;
      const aid = (await query(`INSERT INTO actividades (cliente_id, tipo, fecha, descripcion, responsable_id, fuente) VALUES ($1, $2, $3, $4, $5, 'advisor') RETURNING id`, [d.cliente_id, d.tipo, d.fecha, d.descripcion, usuario.id])).rows[0].id;
      await audit({ query }, { usuarioId: usuario.id, entidad: 'actividad', entidadId: aid, accion: 'crear', despues: { ...d, origen: 'advisor' } });
      if (d.proximo_seguimiento) {
        await query('UPDATE clientes SET proximo_seguimiento = $2, actualizado_en = now() WHERE id = $1', [d.cliente_id, d.proximo_seguimiento]);
        await audit({ query }, { usuarioId: usuario.id, entidad: 'cliente', entidadId: d.cliente_id, accion: 'editar', despues: { proximo_seguimiento: d.proximo_seguimiento, origen: 'advisor' } });
      }
    }
  }
  await query("UPDATE advisor_propuestas SET estado = $2, resuelto_en = now() WHERE id = $1", [id, accion === 'confirmar' ? 'confirmada' : 'descartada']);
  return { estado: accion === 'confirmar' ? 'confirmada' : 'descartada' };
}

// Solo para pruebas locales de las herramientas.
export const _herramientas = HERRAMIENTAS;
