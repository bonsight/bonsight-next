import { query, tx, audit } from './db.js';

// Lecturas para las pantallas. Regla 2 del spec: solo lo CLASIFICADO (categoria_id) entra en los
// indicadores; lo que solo tiene sugerencia vive en la bandeja «Por clasificar».

const n = (v) => Number(v ?? 0);

export async function categorias() {
  return (await query('SELECT * FROM categorias ORDER BY orden')).rows;
}

export async function mesesConDatos() {
  return (await query(`SELECT DISTINCT mes_referencia AS mes FROM movimientos UNION SELECT DISTINCT to_char(fecha_emision, 'YYYY-MM') FROM facturas ORDER BY 1 DESC`)).rows.map((r) => r.mes);
}

export async function resumenMes(mes) {
  const fact = (await query(`SELECT coalesce(sum(monto_usd), 0) AS total, count(*) AS n, count(DISTINCT cliente_id) AS clientes
    FROM facturas WHERE to_char(fecha_emision, 'YYYY-MM') = $1 AND estado <> 'anulada'`, [mes])).rows[0];
  const egr = (await query(`SELECT c.id, c.nombre, coalesce(sum(CASE WHEN m.tipo = 'egreso' THEN m.monto_usd ELSE -m.monto_usd END), 0) AS total
    FROM movimientos m JOIN categorias c ON c.id = m.categoria_id
    WHERE m.mes_referencia = $1 AND c.cuenta_en_resultado AND c.tipo IN ('egreso', 'neutro') AND m.fuente <> 'wave'
    GROUP BY c.id, c.nombre, c.orden ORDER BY c.orden`, [mes])).rows.map((r) => ({ ...r, total: n(r.total) })).filter((r) => r.total !== 0);
  const cobros = (await query(`SELECT coalesce(sum(monto_usd), 0) AS total FROM movimientos WHERE mes_referencia = $1 AND tipo = 'ingreso' AND estado = 'cobrado' AND (categoria_id = 'servicio' OR fuente = 'wave')`, [mes])).rows[0];
  const pendientes = (await query(`SELECT count(*) AS n, coalesce(sum(monto_usd), 0) AS total FROM movimientos WHERE mes_referencia = $1 AND categoria_id IS NULL AND fuente = 'banco'`, [mes])).rows[0];
  const ingresos = n(fact.total);
  const egresos = egr.reduce((s, r) => s + r.total, 0);
  const costoDirecto = egr.find((r) => r.id === 'costo_directo')?.total ?? 0;
  return {
    mes, ingresos, facturas: n(fact.n), clientes: n(fact.clientes), cobros: n(cobros.total),
    egresos, egresosPorCategoria: egr, resultado: ingresos - egresos,
    margenServicios: ingresos ? (ingresos - costoDirecto) / ingresos : null,
    margenNeto: ingresos ? (ingresos - egresos) / ingresos : null,
    porClasificar: { n: n(pendientes.n), total: n(pendientes.total) },
  };
}

export async function cuentasPorCobrar() {
  return (await query(`SELECT f.id, f.numero, f.fecha_emision, f.fecha_vencimiento, f.moneda, f.monto, f.monto_usd, c.nombre AS cliente,
      f.monto - coalesce((SELECT sum(mf.monto) FROM movimiento_facturas mf WHERE mf.factura_id = f.id), 0) AS saldo,
      (current_date - coalesce(f.fecha_vencimiento, f.fecha_emision)) AS dias
    FROM facturas f LEFT JOIN clientes c ON c.id = f.cliente_id
    WHERE f.estado IN ('emitida', 'cobrada_parcial') ORDER BY f.fecha_vencimiento`)).rows.map((r) => ({ ...r, saldo: n(r.saldo), dias: n(r.dias) }));
}

export async function cuentasBancarias() {
  return (await query("SELECT id, nombre, de_bonsight FROM cuentas WHERE tipo = 'banco' ORDER BY de_bonsight DESC, nombre")).rows;
}

