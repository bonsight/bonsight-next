import { tx, audit, nextCode } from './db.js';
import { proyectosKai } from './shared/kai.js';

// Proyectos y equipos desde Kai (Kai maneja la ejecución; Gestión el negocio). Empareja por el id de
// Notion que conservan los proyectos migrados, después por kai_proyecto_id y por nombre. El estado
// viene de Kai. Las asignaciones con fuente 'kai' se reescriben con el equipo actual; las manuales
// y las del histórico de Notion no se tocan.
const ESTADO = { activo: 'activo', completado: 'finalizado', finalizado: 'finalizado', pausado: 'por_empezar', archivado: 'finalizado' };
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export async function syncProyectosKai({ usuarioId = null, tenant = 'bonsight' } = {}) {
  const kai = await proyectosKai(tenant);
  const r = { proyectos: kai.length, nuevos: [], unidos: [], asignaciones: 0, sinColaborador: [] };
  await tx(async (db) => {
    const gestion = (await db.query('SELECT id, codigo, nombre, notion_id, kai_proyecto_id, estado FROM proyectos')).rows;
    const colabs = (await db.query('SELECT id, nombre, email_corporativo FROM colaboradores')).rows;
    const bonsight = (await db.query("SELECT id FROM clientes WHERE lower(nombre) = 'bonsight' LIMIT 1")).rows[0]?.id ?? null;
    const colabDe = (p) => colabs.find((c) => p.email && c.email_corporativo && c.email_corporativo.toLowerCase() === p.email.toLowerCase())
      ?? colabs.find((c) => norm(c.nombre) === norm(p.nombre))
      ?? colabs.find((c) => norm(c.nombre).startsWith(norm(p.nombre).slice(0, 4)) && norm(c.nombre).endsWith(norm(p.nombre.split(' ').pop())));

    for (const k of kai) {
      const estado = ESTADO[k.estado] ?? 'activo';
      let g = gestion.find((x) => x.kai_proyecto_id === k.id)
        ?? (k.notionId && gestion.find((x) => x.notion_id && x.notion_id.replace(/-/g, '') === k.notionId.replace(/-/g, '')))
        ?? gestion.find((x) => norm(x.nombre) === norm(k.nombre));
      if (g) {
        await db.query('UPDATE proyectos SET kai_proyecto_id = $2, estado = $3, actualizado_en = now() WHERE id = $1', [g.id, k.id, estado]);
        if (g.kai_proyecto_id !== k.id) r.unidos.push(`${k.nombre} → ${g.codigo} ${g.nombre}`);
      } else {
        const codigo = await nextCode(db, 'PRY');
        const id = (await db.query(`INSERT INTO proyectos (codigo, nombre, estado, cliente_id, fecha_inicio, fecha_fin, kai_proyecto_id, fuente)
          VALUES ($1, $2, $3, $4, $5, $6, $7, 'kai') RETURNING id`, [codigo, k.nombre, estado, /onboarding|^kai$/i.test(k.nombre) ? bonsight : null, k.inicio, k.fin, k.id])).rows[0].id;
        g = { id, codigo, nombre: k.nombre };
        gestion.push({ ...g, kai_proyecto_id: k.id });
        r.nuevos.push(`${codigo} ${k.nombre}`);
        await audit(db, { usuarioId, entidad: 'proyecto', entidadId: id, accion: 'importar', despues: { codigo, nombre: k.nombre, origen: 'kai' } });
      }
      await db.query("DELETE FROM asignaciones WHERE proyecto_id = $1 AND fuente = 'kai'", [g.id]);
      for (const p of k.equipo) {
        const c = colabDe(p);
        if (!c) { r.sinColaborador.push(`${p.nombre} (${k.nombre})`); continue; }
        await db.query("INSERT INTO asignaciones (proyecto_id, colaborador_id, fuente) VALUES ($1, $2, 'kai')", [g.id, c.id]);
        r.asignaciones++;
      }
    }
  });
  return r;
}
