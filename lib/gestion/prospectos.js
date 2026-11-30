import { google } from 'googleapis';
import { tx, audit, nextCode } from './db.js';

// Hoja «CRM Prospectos Bonsight Growth» (sigue activa): cada fila es un contacto. Empresa → cliente
// en estado prospecto (se une por nombre con uno existente); persona → involucrado; primer contacto
// y observaciones → actividad. Idempotente por el ID de la fila. Se puede correr las veces que haga
// falta: actualiza estado de prospección, canal y próximo seguimiento.
const HOJA = process.env.GESTION_PROSPECTOS_SHEET_ID || '1tOdu0JL3-gOT4_JuqrnmhrDp42nqYR66Y1jtHyKnbN0';
const ESTADO = { 'sin contactar': 'sin_contactar', 'contactado - sin respuesta': 'contactado_sin_respuesta', 'en conversacion': 'en_conversacion', 'en conversación': 'en_conversacion', descartado: 'descartado' };
const CANAL = { email: 'email', correo: 'email', linkedin: 'linkedin', whatsapp: 'whatsapp', referido: 'referido', evento: 'evento' };
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// Para emparejar empresas: sin espacios ni signos («GETJUSTO» = «Get Justo»).
const clave = (s) => norm(s).replace(/[^a-z0-9]/g, '');
const fecha = (s) => { const m = String(s ?? '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };

async function leerHoja() {
  let creds;
  // Nunca incluir el valor en el error: es la clave privada de la cuenta de servicio.
  try { creds = JSON.parse(process.env.GOOGLE_CALENDAR_SA_JSON ?? ''); } catch { throw new Error('GOOGLE_CALENDAR_SA_JSON no es un JSON válido (¿se cargó con `source`? usar @next/env).'); }
  const auth = new google.auth.JWT({ email: creds.client_email, key: creds.private_key, scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'] });
  const r = await google.sheets({ version: 'v4', auth }).spreadsheets.values.get({ spreadsheetId: HOJA, range: 'Prospectos!A1:Z2000' });
  const rows = r.data.values ?? [];
  const hi = rows.findIndex((x) => x.includes('Empresa'));
  if (hi < 0) throw new Error('No encontré la fila de encabezados (Empresa) en la pestaña Prospectos.');
  const h = rows[hi];
  const col = (fila, nombre) => { const i = h.indexOf(nombre); return i >= 0 ? (fila[i] ?? '').trim() || null : null; };
  return rows.slice(hi + 1).filter((f) => col(f, 'Empresa')).map((f) => ({
    id: col(f, 'ID'), empresa: col(f, 'Empresa'), persona: col(f, 'Nombre y apellido'), cargo: col(f, 'Cargo'), email: col(f, 'Correo electrónico'),
    linkedin: col(f, 'Perfil de LinkedIn'), canal: col(f, 'Canal'), primerContacto: fecha(col(f, 'Fecha primer contacto')), estado: col(f, 'Estado'),
    ultima: fecha(col(f, 'Última interacción')), proximo: fecha(col(f, 'Próximo seguimiento')), responsable: col(f, 'Responsable'), obs: col(f, 'Observaciones'),
  }));
}

export async function syncProspectos({ usuarioId = null } = {}) {
  const filas = await leerHoja();
  const r = { filas: filas.length, clientesNuevos: [], clientesActualizados: 0, involucrados: 0, actividades: 0 };
  await tx(async (db) => {
    // Responsable comercial: el Founder (Johanna López ya no está en Bonsight, 2026-11-28). El nombre
    // de la hoja se guarda solo como histórico en cada actividad.
    const founder = (await db.query("SELECT id FROM usuarios WHERE rol_id = 'founder' AND activo ORDER BY id LIMIT 1")).rows[0]?.id ?? null;
    const clientes = (await db.query('SELECT id, codigo, nombre, razon_social, estado, alias FROM clientes')).rows;
    for (const f of filas) {
      const key = `sheet:${f.id ?? norm(`${f.empresa}|${f.persona}`)}`;
      const estadoP = f.persona ? (ESTADO[norm(f.estado)] ?? null) : 'sin_contactar';
      const canal = CANAL[norm(f.canal)] ?? (f.canal ? norm(f.canal) : null);
      let cli = clientes.find((c) => [c.nombre, c.razon_social, ...(c.alias ?? [])].some((n) => n && clave(n) === clave(f.empresa)));
      if (!cli) {
        const codigo = await nextCode(db, 'CLI');
        const id = (await db.query(`INSERT INTO clientes (codigo, nombre, estado, origen, estado_prospeccion, canal, proximo_seguimiento, responsable_id, fuente)
          VALUES ($1, $2, 'prospecto', 'prospeccion', $3, $4, $5, $6, 'sheets') RETURNING id`, [codigo, f.empresa, estadoP, canal, f.proximo, founder])).rows[0].id;
        cli = { id, codigo, nombre: f.empresa, estado: 'prospecto' };
        clientes.push(cli);
        r.clientesNuevos.push(`${codigo} ${f.empresa}`);
        await audit(db, { usuarioId, entidad: 'cliente', entidadId: id, accion: 'importar', despues: { codigo, nombre: f.empresa, origen: 'hoja de prospectos' } });
      } else {
        // Un cliente activo no vuelve a prospecto; solo se actualiza el seguimiento.
        const u = await db.query(`UPDATE clientes SET estado_prospeccion = coalesce($2, estado_prospeccion), canal = coalesce($3, canal),
            proximo_seguimiento = coalesce($4, proximo_seguimiento), responsable_id = coalesce(responsable_id, $5), actualizado_en = now()
          WHERE id = $1 AND (estado_prospeccion IS DISTINCT FROM coalesce($2, estado_prospeccion) OR canal IS DISTINCT FROM coalesce($3, canal)
            OR proximo_seguimiento IS DISTINCT FROM coalesce($4, proximo_seguimiento) OR responsable_id IS NULL)`,
        [cli.id, cli.estado === 'prospecto' ? estadoP : null, canal, f.proximo, founder]);
        r.clientesActualizados += u.rowCount;
      }
      if (f.persona) {
        const notas = [f.linkedin && `LinkedIn: ${f.linkedin}`].filter(Boolean).join(' · ') || null;
        const ins = await db.query(`INSERT INTO involucrados (cliente_id, nombre, cargo, email, linkedin, notas, fuente, externo_id) VALUES ($1, $2, $3, $4, $5, $6, 'sheets', $7)
          ON CONFLICT (externo_id) DO UPDATE SET cargo = EXCLUDED.cargo, email = EXCLUDED.email, linkedin = EXCLUDED.linkedin, actualizado_en = now()
          RETURNING (xmax = 0) AS nuevo`, [cli.id, f.persona, f.cargo, f.email, f.linkedin, notas, key]);
        if (ins.rows[0].nuevo) r.involucrados++;
      }
      if (f.primerContacto || f.obs) {
        const desc = [f.persona && `Contacto con ${f.persona}${f.cargo ? ` (${f.cargo})` : ''}`, f.canal && `por ${f.canal}`, f.estado && `Estado: ${f.estado}`, f.obs].filter(Boolean).join('. ');
        const tipo = canal === 'email' ? 'correo' : canal === 'whatsapp' ? 'whatsapp' : 'otro';
        const ins = await db.query(`INSERT INTO actividades (cliente_id, tipo, fecha, descripcion, responsable_id, responsable_texto, fuente, externo_id) VALUES ($1, $2, $3, $4, $5, $6, 'sheets', $7)
          ON CONFLICT (externo_id) DO UPDATE SET descripcion = EXCLUDED.descripcion, responsable_texto = EXCLUDED.responsable_texto
          RETURNING (xmax = 0) AS nuevo`, [cli.id, tipo, f.ultima ?? f.primerContacto ?? new Date().toISOString().slice(0, 10), desc, founder, f.responsable ? `Hecha por ${f.responsable}` : null, `${key}:contacto`]);
        if (ins.rows[0].nuevo) r.actividades++;
      }
    }
  });
  return r;
}
