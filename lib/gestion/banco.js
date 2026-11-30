import { createHash } from 'node:crypto';
import { tx, audit, reserveCodes, query } from './db.js';

// Importador del extracto CSV de Bank of America (formato «stmt.csv»: resumen arriba, línea en
// blanco, tabla `Date,Description,Amount,Running Bal.`).
//
// Cuenta de Bonsight: cada línea nueva se concilia con los cobros de Wave (±10 días; un depósito
// puede pagar varias facturas; la diferencia es comisión del banco intermediario si es USD, o
// diferencia de cambio si la factura es en otra moneda). Lo que no es cobro se vuelve un movimiento
// con la categoría SUGERIDA por la primera regla que calce; la persona confirma.
// Cuenta personal de Rafa: solo entran los pagos que son de Bonsight (reglas ligadas a una licencia
// o a un colaborador); el resto queda «ignorada», salvo Zelle/ACH a terceros, que quedan pendientes
// para revisar.

const toCents = (s) => Math.round(Number(String(s).replace(/,/g, '')) * 100);

export function parseBofaCsv(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('Date,Description,Amount'));
  if (start < 0) throw new Error('No parece un extracto de Bank of America (falta la tabla Date,Description,Amount).');
  const filas = [];
  let saldoInicial = null;
  for (const l of lines.slice(start + 1)) {
    const m = l.match(/^(\d\d)\/(\d\d)\/(\d{4}),"((?:[^"]|"")*)","(-?[\d,]+\.\d\d)","(-?[\d,]+\.\d\d)"/);
    if (!m) {
      const b = l.match(/^\d\d\/\d\d\/\d{4},Beginning balance[^,]*,,"(-?[\d,]+\.\d\d)"/);
      if (b) saldoInicial = toCents(b[1]);
      continue;
    }
    filas.push({ fecha: `${m[3]}-${m[1]}-${m[2]}`, descripcion: m[4].replace(/""/g, '"'), monto: toCents(m[5]), saldo: toCents(m[6]) });
  }
  // Integridad: cada saldo = saldo anterior + monto. Si se rompe, falta o sobra una fila.
  const quiebres = [];
  let prev = saldoInicial;
  for (const f of filas) {
    if (prev != null && prev + f.monto !== f.saldo) quiebres.push(f);
    prev = f.saldo;
  }
  return { saldoInicial, filas, quiebres };
}

const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Busca 1, 2 o 3 cobros de Wave sin conciliar cuya suma explique el depósito.
function buscarCobros(monto, fecha, cobros) {
  const cand = cobros.filter((c) => !c.usado && c.fecha >= addDays(fecha, -10) && c.fecha <= addDays(fecha, 10));
  const ok = (grupo) => {
    const esperado = grupo.reduce((s, c) => s + c.monto_usd, 0);
    const extranjera = grupo.some((c) => c.moneda !== 'USD');
    const diff = esperado - monto; // positivo: llegó menos
    return extranjera ? Math.abs(diff) <= esperado * 0.1 : diff >= 0 && diff <= 2500;
  };
  const cerca = (g) => g.reduce((s, c) => s + Math.abs(new Date(c.fecha) - new Date(fecha)), 0);
  const opciones = [];
  for (let i = 0; i < cand.length; i++) {
    if (ok([cand[i]])) opciones.push([cand[i]]);
    for (let j = i + 1; j < cand.length; j++) {
      if (ok([cand[i], cand[j]])) opciones.push([cand[i], cand[j]]);
      for (let k = j + 1; k < cand.length; k++) if (ok([cand[i], cand[j], cand[k]])) opciones.push([cand[i], cand[j], cand[k]]);
    }
  }
  // Preferir la suma exacta y, entre iguales, la más cercana en fechas.
  opciones.sort((a, b) => Math.abs(a.reduce((s, c) => s + c.monto_usd, 0) - monto) - Math.abs(b.reduce((s, c) => s + c.monto_usd, 0) - monto) || cerca(a) - cerca(b));
  return opciones[0] ?? null;
}

function reglaPara(desc, tipo, reglas, { soloBonsight }) {
  for (const r of reglas) {
    if (r.tipo && r.tipo !== tipo) continue;
    if (soloBonsight && !r.licencia_id && !r.colaborador_id) continue;
    let re; try { re = new RegExp(r.patron, 'i'); } catch { continue; }
    if (re.test(desc)) return r;
  }
  return null;
}

