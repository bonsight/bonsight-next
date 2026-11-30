import { query, tx, audit, nextCode } from './db.js';
import { sendEmail } from './shared/email.js';

// Entrada PÚBLICA a Gestión (Advisor del sitio, reserva de reuniones). Es lo único que el sitio
// llama de Gestión: solo escribe prospectos, nunca lee datos internos. Todo texto que llega acá viene
// de un visitante: se recorta y se guarda como dato, nunca se interpreta.
// Al separar el repo, esto pasa a ser un endpoint con su propia clave.
const corto = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '') || null;
const clave = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const emailOk = (e) => typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());
// Nombre de la oportunidad: la necesidad cortada en un límite de palabra, no a mitad.
const titulo = (t, max = 80) => { if (!t) return null; if (t.length <= max) return t; const c = t.slice(0, max); return `${c.slice(0, c.lastIndexOf(' ') > 40 ? c.lastIndexOf(' ') : max).replace(/[,;:\s]+$/, '')}…`; };
const LINEAS = { analytics: 'analytics', tech: 'tech', people: 'people' };

async function avisarFounder(asunto, html) {
  const destinos = (await query("SELECT email FROM usuarios WHERE rol_id = 'founder' AND activo")).rows.map((r) => r.email);
  for (const to of destinos) await sendEmail({ to, subject: asunto, html }).catch((err) => console.error('[gestion publico] aviso:', err.message));
}

// Busca el cliente por correo de un contacto, por nombre/razón social/alias; si no existe, lo crea como prospecto.
async function clientePara(db, { empresa, email, pais, industria }) {
  if (email) {
    const porContacto = (await db.query('SELECT c.id, c.codigo, c.nombre FROM involucrados i JOIN clientes c ON c.id = i.cliente_id WHERE lower(i.email) = lower($1) LIMIT 1', [email])).rows[0];
    if (porContacto) return { ...porContacto, nuevo: false };
  }
  const nombre = empresa || (email ? email.split('@')[1] : null);
  if (!nombre) return null;
  const todos = (await db.query('SELECT id, codigo, nombre, razon_social, alias FROM clientes')).rows;
  const ya = todos.find((c) => [c.nombre, c.razon_social, ...(c.alias ?? [])].some((x) => x && clave(x) === clave(nombre)));
  if (ya) return { ...ya, nuevo: false };
  const codigo = await nextCode(db, 'CLI');
  const { rows } = await db.query(`INSERT INTO clientes (codigo, nombre, pais, industria, estado, origen, estado_prospeccion, fuente)
    VALUES ($1, $2, $3, $4, 'prospecto', 'advisor_web', 'en_conversacion', 'advisor') RETURNING id`, [codigo, nombre, pais, industria]);
  await audit(db, { entidad: 'cliente', entidadId: rows[0].id, accion: 'crear', despues: { codigo, nombre, origen: 'advisor_web' } });
  return { id: rows[0].id, codigo, nombre, nuevo: true };
}

// Una oportunidad abierta por cliente desde el Advisor (si ya hay una abierta de la web, se reutiliza).
async function oportunidadPara(db, clienteId, { nombre, linea }) {
  const ya = (await db.query(`SELECT o.id, o.codigo FROM oportunidades o JOIN etapas e ON e.id = o.etapa_id
    WHERE o.cliente_id = $1 AND NOT e.cerrada AND o.fuente = 'advisor' ORDER BY o.id DESC LIMIT 1`, [clienteId])).rows[0];
  if (ya) return { ...ya, nueva: false };
  const codigo = await nextCode(db, 'OPO');
  const { rows } = await db.query(`INSERT INTO oportunidades (codigo, cliente_id, nombre, linea_negocio_id, etapa_id, fecha_creacion, siguiente_paso, fuente)
    VALUES ($1, $2, $3, $4, 'detectada', current_date, 'Contactar y agendar diagnóstico', 'advisor') RETURNING id`,
  [codigo, clienteId, nombre || 'Consulta desde el sitio', LINEAS[String(linea ?? '').toLowerCase()] ?? null]);
  await audit(db, { entidad: 'oportunidad', entidadId: rows[0].id, accion: 'crear', despues: { codigo, origen: 'advisor_web' } });
  return { id: rows[0].id, codigo, nueva: true };
}

