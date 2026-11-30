import { query, tx, audit } from './db.js';

// Reparto de facturas entre proyectos. Sugerencia: cada línea de la factura cuyo texto nombra un
// proyecto (por nombre o alias) va a ese proyecto. Las facturas con reparto confirmado no se tocan.
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Alias iniciales (Rafa, 2026-11-28: «Area TI» = Infraestructura TI; «El Dorado» = SESUVECA El Dorado).
const ALIAS = { 'Infraestructura TI': ['area ti'], 'SESUVECA El Dorado': ['el dorado'], 'Sesuveca Transporte': ['sesuveca transporte', 'transporte'] };

export async function asegurarAlias() {
  for (const [nombre, alias] of Object.entries(ALIAS)) {
    await query("UPDATE proyectos SET alias = $2 WHERE nombre = $1 AND alias = '{}'", [nombre, alias]);
  }
}

function proyectoPara(texto, proyectos) {
  const t = ` ${norm(texto)} `;
  const hits = proyectos.filter((p) => [p.nombre, ...(p.alias ?? [])].some((a) => { const n = norm(a); return n.length > 3 && t.includes(` ${n} `); }));
  // Preferir el match más específico (nombre más largo) si hay varios.
  return hits.sort((a, b) => norm(b.nombre).length - norm(a.nombre).length)[0] ?? null;
}

export async function sugerirRepartos() {
  await asegurarAlias();
  const proyectos = (await query("SELECT id, nombre, alias FROM proyectos WHERE estado <> 'finalizado' OR fuente <> 'notion'")).rows;
  const facturas = (await query(`SELECT f.id, f.items FROM facturas f
    WHERE f.items IS NOT NULL AND NOT EXISTS (SELECT 1 FROM factura_proyectos fp WHERE fp.factura_id = f.id AND fp.confirmado)`)).rows;
  let sugeridas = 0;
  for (const f of facturas) {
    const reparto = new Map();
    for (const it of f.items ?? []) {
      const p = proyectoPara(`${it.producto ?? ''} ${it.descripcion ?? ''}`, proyectos);
      if (p) reparto.set(p.id, (reparto.get(p.id) ?? 0) + it.monto);
    }
    await tx(async (db) => {
      await db.query('DELETE FROM factura_proyectos WHERE factura_id = $1 AND NOT confirmado', [f.id]);
      for (const [pid, monto] of reparto) await db.query('INSERT INTO factura_proyectos (factura_id, proyecto_id, monto, confirmado) VALUES ($1, $2, $3, false)', [f.id, pid, monto]);
    });
    if (reparto.size) sugeridas++;
  }
  return { revisadas: facturas.length, sugeridas };
}

// Guarda el reparto confirmado de una factura. La suma tiene que ser el total de la factura.
export async function guardarReparto(facturaId, partes, usuarioId) {
  return tx(async (db) => {
    const f = (await db.query('SELECT id, numero, monto FROM facturas WHERE id = $1 FOR UPDATE', [facturaId])).rows[0];
    if (!f) throw new Error('No existe la factura.');
    const limpias = (partes ?? []).map((p) => ({ proyecto_id: Number(p.proyecto_id), monto: Math.round(Number(p.monto)) })).filter((p) => p.proyecto_id && p.monto > 0);
    const suma = limpias.reduce((s, p) => s + p.monto, 0);
    if (limpias.length && suma !== Number(f.monto)) throw new Error(`El reparto suma ${(suma / 100).toFixed(2)} y la factura es ${(Number(f.monto) / 100).toFixed(2)}.`);
    const antes = (await db.query('SELECT proyecto_id, monto, confirmado FROM factura_proyectos WHERE factura_id = $1', [facturaId])).rows;
    await db.query('DELETE FROM factura_proyectos WHERE factura_id = $1', [facturaId]);
    for (const p of limpias) await db.query('INSERT INTO factura_proyectos (factura_id, proyecto_id, monto, confirmado) VALUES ($1, $2, $3, true)', [facturaId, p.proyecto_id, p.monto]);
    await audit(db, { usuarioId, entidad: 'factura', entidadId: facturaId, accion: 'editar', antes: { reparto: antes }, despues: { reparto: limpias } });
    return { partes: limpias.length };
  });
}