// Inserta movimientos en lote (un solo INSERT) con sus códigos MOV reservados de una vez.
async function insertarMovimientos(db, movs) {
  if (!movs.length) return [];
  const codigos = await reserveCodes(db, 'MOV', movs.length);
  const filas = movs.map((m, i) => ({
    codigo: codigos[i], fecha: m.fecha, mes: m.fecha.slice(0, 7), tipo: m.tipo, categoria_id: m.categoria_id ?? null,
    categoria_sugerida: m.categoria_sugerida ?? null, regla_id: m.regla_id ?? null, colaborador_id: m.colaborador_id ?? null,
    licencia_id: m.licencia_id ?? null, tercero: m.tercero ?? null, descripcion: m.descripcion, monto: m.monto,
    estado: m.tipo === 'ingreso' ? 'cobrado' : 'pagado', cuenta_id: m.cuenta_id, parte_relacionada: !!m.parte_relacionada,
    banco_linea_id: m.banco_linea_id, notas: m.notas ?? null,
  }));
  const { rows } = await db.query(
    `INSERT INTO movimientos (codigo, fecha_movimiento, mes_referencia, tipo, categoria_id, categoria_sugerida, regla_id, colaborador_id, licencia_id, tercero, descripcion,
       monto, moneda, tipo_cambio, monto_usd, estado, cuenta_id, parte_relacionada, conciliado, fuente, banco_linea_id, notas)
     SELECT codigo, fecha, mes, tipo, categoria_id, categoria_sugerida, regla_id, colaborador_id, licencia_id, tercero, descripcion,
       monto, 'USD', 1, monto, estado, cuenta_id, parte_relacionada, true, 'banco', banco_linea_id, notas
     FROM jsonb_to_recordset($1::jsonb) AS x(codigo text, fecha date, mes text, tipo text, categoria_id text, categoria_sugerida text, regla_id bigint,
       colaborador_id bigint, licencia_id bigint, tercero text, descripcion text, monto bigint, estado text, cuenta_id bigint, parte_relacionada boolean,
       banco_linea_id bigint, notas text)
     RETURNING id, banco_linea_id`, [JSON.stringify(filas)],
  );
  return rows;
}