// Lo que el Advisor del sitio registra cuando entiende quién es y qué necesita.
export async function registrarInteresWeb(datos) {
  const d = {
    empresa: corto(datos.empresa), industria: corto(datos.industria, 120), pais: corto(datos.pais, 80), tamano: corto(datos.tamano, 80),
    necesidad: corto(datos.necesidad, 600), linea: corto(datos.linea, 20), nombre: corto(datos.nombre, 120),
    email: emailOk(datos.email) ? datos.email.trim().toLowerCase() : null, idioma: corto(datos.idioma, 5),
  };
  if (!d.empresa && !d.email) return { registrado: false, motivo: 'Falta la empresa o un correo.' };
  const r = await tx(async (db) => {
    const cli = await clientePara(db, { empresa: d.empresa, email: d.email, pais: d.pais, industria: d.industria });
    if (!cli) return null;
    const opo = await oportunidadPara(db, cli.id, { nombre: titulo(d.necesidad), linea: d.linea });
    if (d.nombre || d.email) {
      await db.query(`INSERT INTO involucrados (cliente_id, nombre, email, fuente) SELECT $1, $2, $3, 'advisor'
        WHERE NOT EXISTS (SELECT 1 FROM involucrados WHERE cliente_id = $1 AND (lower(email) = lower($3) OR lower(nombre) = lower($2)))`, [cli.id, d.nombre ?? d.email, d.email]);
    }
    const desc = ['Conversación con el Advisor del sitio', d.necesidad && `Necesidad: ${d.necesidad.replace(/[.\s]+$/, '')}`, d.industria && `Industria: ${d.industria}`, d.tamano && `Tamaño: ${d.tamano}`, d.pais && `País: ${d.pais}`].filter(Boolean).join('. ') + '.';
    await db.query(`INSERT INTO actividades (cliente_id, oportunidad_id, tipo, fecha, descripcion, responsable_texto, fuente) VALUES ($1, $2, 'nota', current_date, $3, 'Advisor web', 'advisor')`, [cli.id, opo.id, desc]);
    return { cli, opo };
  });
  if (r?.cli.nuevo || r?.opo.nueva) {
    await avisarFounder(`Nuevo prospecto desde el sitio: ${r.cli.nombre}`, `<p>El Advisor de bonsight.co registró un prospecto.</p><p><strong>${r.cli.nombre}</strong>${d.industria ? ` · ${d.industria}` : ''}${d.pais ? ` · ${d.pais}` : ''}</p>${d.necesidad ? `<p>${d.necesidad.replace(/</g, '&lt;')}</p>` : ''}<p>Quedó como oportunidad ${r.opo.codigo} en «Detectada».</p>`);
  }
  return { registrado: !!r };
}

// Al reservar una reunión desde el sitio: el prospecto queda con nombre, correo y la actividad agendada.
export async function registrarReunionWeb({ nombre, email, empresa, resumen, inicio, meetLink }) {
  const r = await tx(async (db) => {
    const cli = await clientePara(db, { empresa: corto(empresa), email: emailOk(email) ? email.trim().toLowerCase() : null });
    if (!cli) return null;
    const opo = await oportunidadPara(db, cli.id, { nombre: 'Llamada de discovery' });
    await db.query(`INSERT INTO involucrados (cliente_id, nombre, email, fuente) SELECT $1, $2, $3, 'advisor'
      WHERE NOT EXISTS (SELECT 1 FROM involucrados WHERE cliente_id = $1 AND lower(email) = lower($3))`, [cli.id, corto(nombre, 120), email]);
    const fecha = String(inicio ?? '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    await db.query(`INSERT INTO actividades (cliente_id, oportunidad_id, tipo, fecha, descripcion, responsable_texto, hecha, fuente) VALUES ($1, $2, 'reunion', $3, $4, 'Advisor web', false, 'advisor')`,
      [cli.id, opo.id, fecha, `Llamada de discovery agendada desde el sitio${meetLink ? ` (${meetLink})` : ''}. ${corto(resumen, 1500) ?? ''}`.trim()]);
    await db.query("UPDATE oportunidades SET siguiente_paso = 'Llamada de discovery', fecha_siguiente_paso = $2, actualizado_en = now() WHERE id = $1", [opo.id, fecha]);
    await db.query("UPDATE clientes SET proximo_seguimiento = $2, estado_prospeccion = 'en_conversacion', actualizado_en = now() WHERE id = $1 AND estado = 'prospecto'", [cli.id, fecha]);
    return { cli, opo };
  });
  if (r) await avisarFounder(`Reunión agendada desde el sitio: ${r.cli.nombre}`, `<p>${corto(nombre, 120) ?? ''} (${email}) agendó una llamada de discovery para el ${String(inicio ?? '').slice(0, 16).replace('T', ' ')}.</p><p>Quedó en Gestión: ${r.cli.codigo} ${r.cli.nombre}, oportunidad ${r.opo.codigo}.</p>`);
  return { registrado: !!r };
}