export async function ultimasImportaciones() {
  return (await query(`SELECT i.tipo, i.archivo, i.nuevas, i.duplicadas, i.creado_en, c.nombre AS cuenta
    FROM importaciones i LEFT JOIN cuentas c ON c.id = i.cuenta_id ORDER BY i.creado_en DESC LIMIT 6`)).rows;
}

// Libro de movimientos de un mes (lo de Wave aparece como cobro; lo del banco con su categoría o
// su sugerencia).
export async function movimientosMes(mes) {
  const { rows } = await query(`SELECT m.id, m.codigo, m.fecha_movimiento AS fecha, m.tipo, m.monto_usd, m.moneda, m.monto, m.descripcion, m.estado, m.colaborador_id,
      m.conciliado, m.fuente, m.parte_relacionada, m.categoria_id, m.categoria_sugerida, cat.nombre AS categoria, sug.nombre AS sugerida,
      coalesce(co.nombre, l.proveedor, cl.nombre, m.tercero) AS tercero, cu.nombre AS cuenta
    FROM movimientos m
    LEFT JOIN categorias cat ON cat.id = m.categoria_id LEFT JOIN categorias sug ON sug.id = m.categoria_sugerida
    LEFT JOIN colaboradores co ON co.id = m.colaborador_id LEFT JOIN licencias l ON l.id = m.licencia_id
    LEFT JOIN clientes cl ON cl.id = m.cliente_id LEFT JOIN cuentas cu ON cu.id = m.cuenta_id
    WHERE m.mes_referencia = $1 ORDER BY m.fecha_movimiento DESC, m.id DESC`, [mes]);
  return rows.map((r) => ({ ...r, monto_usd: n(r.monto_usd), monto: n(r.monto) }));
}

export async function facturasLista() {
  const { rows } = await query(`SELECT f.id, f.numero, f.fecha_emision, f.fecha_vencimiento, f.moneda, f.monto, f.monto_usd, f.estado, f.archivo_url, f.items,
      c.nombre AS cliente, f.monto - coalesce((SELECT sum(mf.monto) FROM movimiento_facturas mf WHERE mf.factura_id = f.id), 0) AS saldo
    FROM facturas f LEFT JOIN clientes c ON c.id = f.cliente_id ORDER BY f.fecha_emision DESC, f.numero DESC`);
  return rows.map((r) => ({ ...r, monto: n(r.monto), monto_usd: n(r.monto_usd), saldo: n(r.saldo) }));
}

export async function cajaActual() {
  const { rows } = await query(`SELECT c.nombre, c.saldo_inicial + coalesce(sum(b.monto), 0) AS saldo,
      (SELECT max(fecha) FROM banco_lineas WHERE cuenta_id = c.id) AS al
    FROM cuentas c LEFT JOIN banco_lineas b ON b.cuenta_id = c.id
    WHERE c.de_bonsight AND c.tipo = 'banco' GROUP BY c.id ORDER BY c.nombre`);
  return rows.map((r) => ({ ...r, saldo: n(r.saldo) }));
}

// Bandeja «Por clasificar»: movimientos del banco sin categoría confirmada, agrupados por sugerencia.
export async function porClasificar() {
  const { rows } = await query(`SELECT m.id, m.codigo, m.fecha_movimiento AS fecha, m.tipo, m.monto_usd, m.descripcion, m.tercero, m.notas,
      m.categoria_sugerida, m.parte_relacionada, cu.nombre AS cuenta, cu.de_bonsight, l.proveedor AS licencia, co.nombre AS colaborador, cl.nombre AS cliente
    FROM movimientos m
    LEFT JOIN cuentas cu ON cu.id = m.cuenta_id LEFT JOIN licencias l ON l.id = m.licencia_id
    LEFT JOIN colaboradores co ON co.id = m.colaborador_id LEFT JOIN clientes cl ON cl.id = m.cliente_id
    WHERE m.categoria_id IS NULL AND m.fuente <> 'wave'
    ORDER BY m.fecha_movimiento DESC, m.id DESC`);
  return rows.map((r) => ({ ...r, monto_usd: n(r.monto_usd) }));
}

