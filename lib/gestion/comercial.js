import { query, tx, audit, nextCode } from './db.js';

// Comercial (spec 3.2 y Fase 2): oportunidades, propuestas, actividades, contratos, forecast y el
// flujo «Ganada → contrato → proyecto» (el sistema propone, la persona confirma).
const n = (v) => Number(v ?? 0);
// Monto escrito por una persona → centavos. Acepta «5.767,54» (es) y «5767.54»; un número ya en USD.
const cents = (x) => {
  if (x === '' || x == null) return null;
  const s = String(x).trim();
  const miles = /^\d{1,3}(\.\d{3})+$/.test(s); // «6.680» = seis mil seiscientos ochenta
  const v = s.includes(',') || miles ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  if (!Number.isFinite(v)) throw new Error(`Monto inválido: «${s}».`);
  return Math.round(v * 100);
};

export async function oportunidadDetalle(id) {
  const o = (await query(`SELECT o.*, e.nombre AS etapa, e.cerrada, coalesce(o.probabilidad, e.probabilidad) AS prob, c.nombre AS cliente
    FROM oportunidades o JOIN etapas e ON e.id = o.etapa_id LEFT JOIN clientes c ON c.id = o.cliente_id WHERE o.id = $1`, [id])).rows[0];
  if (!o) return null;
  const [propuestas, actividades, adjuntos, contratos, proyectos] = await Promise.all([
    query('SELECT * FROM propuestas WHERE oportunidad_id = $1 ORDER BY version DESC', [id]),
    query(`SELECT a.*, u.nombre AS responsable FROM actividades a LEFT JOIN usuarios u ON u.id = a.responsable_id
      WHERE a.oportunidad_id = $1 OR (a.cliente_id = $2 AND a.oportunidad_id IS NULL) ORDER BY a.fecha DESC, a.id DESC LIMIT 30`, [id, o.cliente_id]),
    query("SELECT * FROM adjuntos WHERE entidad = 'oportunidad' AND entidad_id = $1 ORDER BY campo, id", [id]),
    query('SELECT * FROM contratos WHERE oportunidad_id = $1 ORDER BY id', [id]),
    query('SELECT id, codigo, nombre, estado FROM proyectos WHERE oportunidad_id = $1 ORDER BY id', [id]),
  ]);
  return { oportunidad: { ...o, monto_estimado: o.monto_estimado == null ? null : n(o.monto_estimado), prob: n(o.prob) },
    propuestas: propuestas.rows.map((p) => ({ ...p, monto: p.monto == null ? null : n(p.monto) })), actividades: actividades.rows, adjuntos: adjuntos.rows,
    contratos: contratos.rows, proyectos: proyectos.rows };
}

export async function crearOportunidad(d, usuarioId) {
  if (!String(d.nombre ?? '').trim()) throw new Error('Falta el nombre.');
  if (!d.cliente_id) throw new Error('Falta el cliente.');
  return tx(async (db) => {
    const codigo = await nextCode(db, 'OPO');
    const { rows } = await db.query(`INSERT INTO oportunidades (codigo, cliente_id, nombre, linea_negocio_id, etapa_id, monto_estimado, moneda, tipo, fecha_creacion, fecha_cierre_estimada, responsable_id, siguiente_paso, fecha_siguiente_paso, creado_por)
      VALUES ($1, $2, $3, $4, $5, $6, 'USD', $7, current_date, $8, $9, $10, $11, $9) RETURNING id`,
    [codigo, Number(d.cliente_id), String(d.nombre).trim(), d.linea_negocio_id || null, d.etapa_id || 'detectada', cents(d.monto_estimado), d.tipo || null,
      d.fecha_cierre_estimada || null, usuarioId, d.siguiente_paso || null, d.fecha_siguiente_paso || null]);
    await audit(db, { usuarioId, entidad: 'oportunidad', entidadId: rows[0].id, accion: 'crear', despues: { codigo, ...d } });
    return { id: Number(rows[0].id), codigo };
  });
}

