// Adaptador: lo único de afuera que Gestión usa para contraseñas y sesiones firmadas.
// Al separar el repo, copiar lib/shared/authCrypto.js aquí.
export { hashPassword, verifyPassword, signSessionToken, verifySessionToken } from '@/lib/shared/authCrypto';