export async function repartosFacturas() {
  const { rows } = await query(`SELECT fp.factura_id, fp.proyecto_id, fp.monto, fp.confirmado, p.nombre FROM factura_proyectos fp JOIN proyectos p ON p.id = fp.proyecto_id`);
  const m = {};
  for (const r of rows) (m[r.factura_id] ??= []).push({ proyecto_id: Number(r.proyecto_id), nombre: r.nombre, monto: Number(r.monto), confirmado: r.confirmado });
  return m;
}

export async function proyectosParaReparto() {
  return (await query("SELECT id, codigo, nombre, estado FROM proyectos ORDER BY (estado = 'activo') DESC, nombre")).rows.map((p) => ({ ...p, id: Number(p.id) }));
}

// ── Costos (movimientos) ────────────────────────────────────────────────
// El reparto de un costo lo pone la persona (montos en USD); la suma = monto_usd del movimiento.
export async function guardarRepartoMovimiento(movimientoId, partes, usuarioId) {
  return tx(async (db) => {
    const m = (await db.query('SELECT id, monto_usd, mes_referencia FROM movimientos WHERE id = $1 FOR UPDATE', [movimientoId])).rows[0];
    if (!m) throw new Error('No existe el movimiento.');
    const cerrado = (await db.query("SELECT 1 FROM periodos WHERE mes = $1 AND estado = 'cerrado'", [m.mes_referencia])).rows[0];
    if (cerrado) throw new Error('Ese mes está cerrado.');
    const limpias = (partes ?? []).map((p) => ({ proyecto_id: Number(p.proyecto_id), monto: Math.round(Number(p.monto)) })).filter((p) => p.proyecto_id && p.monto > 0);
    const suma = limpias.reduce((s, p) => s + p.monto, 0);
    if (limpias.length && suma !== Number(m.monto_usd)) throw new Error(`El reparto suma ${(suma / 100).toFixed(2)} y el pago es ${(Number(m.monto_usd) / 100).toFixed(2)}.`);
    const antes = (await db.query('SELECT proyecto_id, monto FROM movimiento_proyectos WHERE movimiento_id = $1', [movimientoId])).rows;
    await db.query('DELETE FROM movimiento_proyectos WHERE movimiento_id = $1', [movimientoId]);
    for (const p of limpias) await db.query('INSERT INTO movimiento_proyectos (movimiento_id, proyecto_id, monto, confirmado) VALUES ($1, $2, $3, true)', [movimientoId, p.proyecto_id, p.monto]);
    await audit(db, { usuarioId, entidad: 'movimiento', entidadId: movimientoId, accion: 'editar', antes: { reparto: antes }, despues: { reparto: limpias } });
    return { partes: limpias.length };
  });
}

export async function repartosMovimientos(ids) {
  if (!ids?.length) return {};
  const { rows } = await query(`SELECT mp.movimiento_id, mp.proyecto_id, mp.monto, mp.confirmado, p.nombre FROM movimiento_proyectos mp JOIN proyectos p ON p.id = mp.proyecto_id WHERE mp.movimiento_id = ANY($1)`, [ids]);
  const m = {};
  for (const r of rows) (m[r.movimiento_id] ??= []).push({ proyecto_id: Number(r.proyecto_id), nombre: r.nombre, monto: Number(r.monto), confirmado: r.confirmado });
  return m;
}

// Proyectos activos donde está asignado cada colaborador (para ordenarlos primero en el editor).
export async function proyectosPorColaborador() {
  const { rows } = await query(`SELECT a.colaborador_id, array_agg(DISTINCT a.proyecto_id) AS ps FROM asignaciones a JOIN proyectos p ON p.id = a.proyecto_id
    WHERE p.estado = 'activo' GROUP BY a.colaborador_id`);
  return Object.fromEntries(rows.map((r) => [r.colaborador_id, r.ps.map(Number)]));
}