export async function crearPropuesta(oportunidadId, d, usuarioId) {
  return tx(async (db) => {
    const v = n((await db.query('SELECT coalesce(max(version), 0) AS v FROM propuestas WHERE oportunidad_id = $1', [oportunidadId])).rows[0].v) + 1;
    const { rows } = await db.query(`INSERT INTO propuestas (oportunidad_id, version, monto, moneda, estado, archivo_url, fecha_envio) VALUES ($1, $2, $3, 'USD', $4, $5, $6) RETURNING id`,
      [oportunidadId, v, cents(d.monto), d.estado || 'borrador', d.archivo_url || null, d.fecha_envio || null]);
    await audit(db, { usuarioId, entidad: 'propuesta', entidadId: rows[0].id, accion: 'crear', despues: { oportunidad_id: oportunidadId, version: v, ...d } });
    // Enviar una propuesta mueve la oportunidad a «Presentada» si venía de antes (se informa en la auditoría).
    if (d.estado === 'enviada') {
      const o = (await db.query('SELECT o.etapa_id, e.orden FROM oportunidades o JOIN etapas e ON e.id = o.etapa_id WHERE o.id = $1', [oportunidadId])).rows[0];
      if (o && o.orden < 4) {
        await db.query("UPDATE oportunidades SET etapa_id = 'presentada', actualizado_en = now() WHERE id = $1", [oportunidadId]);
        await audit(db, { usuarioId, entidad: 'oportunidad', entidadId: oportunidadId, accion: 'editar', antes: { etapa_id: o.etapa_id }, despues: { etapa_id: 'presentada', motivo: 'propuesta enviada' } });
      }
    }
    return { id: Number(rows[0].id), version: v };
  });
}