// Confirma (o cambia) la categoría de varios movimientos. Respeta períodos cerrados (regla 6).
export async function clasificar({ ids, categoriaId = null, usarSugerida = false, usuarioId }) {
  const limpios = [...new Set((ids ?? []).map(Number).filter(Number.isInteger))];
  if (!limpios.length) return { actualizados: 0, bloqueados: 0 };
  return tx(async (db) => {
    const cerrados = new Set((await db.query("SELECT mes FROM periodos WHERE estado = 'cerrado'")).rows.map((r) => r.mes));
    const { rows } = await db.query('SELECT id, mes_referencia, categoria_id, categoria_sugerida FROM movimientos WHERE id = ANY($1) FOR UPDATE', [limpios]);
    let actualizados = 0; let bloqueados = 0;
    for (const m of rows) {
      if (cerrados.has(m.mes_referencia)) { bloqueados++; continue; }
      const nueva = usarSugerida ? m.categoria_sugerida : categoriaId;
      if (!nueva || nueva === m.categoria_id) continue;
      await db.query('UPDATE movimientos SET categoria_id = $2, actualizado_en = now() WHERE id = $1', [m.id, nueva]);
      await audit(db, { usuarioId, entidad: 'movimiento', entidadId: m.id, accion: 'clasificar', antes: { categoria_id: m.categoria_id }, despues: { categoria_id: nueva } });
      actualizados++;
    }
    return { actualizados, bloqueados };
  });
}

// Estructura de costos: equivalente mensual por licencia. Fijo: costo / frecuencia. Variable o por
// uso: promedio de los últimos 3 meses de sus movimientos (clasificados o sugeridos); si no hay,
// el costo de referencia.
export async function licenciasConCosto() {
  const { rows } = await query(`SELECT l.*, cu.nombre AS cuenta, cu.de_bonsight,
      (SELECT coalesce(sum(m.monto_usd), 0) FROM movimientos m WHERE m.licencia_id = l.id AND m.tipo = 'egreso'
         AND m.fecha_movimiento >= date_trunc('month', current_date) - interval '3 months' AND m.fecha_movimiento < date_trunc('month', current_date)) AS ult3,
      (SELECT max(m.fecha_movimiento) FROM movimientos m WHERE m.licencia_id = l.id) AS ultimo_cobro
    FROM licencias l LEFT JOIN cuentas cu ON cu.id = l.cuenta_id
    ORDER BY (l.estado = 'cancelada'), l.proveedor, l.servicio`);
  return rows.map((l) => {
    let mensual = 0;
    if (l.estado === 'cancelada' || l.tipo_costo === 'gratis') mensual = 0;
    else if (l.tipo_costo === 'variable' || l.frecuencia_meses === 0) mensual = n(l.ult3) ? Math.round(n(l.ult3) / 3) : n(l.costo);
    else mensual = Math.round(n(l.costo) / Math.max(1, l.frecuencia_meses));
    return { ...l, mensual };
  });
}

// Calendario de obligaciones de la LLC con días restantes y provisión mensual (anual ÷ 12).
export async function obligaciones() {
  const { rows } = await query(`SELECT *, (fecha_limite - current_date) AS dias FROM obligaciones ORDER BY (estado IN ('presentada', 'pagada')), fecha_limite`);
  return rows.map((o) => ({
    ...o, dias: n(o.dias), monto_estimado: o.monto_estimado == null ? null : n(o.monto_estimado),
    provision: o.frecuencia === 'anual' && o.monto_estimado ? Math.round(n(o.monto_estimado) / 12) : 0,
  }));
}