// Todo en memoria y después ~6 consultas en una transacción (antes: una transacción por línea,
// 2–3 minutos por archivo contra Neon).
export async function importarExtractoBofa({ text, cuentaNombre, archivo = null, usuarioId = null }) {
  const cuenta = (await query('SELECT * FROM cuentas WHERE nombre = $1', [cuentaNombre])).rows[0];
  if (!cuenta) throw new Error(`No existe la cuenta «${cuentaNombre}».`);
  const { saldoInicial, filas, quiebres } = parseBofaCsv(text);
  const reglas = (await query('SELECT * FROM reglas_clasificacion WHERE activa ORDER BY prioridad, id')).rows;
  const r = { filas: filas.length, nuevas: 0, duplicadas: 0, conciliadasWave: 0, comisiones: 0, difCambio: 0, sugeridas: 0, sinRegla: 0, ignoradas: 0, pendientesRevision: 0, quiebres: quiebres.length };

  const conHash = filas.map((f) => ({ ...f, hash: createHash('sha256').update([cuenta.id, f.fecha, f.descripcion, f.monto, f.saldo].join('|')).digest('hex') }));
  const existentes = new Set((await query('SELECT hash FROM banco_lineas WHERE hash = ANY($1)', [conHash.map((f) => f.hash)])).rows.map((x) => x.hash));
  const nuevas = conHash.filter((f) => !existentes.has(f.hash));
  r.duplicadas = filas.length - nuevas.length;
  r.nuevas = nuevas.length;

  return tx(async (db) => {
    const imp = (await db.query(`INSERT INTO importaciones (tipo, cuenta_id, archivo, filas, nuevas, duplicadas, usuario_id) VALUES ('banco_csv', $1, $2, $3, $4, $5, $6) RETURNING id`,
      [cuenta.id, archivo, filas.length, r.nuevas, r.duplicadas, usuarioId])).rows[0].id;
    if (!nuevas.length) return r;

    const ins = (await db.query(
      `INSERT INTO banco_lineas (cuenta_id, importacion_id, fecha, descripcion, monto, saldo, hash)
       SELECT $1, $2, fecha, descripcion, monto, saldo, hash FROM jsonb_to_recordset($3::jsonb) AS x(fecha date, descripcion text, monto bigint, saldo bigint, hash text)
       ON CONFLICT (hash) DO NOTHING RETURNING id, hash`, [cuenta.id, imp, JSON.stringify(nuevas)])).rows;
    const idPorHash = Object.fromEntries(ins.map((x) => [x.hash, Number(x.id)]));

    const cobros = cuenta.de_bonsight
      ? (await db.query(`SELECT m.id, m.fecha_movimiento AS fecha, m.monto_usd::bigint AS monto_usd, m.moneda, array_agg(f.numero) AS facturas
           FROM movimientos m LEFT JOIN movimiento_facturas mf ON mf.movimiento_id = m.id LEFT JOIN facturas f ON f.id = mf.factura_id
           WHERE m.fuente = 'wave' AND NOT m.conciliado GROUP BY m.id`)).rows.map((c) => ({ ...c, monto_usd: Number(c.monto_usd) }))
      : [];

    // Regla 6: una línea de un mes cerrado no genera movimientos; queda pendiente para un ajuste.
    const cerrados = new Set((await db.query("SELECT mes FROM periodos WHERE estado = 'cerrado'")).rows.map((x) => x.mes));
    r.enMesCerrado = 0;
    const movs = [];             // movimientos a crear
    const cobrosConciliados = []; // [cobroId, lineaId]
    const estados = [];          // [lineaId, estado]
    for (const f of [...nuevas].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
      const lineaId = idPorHash[f.hash];
      if (!lineaId) continue;
      if (cerrados.has(f.fecha.slice(0, 7))) { estados.push([lineaId, 'pendiente']); r.enMesCerrado++; continue; }
      const tipo = f.monto >= 0 ? 'ingreso' : 'egreso';
      const monto = Math.abs(f.monto);
      const base = { fecha: f.fecha, tipo, monto, descripcion: f.descripcion, cuenta_id: cuenta.id, banco_linea_id: lineaId };

      if (tipo === 'ingreso' && cobros.length) {
        const grupo = buscarCobros(monto, f.fecha, cobros);
        if (grupo) {
          for (const c of grupo) { c.usado = true; cobrosConciliados.push([c.id, lineaId]); }
          const esperado = grupo.reduce((s, c) => s + c.monto_usd, 0);
          const diff = esperado - monto;
          if (diff !== 0) {
            const extranjera = grupo.some((c) => c.moneda !== 'USD');
            movs.push({
              ...base, tipo: diff > 0 ? 'egreso' : 'ingreso', monto: Math.abs(diff),
              categoria_id: extranjera ? 'diferencia_cambio' : 'gasto_bancario', tercero: extranjera ? null : 'Banco intermediario',
              descripcion: extranjera
                ? `Diferencia de cambio: Wave esperaba USD ${(esperado / 100).toFixed(2)}, llegaron USD ${(monto / 100).toFixed(2)}`
                : `Comisión del banco intermediario (facturas ${grupo.flatMap((c) => c.facturas).join(', ')})`,
            });
            if (extranjera) r.difCambio++; else r.comisiones++;
          }
          estados.push([lineaId, 'conciliada']);
          r.conciliadasWave++;
          continue;
        }
      }

      const regla = reglaPara(f.descripcion, tipo, reglas, { soloBonsight: !cuenta.de_bonsight });
      if (!cuenta.de_bonsight && !regla) {
        const terceros = tipo === 'egreso' && /^(Zelle payment to|ACH transfer to)/i.test(f.descripcion) && !/ITRIAGO|BONSIGHT/i.test(f.descripcion);
        estados.push([lineaId, terceros ? 'pendiente' : 'ignorada']);
        if (terceros) r.pendientesRevision++; else r.ignoradas++;
        continue;
      }
      movs.push({
        ...base, categoria_sugerida: regla?.categoria_id ?? null, regla_id: regla?.id ?? null,
        colaborador_id: regla?.colaborador_id ?? null, licencia_id: regla?.licencia_id ?? null, tercero: regla?.tercero ?? null,
        parte_relacionada: !!regla?.parte_relacionada || !cuenta.de_bonsight,
        notas: cuenta.de_bonsight ? null : 'Pagado desde un medio personal de Rafa.',
        _vinculo: true,
      });
      estados.push([lineaId, 'conciliada']);
      if (regla) r.sugeridas++; else r.sinRegla++;
    }

    const creados = await insertarMovimientos(db, movs);
    // La línea apunta al movimiento que la explica (no a comisiones derivadas de un cobro).
    const vinculos = creados.filter((_, i) => movs[i]._vinculo).map((c) => [Number(c.banco_linea_id), Number(c.id)]);
    if (cobrosConciliados.length) {
      await db.query(`UPDATE movimientos m SET conciliado = true, banco_linea_id = x.linea, actualizado_en = now()
        FROM jsonb_to_recordset($1::jsonb) AS x(id bigint, linea bigint) WHERE m.id = x.id`, [JSON.stringify(cobrosConciliados.map(([id, linea]) => ({ id, linea })))]);
    }
    if (estados.length) {
      const mov = Object.fromEntries(vinculos);
      await db.query(`UPDATE banco_lineas b SET estado = x.estado, movimiento_id = x.mov
        FROM jsonb_to_recordset($1::jsonb) AS x(id bigint, estado text, mov bigint) WHERE b.id = x.id`,
      [JSON.stringify(estados.map(([id, estado]) => ({ id, estado, mov: mov[id] ?? null })))]);
    }
    await db.query('UPDATE importaciones SET detalle = $2 WHERE id = $1', [imp, JSON.stringify({ ...r, saldoInicial })]);
    await audit(db, { usuarioId, entidad: 'importacion', entidadId: imp, accion: 'importar', despues: { archivo, cuenta: cuentaNombre, ...r } });
    return r;
  });
}
