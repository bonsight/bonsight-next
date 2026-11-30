import { tx, audit, nextCode, query } from './db.js';
import { sugerirRepartos } from './reparto.js';

// Sincronización con Wave (SOLO LECTURA): clientes, facturas y pagos registrados.
// Wave es la fuente de verdad de las facturas: acá nunca se editan sus campos, solo se completan
// proyecto y línea de negocio. Clientes: se emparejan por wave_customer_id, nunca por nombre
// (ej. «SESUVECA» y «SESUVECA GLOBAL CORPORATION» son empresas distintas).
// Pagos → movimientos `ingreso` / `cobrado` / categoría `servicio`, ligados a su factura.

const ENDPOINT = 'https://gql.waveapps.com/graphql/public';

async function gql(queryText, variables = {}) {
  const token = process.env.WAVE_ACCESS_TOKEN;
  if (!token) throw new Error('Falta WAVE_ACCESS_TOKEN.');
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: queryText, variables }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) throw new Error(`Wave ${res.status}: ${JSON.stringify(body.errors ?? body).slice(0, 300)}`);
  return body.data;
}

const toCents = (s) => Math.round(Number(String(s ?? '0').replace(/,/g, '')) * 100);
const mes = (d) => String(d).slice(0, 7);

// Wave → estado de Gestión. DRAFT y SAVED no son facturas emitidas: no se traen.
const ESTADO = { PAID: 'cobrada', OVERPAID: 'cobrada', PARTIAL: 'cobrada_parcial', SENT: 'emitida', VIEWED: 'emitida', UNPAID: 'emitida', OVERDUE: 'emitida' };

async function fetchAll(businessId) {
  const customers = [];
  const invoices = [];
  for (let page = 1; ; page++) {
    const d = await gql(`query($id: ID!, $page: Int!) { business(id: $id) { customers(page: $page, pageSize: 50) {
      pageInfo { totalPages } edges { node { id name email isArchived address { country { name } } } } } } }`, { id: businessId, page });
    customers.push(...d.business.customers.edges.map((e) => e.node));
    if (page >= d.business.customers.pageInfo.totalPages) break;
  }
  for (let page = 1; ; page++) {
    const d = await gql(`query($id: ID!, $page: Int!) { business(id: $id) { invoices(page: $page, pageSize: 50) {
      pageInfo { totalPages } edges { node {
        id invoiceNumber invoiceDate dueDate status modifiedAt pdfUrl
        customer { id } currency { code } exchangeRate total { minorUnitValue }
        payments { id paymentDate amount exchangeRate state paymentMethod }
        items { description product { name } quantity total { minorUnitValue } }
      } } } } }`, { id: businessId, page });
    invoices.push(...d.business.invoices.edges.map((e) => e.node));
    if (page >= d.business.invoices.pageInfo.totalPages) break;
  }
  return { customers, invoices };
}