// ── Dirección ───────────────────────────────────────────────────────────
// Rentabilidad por cliente en un rango: facturado (emitido en el rango) − costos directos repartidos
// a proyectos de ese cliente (pagados en el rango, solo repartos confirmados).
export async function rentabilidadClientes(desde, hasta) {
  const { rows } = await query(`WITH ing AS (
      SELECT f.cliente_id, sum(f.monto_usd) AS ingresos FROM facturas f
      WHERE f.estado <> 'anulada' AND f.fecha_emision BETWEEN $1 AND $2 GROUP BY f.cliente_id),
    cos AS (
      SELECT p.cliente_id, sum(mp.monto) AS costos FROM movimiento_proyectos mp
      JOIN movimientos m ON m.id = mp.movimiento_id JOIN proyectos p ON p.id = mp.proyecto_id
      WHERE mp.confirmado AND m.categoria_id = 'costo_directo' AND m.fecha_movimiento BETWEEN $1 AND $2 GROUP BY p.cliente_id),
    sin AS (
      SELECT coalesce(sum(m.monto_usd), 0) AS sin_repartir FROM movimientos m
      WHERE m.categoria_id = 'costo_directo' AND m.fecha_movimiento BETWEEN $1 AND $2
        AND NOT EXISTS (SELECT 1 FROM movimiento_proyectos mp WHERE mp.movimiento_id = m.id AND mp.confirmado))
    SELECT c.id, c.nombre, coalesce(ln.nombre, 'Sin línea') AS linea, coalesce(ing.ingresos, 0) AS ingresos, coalesce(cos.costos, 0) AS costos,
      (SELECT sin_repartir FROM sin) AS sin_repartir
    FROM clientes c LEFT JOIN ing ON ing.cliente_id = c.id LEFT JOIN cos ON cos.cliente_id = c.id LEFT JOIN lineas_negocio ln ON ln.id = c.linea_negocio_id
    WHERE coalesce(ing.ingresos, 0) <> 0 OR coalesce(cos.costos, 0) <> 0
    ORDER BY coalesce(ing.ingresos, 0) DESC`, [desde, hasta]);
  const filas = rows.map((r) => ({ id: Number(r.id), nombre: r.nombre, linea: r.linea, ingresos: n(r.ingresos), costos: n(r.costos), contribucion: n(r.ingresos) - n(r.costos) }));
  const lineas = Object.values(filas.reduce((m, f) => {
    const l = (m[f.linea] ??= { linea: f.linea, ingresos: 0, costos: 0, clientes: 0 });
    l.ingresos += f.ingresos; l.costos += f.costos; l.clientes++;
    return m;
  }, {})).map((l) => ({ ...l, contribucion: l.ingresos - l.costos })).sort((a, b) => b.ingresos - a.ingresos);
  return { filas, lineas, sinRepartir: n(rows[0]?.sin_repartir) };
}

// Egresos operativos promedio de los últimos 3 meses completos (sin «personal» ni transferencias).
export async function egresoOperativoPromedio() {
  const { rows } = await query(`SELECT coalesce(sum(CASE WHEN m.tipo = 'egreso' THEN m.monto_usd ELSE -m.monto_usd END), 0) / 3.0 AS prom
    FROM movimientos m JOIN categorias c ON c.id = m.categoria_id
    WHERE c.cuenta_en_resultado AND c.tipo IN ('egreso', 'neutro') AND c.id <> 'personal' AND m.fuente <> 'wave'
      AND m.fecha_movimiento >= date_trunc('month', current_date) - interval '3 months' AND m.fecha_movimiento < date_trunc('month', current_date)`);
  return Math.round(n(rows[0].prom));
}

