import pg from 'pg';

const { Pool, types } = pg;
// DATE como texto 'YYYY-MM-DD' (no como Date de JS, que lo corre de zona horaria).
types.setTypeParser(1082, (v) => v);

// Postgres propio de Gestión (Neon). Una sola instancia de pool por proceso: en Vercel cada
// función reutiliza la suya mientras está caliente. Montos SIEMPRE en centavos (bigint).
let pool;
function getPool() {
  if (pool) return pool;
  const connectionString = process.env.GESTION_DATABASE_URL || process.env.GESTION_DATABASE_DATABASE_URL;
  if (!connectionString) throw new Error('Falta GESTION_DATABASE_DATABASE_URL.');
  pool = new Pool({ connectionString, max: 5, ...(connectionString.includes('localhost') ? { ssl: false } : {}) });
  return pool;
}

export async function query(text, params = []) {
  return getPool().query(text, params);
}

// Transacción: fn recibe un cliente con .query; si lanza, se hace rollback.
export async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Auditoría: todo cambio queda registrado (regla 7). `db` puede ser el cliente de una tx.
export async function audit(db, { usuarioId, entidad, entidadId, accion, antes = null, despues = null }) {
  await db.query(
    'INSERT INTO auditoria (usuario_id, entidad, entidad_id, accion, antes, despues) VALUES ($1, $2, $3, $4, $5, $6)',
    [usuarioId ?? null, entidad, String(entidadId), accion, antes, despues],
  );
}

// Código legible por prefijo (CLI-0004, OPO-0012…), atómico.
export async function nextCode(db, prefijo) {
  const { rows } = await db.query(
    `INSERT INTO codigos (prefijo, ultimo) VALUES ($1, 1)
     ON CONFLICT (prefijo) DO UPDATE SET ultimo = codigos.ultimo + 1
     RETURNING ultimo`,
    [prefijo],
  );
  return `${prefijo}-${String(rows[0].ultimo).padStart(4, '0')}`;
}

// Reserva n códigos consecutivos de una vez (importaciones en lote).
export async function reserveCodes(db, prefijo, n) {
  const { rows } = await db.query(
    `INSERT INTO codigos (prefijo, ultimo) VALUES ($1, $2)
     ON CONFLICT (prefijo) DO UPDATE SET ultimo = codigos.ultimo + $2
     RETURNING ultimo`,
    [prefijo, n],
  );
  const fin = rows[0].ultimo;
  return Array.from({ length: n }, (_, i) => `${prefijo}-${String(fin - n + 1 + i).padStart(4, '0')}`);
}
