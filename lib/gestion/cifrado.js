import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Datos sensibles de colaboradores (DNI, banco, cuenta): AES-256-GCM con GESTION_ENCRYPTION_KEY
// (64 hex). Formato guardado: "v1:<iv b64>:<tag b64>:<datos b64>". Sin la clave no se recuperan:
// la clave tiene que estar respaldada fuera del repo.
function clave() {
  const hex = process.env.GESTION_ENCRYPTION_KEY;
  if (!hex || !/^[0-9a-f]{64}$/i.test(hex)) throw new Error('Falta GESTION_ENCRYPTION_KEY (64 caracteres hex).');
  return Buffer.from(hex, 'hex');
}

export function cifrar(obj) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', clave(), iv);
  const datos = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), datos.toString('base64')].join(':');
}

export function descifrar(texto) {
  const [v, iv, tag, datos] = String(texto).split(':');
  if (v !== 'v1') throw new Error('Formato de cifrado desconocido.');
  const d = createDecipheriv('aes-256-gcm', clave(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(datos, 'base64')), d.final()]).toString('utf8'));
}