// Proyección de caja a 90 días: caja de hoy + cobros esperados − compromisos conocidos. El costo del
// equipo no está registrado como compromiso: se estima con el promedio de los últimos 3 meses.
export async function cajaProyectada(dias = 90) {
  const caja = (await cajaActual()).reduce((s, x) => s + x.saldo, 0);
  const cobros = (await cuentasPorCobrar()).reduce((s, f) => s + Math.round(f.saldo * (Number(f.monto_usd) / Math.max(1, Number(f.monto)))), 0); // saldo llevado a USD
  const lic = (await licenciasConCosto()).filter((l) => l.estado === 'activa' && l.tipo_costo !== 'gratis' && l.cuenta && l.de_bonsight !== false);
  const licencias = lic.reduce((s, l) => s + (l.frecuencia_meses <= 1 ? l.mensual * Math.round(dias / 30) : 0), 0);
  const renovaciones = (await licenciasConCosto()).filter((l) => l.estado === 'activa' && l.frecuencia_meses > 1 && l.proxima_renovacion && new Date(l.proxima_renovacion) <= new Date(Date.now() + dias * 86400000))
    .reduce((s, l) => s + n(l.costo), 0);
  const obl = (await obligaciones()).filter((o) => !['presentada', 'pagada'].includes(o.estado) && o.dias >= 0 && o.dias <= dias && o.monto_estimado).reduce((s, o) => s + o.monto_estimado, 0);
  const pendientes = n((await query("SELECT coalesce(sum(monto_usd), 0) AS t FROM movimientos WHERE tipo = 'egreso' AND estado = 'pendiente'")).rows[0].t);
  const equipo = n((await query(`SELECT coalesce(sum(monto_usd), 0) / 3.0 AS prom FROM movimientos WHERE categoria_id = 'costo_directo'
      AND fecha_movimiento >= date_trunc('month', current_date) - interval '3 months' AND fecha_movimiento < date_trunc('month', current_date)`)).rows[0].prom) * Math.round(dias / 30);
  const proyectada = caja + cobros - licencias - renovaciones - obl - pendientes - equipo;
  // Escenario con facturación recurrente: promedio facturado de los últimos 3 meses completos.
  const recurrente = n((await query(`SELECT coalesce(sum(monto_usd), 0) / 3.0 AS prom FROM facturas WHERE estado <> 'anulada'
      AND fecha_emision >= date_trunc('month', current_date) - interval '3 months' AND fecha_emision < date_trunc('month', current_date)`)).rows[0].prom) * Math.round(dias / 30);
  return { dias, caja, cobros, licencias, renovaciones, obligaciones: obl, pendientes, equipo: Math.round(equipo), proyectada: Math.round(proyectada),
    recurrente: Math.round(recurrente), conRecurrente: Math.round(proyectada + recurrente) };
}

// ── Comercial ───────────────────────────────────────────────────────────
export async function etapas() {
  return (await query('SELECT * FROM etapas ORDER BY orden')).rows;
}

export async function oportunidadesLista() {
  const { rows } = await query(`SELECT o.*, e.nombre AS etapa, e.cerrada, coalesce(o.probabilidad, e.probabilidad) AS prob, c.nombre AS cliente, ln.nombre AS linea,
      (SELECT count(*) FROM adjuntos a WHERE a.entidad = 'oportunidad' AND a.entidad_id = o.id) AS adjuntos
    FROM oportunidades o JOIN etapas e ON e.id = o.etapa_id LEFT JOIN clientes c ON c.id = o.cliente_id LEFT JOIN lineas_negocio ln ON ln.id = o.linea_negocio_id
    ORDER BY e.orden, o.fecha_creacion DESC NULLS LAST`);
  return rows.map((r) => ({ ...r, monto_estimado: r.monto_estimado == null ? null : n(r.monto_estimado), prob: n(r.prob), adjuntos: n(r.adjuntos) }));
}

export async function oportunidadAdjuntos(id) {
  return (await query("SELECT * FROM adjuntos WHERE entidad = 'oportunidad' AND entidad_id = $1 ORDER BY campo, id", [id])).rows;
}

export async function bibliotecaLista() {
  return (await query('SELECT * FROM biblioteca ORDER BY vigente DESC, titulo')).rows;
}

