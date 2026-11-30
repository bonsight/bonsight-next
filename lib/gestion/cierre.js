import { query, tx, audit } from './db.js';

// Cierre mensual: checklist de 6 pasos y bloqueo del período (regla 6). Los pasos 3, 4 y 5 se
// verifican solos con los datos; 1, 2 y 6 los marca una persona. Dueño previsto de cada paso según
// la tabla de roles del spec (hoy todo lo hace el Founder).
export const PASOS = [
  { id: 1, titulo: 'Facturación del mes completa', detalle: 'Todas las facturas del mes están emitidas en Wave y sincronizadas.', rol: 'Comercial', manual: true },
  { id: 2, titulo: 'Costos del equipo y proyectos al día', detalle: 'Los pagos al equipo y externos del mes están registrados y ligados a su proyecto cuando corresponde.', rol: 'Líder', manual: true },
  { id: 3, titulo: 'Extracto del banco importado', detalle: 'El extracto de la cuenta de Bonsight llega hasta el último día del mes.', rol: 'Contador', manual: false },
  { id: 4, titulo: 'Todo clasificado', detalle: 'No quedan movimientos del mes en «Por clasificar».', rol: 'Contador', manual: false },
  { id: 5, titulo: 'Saldo cuadrado con el banco', detalle: 'El saldo calculado al cierre del mes coincide con el saldo del extracto.', rol: 'Contador', manual: false },
  { id: 6, titulo: 'Revisión y cierre', detalle: 'Revisaste el resultado del mes. Al cerrar, el mes queda bloqueado: las correcciones van como ajuste en el mes abierto.', rol: 'Founder', manual: true },
];