export async function actualizarPropuesta(id, d, usuarioId) {
  const campos = ['estado', 'monto', 'archivo_url', 'fecha_envio'];
  const datos = Object.fromEntries(Object.entries(d ?? {}).filter(([k]) => campos.includes(k)).map(([k, v]) => [k, k === 'monto' ? cents(v) : (v === '' ? null : v)]));
  if (!Object.keys(datos).length) return null;
  return tx(async (db) => {
    const antes = (await db.query('SELECT * FROM propuestas WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!antes) throw new Error('No existe la propuesta.');
    const keys = Object.keys(datos);
    await db.query(`UPDATE propuestas SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...keys.map((k) => datos[k])]);
    await audit(db, { usuarioId, entidad: 'propuesta', entidadId: id, accion: 'editar', antes: Object.fromEntries(keys.map((k) => [k, antes[k]])), despues: datos });
    return datos;
  });
}

export async function registrarActividad(d, usuarioId) {
  if (!d.cliente_id && !d.oportunidad_id) throw new Error('Falta el cliente o la oportunidad.');
  if (!String(d.descripcion ?? '').trim()) throw new Error('Falta la descripción.');
  return tx(async (db) => {
    let clienteId = d.cliente_id ? Number(d.cliente_id) : null;
    if (!clienteId && d.oportunidad_id) clienteId = (await db.query('SELECT cliente_id FROM oportunidades WHERE id = $1', [d.oportunidad_id])).rows[0]?.cliente_id ?? null;
    const { rows } = await db.query(`INSERT INTO actividades (cliente_id, oportunidad_id, tipo, fecha, descripcion, responsable_id, hecha, fuente)
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'manual') RETURNING id`,
    [clienteId, d.oportunidad_id ? Number(d.oportunidad_id) : null, d.tipo || 'nota', d.fecha || new Date().toISOString().slice(0, 10), String(d.descripcion).trim(), usuarioId, d.hecha !== false]);
    await audit(db, { usuarioId, entidad: 'actividad', entidadId: rows[0].id, accion: 'crear', despues: d });
    if (d.proximo_seguimiento && clienteId) {
      await db.query('UPDATE clientes SET proximo_seguimiento = $2, actualizado_en = now() WHERE id = $1', [clienteId, d.proximo_seguimiento]);
      await audit(db, { usuarioId, entidad: 'cliente', entidadId: clienteId, accion: 'editar', despues: { proximo_seguimiento: d.proximo_seguimiento } });
    }
    if (d.siguiente_paso !== undefined && d.oportunidad_id) {
      await db.query('UPDATE oportunidades SET siguiente_paso = $2, fecha_siguiente_paso = $3, actualizado_en = now() WHERE id = $1', [d.oportunidad_id, d.siguiente_paso || null, d.fecha_siguiente_paso || null]);
    }
    return { id: Number(rows[0].id) };
  });
}

// Lo que propone el sistema al ganar: contrato con los datos de la oportunidad y un proyecto con su nombre.
export async function propuestaDeCierre(oportunidadId) {
  const d = await oportunidadDetalle(oportunidadId);
  if (!d) throw new Error('No existe la oportunidad.');
  const o = d.oportunidad;
  const ultima = d.propuestas.find((p) => p.estado === 'aceptada') ?? d.propuestas[0] ?? null;
  return {
    contrato: { nombre: o.nombre, tipo: o.tipo === 'recurrente' ? 'mensual' : 'cerrado', monto: ultima?.monto ?? o.monto_estimado, fecha_inicio: new Date().toISOString().slice(0, 10), fecha_fin: null, propuesta_id: ultima?.id ?? null },
    proyecto: { nombre: o.nombre, linea_negocio_id: o.linea_negocio_id },
    yaTiene: { contratos: d.contratos.length, proyectos: d.proyectos.length },
  };
}

// Confirmado por la persona: marca Ganada y crea contrato + proyecto ligados (lo que pida).
export async function ganarOportunidad(oportunidadId, d, usuarioId) {
  return tx(async (db) => {
    const o = (await db.query('SELECT * FROM oportunidades WHERE id = $1 FOR UPDATE', [oportunidadId])).rows[0];
    if (!o) throw new Error('No existe la oportunidad.');
    if (o.etapa_id !== 'ganada') {
      await db.query("UPDATE oportunidades SET etapa_id = 'ganada', actualizado_en = now() WHERE id = $1", [oportunidadId]);
      await audit(db, { usuarioId, entidad: 'oportunidad', entidadId: oportunidadId, accion: 'editar', antes: { etapa_id: o.etapa_id }, despues: { etapa_id: 'ganada' } });
    }
    let contrato = null; let proyecto = null;
    if (d.crearContrato) {
      const codigo = await nextCode(db, 'CTR');
      const monto = cents(d.contrato?.monto);
      const mensual = d.contrato?.tipo === 'mensual';
      const { rows } = await db.query(`INSERT INTO contratos (codigo, cliente_id, oportunidad_id, propuesta_id, nombre, tipo, monto_mensual, monto_total, moneda, fecha_inicio, fecha_fin, estado)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'USD', $9, $10, 'activo') RETURNING id`,
      [codigo, o.cliente_id, oportunidadId, d.contrato?.propuesta_id || null, d.contrato?.nombre || o.nombre, d.contrato?.tipo || 'cerrado', mensual ? monto : null, mensual ? null : monto, d.contrato?.fecha_inicio || null, d.contrato?.fecha_fin || null]);
      contrato = { id: Number(rows[0].id), codigo };
      await audit(db, { usuarioId, entidad: 'contrato', entidadId: contrato.id, accion: 'crear', despues: { codigo, oportunidad: o.codigo, ...d.contrato } });
    }
    if (d.crearProyecto) {
      const codigo = await nextCode(db, 'PRY');
      const { rows } = await db.query(`INSERT INTO proyectos (codigo, cliente_id, nombre, linea_negocio_id, estado, fecha_inicio, oportunidad_id, contrato_id, presupuesto_ingreso, fuente, creado_por)
        VALUES ($1, $2, $3, $4, 'por_empezar', $5, $6, $7, $8, 'manual', $9) RETURNING id`,
      [codigo, o.cliente_id, d.proyecto?.nombre || o.nombre, d.proyecto?.linea_negocio_id || o.linea_negocio_id, d.contrato?.fecha_inicio || null, oportunidadId, contrato?.id ?? null, cents(d.contrato?.monto), usuarioId]);
      proyecto = { id: Number(rows[0].id), codigo };
      await audit(db, { usuarioId, entidad: 'proyecto', entidadId: proyecto.id, accion: 'crear', despues: { codigo, oportunidad: o.codigo, contrato: contrato?.codigo ?? null } });
    }
    if (o.cliente_id) await db.query("UPDATE clientes SET estado = 'activo', actualizado_en = now() WHERE id = $1 AND estado = 'prospecto'", [o.cliente_id]);
    return { contrato, proyecto };
  });
}

export async function contratosLista() {
  const { rows } = await query(`SELECT k.*, c.nombre AS cliente, o.codigo AS oportunidad,
      (SELECT string_agg(p.codigo || ' ' || p.nombre, ', ') FROM proyectos p WHERE p.contrato_id = k.id) AS proyectos
    FROM contratos k LEFT JOIN clientes c ON c.id = k.cliente_id LEFT JOIN oportunidades o ON o.id = k.oportunidad_id
    ORDER BY (k.estado = 'activo') DESC, k.fecha_inicio DESC NULLS LAST`);
  return rows.map((r) => ({ ...r, monto_mensual: r.monto_mensual == null ? null : n(r.monto_mensual), monto_total: r.monto_total == null ? null : n(r.monto_total) }));
}

export async function actualizarContrato(id, d, usuarioId) {
  const campos = ['estado', 'fecha_fin', 'notas'];
  const datos = Object.fromEntries(Object.entries(d ?? {}).filter(([k]) => campos.includes(k)).map(([k, v]) => [k, v === '' ? null : v]));
  if (!Object.keys(datos).length) return null;
  return tx(async (db) => {
    const antes = (await db.query('SELECT * FROM contratos WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!antes) throw new Error('No existe el contrato.');
    const keys = Object.keys(datos);
    await db.query(`UPDATE contratos SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, actualizado_en = now() WHERE id = $1`, [id, ...keys.map((k) => datos[k])]);
    await audit(db, { usuarioId, entidad: 'contrato', entidadId: id, accion: 'editar', antes: Object.fromEntries(keys.map((k) => [k, antes[k]])), despues: datos });
    return datos;
  });
}

// Forecast: oportunidades abiertas agrupadas por mes de cierre estimado (sin fecha → «Sin fecha»).
export async function forecast() {
  const { rows } = await query(`SELECT coalesce(to_char(o.fecha_cierre_estimada, 'YYYY-MM'), 'sin_fecha') AS mes, count(*) AS n,
      coalesce(sum(o.monto_estimado), 0) AS total, coalesce(sum(o.monto_estimado * coalesce(o.probabilidad, e.probabilidad) / 100.0), 0) AS ponderado
    FROM oportunidades o JOIN etapas e ON e.id = o.etapa_id WHERE NOT e.cerrada GROUP BY 1 ORDER BY 1`);
  return rows.map((r) => ({ mes: r.mes, n: n(r.n), total: n(r.total), ponderado: Math.round(n(r.ponderado)) }));
}

// Actividades: seguimientos pendientes (próximo seguimiento de clientes y siguientes pasos de oportunidades) y las últimas hechas.
export async function agendaComercial() {
  const seguimientos = (await query(`SELECT id, nombre, estado, estado_prospeccion, proximo_seguimiento, (proximo_seguimiento - current_date) AS dias
    FROM clientes WHERE proximo_seguimiento IS NOT NULL AND estado IN ('prospecto', 'activo', 'pausado') ORDER BY proximo_seguimiento`)).rows;
  const pasos = (await query(`SELECT o.id, o.nombre, o.siguiente_paso, o.fecha_siguiente_paso, c.nombre AS cliente, (o.fecha_siguiente_paso - current_date) AS dias
    FROM oportunidades o JOIN etapas e ON e.id = o.etapa_id LEFT JOIN clientes c ON c.id = o.cliente_id
    WHERE NOT e.cerrada ORDER BY o.fecha_siguiente_paso NULLS FIRST`)).rows;
  const recientes = (await query(`SELECT a.*, c.nombre AS cliente, u.nombre AS responsable FROM actividades a LEFT JOIN clientes c ON c.id = a.cliente_id
    LEFT JOIN usuarios u ON u.id = a.responsable_id ORDER BY a.fecha DESC, a.id DESC LIMIT 25`)).rows;
  return { seguimientos: seguimientos.map((s) => ({ ...s, dias: n(s.dias) })), pasos: pasos.map((p) => ({ ...p, dias: p.dias == null ? null : n(p.dias) })), recientes };
}

export async function clientesParaSelect() {
  return (await query("SELECT id, nombre, estado FROM clientes ORDER BY (estado = 'inactivo'), nombre")).rows.map((c) => ({ ...c, id: Number(c.id) }));
}