const CAMPOS_OPO = ['etapa_id', 'siguiente_paso', 'fecha_siguiente_paso', 'monto_estimado', 'fecha_cierre_estimada', 'motivo_perdida', 'linea_negocio_id'];
export async function actualizarOportunidad(id, cambios, usuarioId) {
  const datos = Object.fromEntries(Object.entries(cambios ?? {}).filter(([k]) => CAMPOS_OPO.includes(k)).map(([k, v]) => [k, v === '' ? null : v]));
  if (!Object.keys(datos).length) return null;
  return tx(async (db) => {
    const antes = (await db.query('SELECT * FROM oportunidades WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!antes) throw new Error('No existe la oportunidad.');
    const keys = Object.keys(datos);
    await db.query(`UPDATE oportunidades SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, actualizado_en = now() WHERE id = $1`, [id, ...keys.map((k) => datos[k])]);
    await audit(db, { usuarioId, entidad: 'oportunidad', entidadId: id, accion: 'editar', antes: Object.fromEntries(keys.map((k) => [k, antes[k]])), despues: datos });
    return datos;
  });
}

// ── Operaciones ─────────────────────────────────────────────────────────
// Margen por proyecto: facturas ligadas al proyecto − costos directos ligados (confirmados).
export async function proyectosLista() {
  const { rows } = await query(`SELECT p.*, c.nombre AS cliente,
      (SELECT string_agg(DISTINCT co.nombre, ', ') FROM asignaciones a JOIN colaboradores co ON co.id = a.colaborador_id WHERE a.proyecto_id = p.id) AS equipo,
      (SELECT count(*) FROM repositorio r WHERE r.proyecto_id = p.id) AS documentos,
      (SELECT coalesce(sum(round(fp.monto * f.tipo_cambio)), 0) FROM factura_proyectos fp JOIN facturas f ON f.id = fp.factura_id
         WHERE fp.proyecto_id = p.id AND fp.confirmado AND f.estado <> 'anulada') AS ingresos,
      (SELECT coalesce(sum(mp.monto), 0) FROM movimiento_proyectos mp JOIN movimientos m ON m.id = mp.movimiento_id
         WHERE mp.proyecto_id = p.id AND mp.confirmado AND m.categoria_id = 'costo_directo') AS costos
    FROM proyectos p LEFT JOIN clientes c ON c.id = p.cliente_id
    ORDER BY CASE p.estado WHEN 'activo' THEN 0 WHEN 'por_empezar' THEN 1 ELSE 2 END, p.fecha_inicio DESC NULLS FIRST, p.nombre`);
  return rows.map((r) => ({ ...r, documentos: n(r.documentos), ingresos: n(r.ingresos), costos: n(r.costos) }));
}

export async function proyectoDetalle(id) {
  const p = (await query('SELECT p.*, c.nombre AS cliente FROM proyectos p LEFT JOIN clientes c ON c.id = p.cliente_id WHERE p.id = $1', [id])).rows[0];
  if (!p) return null;
  const equipo = (await query(`SELECT a.*, co.nombre, co.modalidad FROM asignaciones a JOIN colaboradores co ON co.id = a.colaborador_id WHERE a.proyecto_id = $1 ORDER BY co.nombre`, [id])).rows;
  const repo = (await query('SELECT * FROM repositorio WHERE proyecto_id = $1 ORDER BY fecha DESC NULLS LAST, id', [id])).rows;
  const oportunidad = p.oportunidad_id ? (await query('SELECT codigo, nombre FROM oportunidades WHERE id = $1', [p.oportunidad_id])).rows[0] : null;
  return { proyecto: p, equipo, repo, oportunidad };
}

export async function colaboradoresLista() {
  const { rows } = await query(`SELECT co.id, co.nombre, co.rol, co.modalidad, co.pais, co.email_corporativo, co.activo, co.tarifa_mensual, co.moneda,
      co.sensibles_ultimos4, (co.sensibles_cifrado IS NOT NULL) AS tiene_sensibles, co.fuente,
      (SELECT string_agg(ar.nombre, ', ' ORDER BY ar.nombre) FROM colaborador_areas ca JOIN areas ar ON ar.id = ca.area_id WHERE ca.colaborador_id = co.id) AS areas,
      (SELECT count(DISTINCT a.proyecto_id) FROM asignaciones a JOIN proyectos p ON p.id = a.proyecto_id WHERE a.colaborador_id = co.id AND p.estado = 'activo') AS proyectos_activos,
      (SELECT coalesce(sum(m.monto_usd), 0) FROM movimientos m WHERE m.colaborador_id = co.id AND m.categoria_id = 'costo_directo' AND m.fecha_movimiento >= current_date - interval '90 days') AS pagado_90d
    FROM colaboradores co ORDER BY co.activo DESC, co.nombre`);
  return rows.map((r) => ({ ...r, proyectos_activos: n(r.proyectos_activos), pagado_90d: n(r.pagado_90d) }));
}

export async function areasLista() {
  return (await query(`SELECT ar.*, (SELECT string_agg(co.nombre, ', ' ORDER BY co.nombre) FROM colaborador_areas ca JOIN colaboradores co ON co.id = ca.colaborador_id WHERE ca.area_id = ar.id AND co.activo) AS integrantes
    FROM areas ar ORDER BY ar.nombre`)).rows;
}

// ── Clientes ────────────────────────────────────────────────────────────
export async function clientesLista() {
  const { rows } = await query(`SELECT c.id, c.codigo, c.nombre, c.razon_social, c.pais, c.estado, c.grupo, ln.nombre AS linea,
      coalesce(sum(f.monto_usd), 0) AS facturado, count(f.id) AS facturas, max(f.fecha_emision) AS ultima
    FROM clientes c LEFT JOIN facturas f ON f.cliente_id = c.id AND f.estado <> 'anulada' LEFT JOIN lineas_negocio ln ON ln.id = c.linea_negocio_id
    GROUP BY c.id, ln.nombre ORDER BY max(f.fecha_emision) DESC NULLS LAST, c.nombre`);
  const saldos = new Map();
  for (const f of await cuentasPorCobrar()) saldos.set(f.cliente, (saldos.get(f.cliente) ?? 0) + f.saldo);
  return rows.map((r) => ({ ...r, facturado: n(r.facturado), facturas: n(r.facturas), saldo: saldos.get(r.nombre) ?? 0 }));
}

export async function clienteDetalle(id) {
  const c = (await query('SELECT c.*, ln.nombre AS linea FROM clientes c LEFT JOIN lineas_negocio ln ON ln.id = c.linea_negocio_id WHERE c.id = $1', [id])).rows[0];
  if (!c) return null;
  const facturas = (await query(`SELECT f.*, f.monto - coalesce((SELECT sum(mf.monto) FROM movimiento_facturas mf WHERE mf.factura_id = f.id), 0) AS saldo
    FROM facturas f WHERE f.cliente_id = $1 ORDER BY f.fecha_emision DESC`, [id])).rows.map((f) => ({ ...f, monto: n(f.monto), monto_usd: n(f.monto_usd), saldo: n(f.saldo) }));
  const cobros = (await query(`SELECT m.codigo, m.fecha_movimiento AS fecha, m.monto_usd, m.conciliado, m.descripcion
    FROM movimientos m WHERE m.cliente_id = $1 AND m.tipo = 'ingreso' ORDER BY m.fecha_movimiento DESC`, [id])).rows.map((m) => ({ ...m, monto_usd: n(m.monto_usd) }));
  const involucrados = (await query('SELECT * FROM involucrados WHERE cliente_id = $1 ORDER BY nombre', [id])).rows;
  const lineas = (await query('SELECT * FROM lineas_negocio ORDER BY nombre')).rows;
  return { cliente: c, facturas, cobros, involucrados, lineas };
}

const CAMPOS_CLIENTE = ['nombre', 'pais', 'industria', 'linea_negocio_id', 'estado', 'grupo', 'notas'];
export async function actualizarCliente(id, cambios, usuarioId) {
  const datos = Object.fromEntries(Object.entries(cambios ?? {}).filter(([k]) => CAMPOS_CLIENTE.includes(k)).map(([k, v]) => [k, v === '' ? null : v]));
  if (!Object.keys(datos).length) return null;
  if (datos.nombre === null) throw new Error('El nombre no puede quedar vacío.');
  return tx(async (db) => {
    const antes = (await db.query('SELECT * FROM clientes WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!antes) throw new Error('No existe el cliente.');
    const keys = Object.keys(datos);
    await db.query(`UPDATE clientes SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, actualizado_en = now() WHERE id = $1`, [id, ...keys.map((k) => datos[k])]);
    await audit(db, { usuarioId, entidad: 'cliente', entidadId: id, accion: 'editar', antes: Object.fromEntries(keys.map((k) => [k, antes[k]])), despues: datos });
    return datos;
  });
}