const finDeMes = (mes) => { const [y, m] = mes.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

export async function estadoCierre(mes) {
  const periodo = (await query('SELECT * FROM periodos WHERE mes = $1', [mes])).rows[0] ?? { mes, estado: 'abierto', checklist: {} };
  const fin = finDeMes(mes);
  const cuenta = (await query("SELECT id, saldo_inicial FROM cuentas WHERE de_bonsight AND tipo = 'banco' ORDER BY id LIMIT 1")).rows[0];
  const ultima = cuenta ? (await query('SELECT max(fecha) AS f FROM banco_lineas WHERE cuenta_id = $1', [cuenta.id])).rows[0].f : null;
  const pend = Number((await query("SELECT count(*) AS n FROM movimientos WHERE mes_referencia = $1 AND categoria_id IS NULL AND fuente <> 'wave'", [mes])).rows[0].n);
  let saldo = null;
  if (cuenta) {
    const r = (await query(`SELECT $2::bigint + coalesce((SELECT sum(monto) FROM banco_lineas WHERE cuenta_id = $1 AND fecha <= $3), 0) AS calculado,
        (SELECT saldo FROM banco_lineas WHERE cuenta_id = $1 AND fecha <= $3 ORDER BY fecha DESC, id DESC LIMIT 1) AS banco`, [cuenta.id, cuenta.saldo_inicial, fin])).rows[0];
    saldo = { calculado: Number(r.calculado), banco: r.banco == null ? null : Number(r.banco) };
  }
  // El extracto se considera completo si hay líneas posteriores al fin de mes o si el último día
  // importado es el fin de mes (los días sin movimiento no aparecen en el CSV).
  const auto = {
    3: { ok: !!ultima && ultima >= fin, info: ultima ? `Último día importado: ${ultima}` : 'No hay extractos importados' },
    4: { ok: pend === 0, info: pend ? `${pend} movimientos sin clasificar` : 'Nada pendiente' },
    5: { ok: !!saldo && saldo.banco != null && saldo.calculado === saldo.banco, info: saldo?.banco == null ? 'Sin saldo del banco para el mes' : `Calculado ${(saldo.calculado / 100).toFixed(2)} · banco ${(saldo.banco / 100).toFixed(2)}` },
  };
  const pasos = PASOS.map((p) => (p.manual
    ? { ...p, ok: !!periodo.checklist?.[p.id]?.ok, por: periodo.checklist?.[p.id]?.por ?? null, en: periodo.checklist?.[p.id]?.en ?? null }
    : { ...p, ...auto[p.id] }));
  return { mes, estado: periodo.estado, cerradoEn: periodo.cerrado_en ?? null, pasos, listo: pasos.filter((p) => p.id !== 6).every((p) => p.ok) };
}

export async function marcarPaso(mes, paso, ok, usuario) {
  const p = PASOS.find((x) => x.id === Number(paso));
  if (!p?.manual) throw new Error('Ese paso se verifica solo.');
  return tx(async (db) => {
    const actual = (await db.query('SELECT * FROM periodos WHERE mes = $1 FOR UPDATE', [mes])).rows[0];
    if (actual?.estado === 'cerrado') throw new Error('El mes ya está cerrado.');
    const checklist = { ...(actual?.checklist ?? {}), [p.id]: { ok: !!ok, por: usuario.nombre, en: new Date().toISOString() } };
    await db.query(`INSERT INTO periodos (mes, estado, checklist) VALUES ($1, 'en_cierre', $2)
      ON CONFLICT (mes) DO UPDATE SET checklist = $2, estado = CASE WHEN periodos.estado = 'abierto' THEN 'en_cierre' ELSE periodos.estado END`, [mes, JSON.stringify(checklist)]);
    await audit(db, { usuarioId: usuario.id, entidad: 'periodo', entidadId: mes, accion: 'editar', antes: actual?.checklist ?? null, despues: checklist });
  });
}

export async function cerrarMes(mes, usuario) {
  const e = await estadoCierre(mes);
  if (e.estado === 'cerrado') throw new Error('El mes ya está cerrado.');
  if (!e.listo) throw new Error('Faltan pasos del checklist antes de cerrar.');
  return tx(async (db) => {
    const checklist = { ...Object.fromEntries(e.pasos.map((p) => [p.id, { ok: p.ok, por: p.por ?? null, en: p.en ?? null }])), 6: { ok: true, por: usuario.nombre, en: new Date().toISOString() } };
    await db.query(`INSERT INTO periodos (mes, estado, checklist, cerrado_por, cerrado_en) VALUES ($1, 'cerrado', $2, $3, now())
      ON CONFLICT (mes) DO UPDATE SET estado = 'cerrado', checklist = $2, cerrado_por = $3, cerrado_en = now()`, [mes, JSON.stringify(checklist), usuario.id]);
    await audit(db, { usuarioId: usuario.id, entidad: 'periodo', entidadId: mes, accion: 'cerrar', despues: { estado: 'cerrado' } });
  });
}

// Exportación del mes (CSV) para contabilidad.
export async function exportarMesCsv(mes) {
  const { rows } = await query(`SELECT m.codigo, m.fecha_movimiento, m.tipo, coalesce(c.nombre, '(sin clasificar)') AS categoria, m.estado,
      coalesce(co.nombre, l.proveedor, cl.nombre, m.tercero, '') AS tercero, m.descripcion, m.moneda, m.monto, m.tipo_cambio, m.monto_usd,
      cu.nombre AS cuenta, m.parte_relacionada, m.conciliado, m.fuente,
      coalesce((SELECT string_agg(f.numero, ' ') FROM movimiento_facturas mf JOIN facturas f ON f.id = mf.factura_id WHERE mf.movimiento_id = m.id), '') AS facturas
    FROM movimientos m LEFT JOIN categorias c ON c.id = m.categoria_id LEFT JOIN colaboradores co ON co.id = m.colaborador_id
    LEFT JOIN licencias l ON l.id = m.licencia_id LEFT JOIN clientes cl ON cl.id = m.cliente_id LEFT JOIN cuentas cu ON cu.id = m.cuenta_id
    WHERE m.mes_referencia = $1 ORDER BY m.fecha_movimiento, m.id`, [mes]);
  const head = ['codigo', 'fecha', 'tipo', 'categoria', 'estado', 'tercero', 'descripcion', 'moneda', 'monto', 'tipo_cambio', 'monto_usd', 'cuenta', 'parte_relacionada', 'conciliado', 'fuente', 'facturas'];
  const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = rows.map((r) => [r.codigo, r.fecha_movimiento, r.tipo, r.categoria, r.estado, r.tercero, r.descripcion, r.moneda,
    (Number(r.monto) / 100).toFixed(2), r.tipo_cambio, (Number(r.monto_usd) / 100).toFixed(2), r.cuenta, r.parte_relacionada ? 'si' : 'no', r.conciliado ? 'si' : 'no', r.fuente, r.facturas].map(esc).join(','));
  return `﻿${head.join(',')}\n${lines.join('\n')}\n`;
}