export async function syncWave({ usuarioId = null } = {}) {
  const businessId = process.env.WAVE_BUSINESS_ID;
  if (!businessId) throw new Error('Falta WAVE_BUSINESS_ID.');
  const { customers, invoices } = await fetchAll(businessId);
  const r = { clientesNuevos: 0, facturasNuevas: 0, facturasActualizadas: 0, cobrosNuevos: 0, omitidas: 0, avisos: [] };

  const cuenta = (await query("SELECT id FROM cuentas WHERE nombre = 'BofA Bonsight (operativa)'")).rows[0]?.id ?? null;
  const cerrados = new Set((await query("SELECT mes FROM periodos WHERE estado = 'cerrado'")).rows.map((x) => x.mes));

  // Clientes: crear los que falten. A los existentes solo se les actualiza la razón social (el
  // nombre en Gestión puede haberse editado a mano).
  const clienteId = {};
  for (const c of customers) {
    await tx(async (db) => {
      const prev = (await db.query('SELECT id FROM clientes WHERE wave_customer_id = $1', [c.id])).rows[0];
      if (prev) {
        clienteId[c.id] = prev.id;
        await db.query('UPDATE clientes SET razon_social = $2, actualizado_en = now() WHERE id = $1 AND razon_social IS DISTINCT FROM $2', [prev.id, c.name]);
        return;
      }
      const codigo = await nextCode(db, 'CLI');
      const { rows } = await db.query(
        `INSERT INTO clientes (codigo, nombre, razon_social, pais, estado, wave_customer_id, fuente, creado_por)
         VALUES ($1, $2, $2, $3, $4, $5, 'wave', $6) RETURNING id`,
        [codigo, c.name, c.address?.country?.name ?? null, c.isArchived ? 'inactivo' : 'activo', c.id, usuarioId],
      );
      clienteId[c.id] = rows[0].id;
      r.clientesNuevos++;
      await audit(db, { usuarioId, entidad: 'cliente', entidadId: rows[0].id, accion: 'importar', despues: { codigo, nombre: c.name, wave_customer_id: c.id } });
    });
  }

  for (const inv of invoices) {
    const estado = ESTADO[inv.status];
    if (!estado) { r.omitidas++; continue; }
    await tx(async (db) => {
      const rate = Number(inv.exchangeRate || 1);
      const monto = Number(inv.total.minorUnitValue);
      const datos = {
        numero: inv.invoiceNumber, cliente_id: clienteId[inv.customer?.id] ?? null,
        fecha_emision: inv.invoiceDate, fecha_vencimiento: inv.dueDate ?? null,
        monto, moneda: inv.currency.code, tipo_cambio: rate, monto_usd: Math.round(monto * rate),
        estado, wave_status: inv.status, wave_modificada_en: inv.modifiedAt, archivo_url: inv.pdfUrl ?? null,
      };
      const items = (inv.items ?? []).map((i) => ({ producto: i.product?.name ?? null, descripcion: i.description ?? null, cantidad: Number(i.quantity ?? 1), monto: Number(i.total?.minorUnitValue ?? 0) }));
      const prev = (await db.query('SELECT * FROM facturas WHERE wave_invoice_id = $1', [inv.id])).rows[0];
      if (prev) await db.query('UPDATE facturas SET items = $2 WHERE id = $1 AND items IS DISTINCT FROM $2::jsonb', [prev.id, JSON.stringify(items)]);
      let facturaId;
      if (!prev) {
        const { rows } = await db.query(
          `INSERT INTO facturas (wave_invoice_id, numero, cliente_id, fecha_emision, fecha_vencimiento, monto, moneda, tipo_cambio, monto_usd, estado, wave_status, wave_modificada_en, archivo_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
          [inv.id, datos.numero, datos.cliente_id, datos.fecha_emision, datos.fecha_vencimiento, datos.monto, datos.moneda, datos.tipo_cambio, datos.monto_usd, datos.estado, datos.wave_status, datos.wave_modificada_en, datos.archivo_url],
        );
        facturaId = rows[0].id;
        await db.query('UPDATE facturas SET items = $2 WHERE id = $1', [facturaId, JSON.stringify(items)]);
        r.facturasNuevas++;
        await audit(db, { usuarioId, entidad: 'factura', entidadId: facturaId, accion: 'importar', despues: datos });
      } else {
        facturaId = prev.id;
        const cambio = Number(prev.monto) !== monto || prev.estado !== estado || String(prev.fecha_emision?.toISOString?.().slice(0, 10) ?? prev.fecha_emision) !== inv.invoiceDate;
        if (cambio) {
          if (cerrados.has(mes(prev.fecha_emision?.toISOString?.() ?? prev.fecha_emision))) {
            // Regla 6: período cerrado no se edita; se avisa para registrar un ajuste en el abierto.
            r.avisos.push(`Factura ${inv.invoiceNumber} cambió en Wave pero su mes está cerrado: registrar ajuste.`);
          } else {
            await db.query(
              `UPDATE facturas SET numero = $2, cliente_id = $3, fecha_emision = $4, fecha_vencimiento = $5, monto = $6, moneda = $7, tipo_cambio = $8, monto_usd = $9,
               estado = $10, wave_status = $11, wave_modificada_en = $12, archivo_url = $13, actualizado_en = now() WHERE id = $1`,
              [facturaId, datos.numero, datos.cliente_id, datos.fecha_emision, datos.fecha_vencimiento, datos.monto, datos.moneda, datos.tipo_cambio, datos.monto_usd, datos.estado, datos.wave_status, datos.wave_modificada_en, datos.archivo_url],
            );
            r.facturasActualizadas++;
            await audit(db, { usuarioId, entidad: 'factura', entidadId: facturaId, accion: 'editar', antes: prev, despues: datos });
          }
        }
      }

      // Pagos: el monto viene en la moneda de la factura; exchangeRate lo lleva a USD (según Wave;
      // el USD real lo da el banco al conciliar, y la diferencia queda como diferencia de cambio).
      for (const p of inv.payments ?? []) {
        if (p.state && p.state !== 'PAID') continue;
        const existe = (await db.query('SELECT 1 FROM movimientos WHERE wave_payment_id = $1', [p.id])).rows[0];
        if (existe) continue;
        const prate = Number(p.exchangeRate || rate || 1);
        const pmonto = toCents(p.amount);
        const codigo = await nextCode(db, 'MOV');
        const { rows } = await db.query(
          `INSERT INTO movimientos (codigo, fecha_movimiento, mes_referencia, tipo, categoria_id, cliente_id, descripcion, monto, moneda, tipo_cambio, monto_usd, estado, cuenta_id, fuente, wave_payment_id, creado_por)
           VALUES ($1, $2, $3, 'ingreso', 'servicio', $4, $5, $6, $7, $8, $9, 'cobrado', $10, 'wave', $11, $12) RETURNING id`,
          [codigo, p.paymentDate, mes(p.paymentDate), datos.cliente_id, `Cobro factura ${inv.invoiceNumber} (${p.paymentMethod ?? 'Wave'})`,
            pmonto, inv.currency.code, prate, Math.round(pmonto * prate), cuenta, p.id, usuarioId],
        );
        await db.query('INSERT INTO movimiento_facturas (movimiento_id, factura_id, monto) VALUES ($1, $2, $3)', [rows[0].id, facturaId, pmonto]);
        r.cobrosNuevos++;
        await audit(db, { usuarioId, entidad: 'movimiento', entidadId: rows[0].id, accion: 'importar', despues: { codigo, factura: inv.invoiceNumber, monto: pmonto, wave_payment_id: p.id } });
      }
    });
  }

  r.repartosSugeridos = (await sugerirRepartos()).sugeridas;
  await query(
    `INSERT INTO importaciones (tipo, filas, nuevas, detalle, usuario_id) VALUES ('wave', $1, $2, $3, $4)`,
    [invoices.length, r.facturasNuevas + r.cobrosNuevos + r.clientesNuevos, JSON.stringify(r), usuarioId],
  );
  return r;
}
