import { isLabsAdminAuthorized } from '@/lib/labs/auth';
import { updateUser, deleteUser, resetUserCredentials, setUserCredentials, sanitizeUser } from '@/lib/labs/users';
import { labsReadOnlyResponse } from '@/lib/labs/readOnly';

export async function PATCH(req, { params }) {
  const { tenant, userId } = await params;
  const readOnly = labsReadOnlyResponse(tenant);
  if (readOnly) return readOnly;
  if (!(await isLabsAdminAuthorized())) {
    return Response.json({ error: 'No autorizado.' }, { status: 401 });
  }
  const { name, role, active, email, resetCredentials, setCredentials } = await req.json();
  try {
    // Recuperación manual: borra usuario/contraseña, vuelve a quedar sin credenciales hasta
    // que el admin le asigne unas nuevas (setCredentials). No se combina con el resto de los
    // campos en la misma llamada.
    if (resetCredentials) {
      const user = await resetUserCredentials(tenant, userId);
      return Response.json({ ok: true, user: sanitizeUser(user, { includeCredentials: true }) });
    }
    // El admin le pone usuario+contraseña directo a la persona (nueva o después de un reset) —
    // reemplaza el viejo flujo de "código personal + autoservicio".
    if (setCredentials) {
      const user = await setUserCredentials(tenant, userId, setCredentials);
      return Response.json({ ok: true, user: sanitizeUser(user, { includeCredentials: true }) });
    }
    const user = await updateUser(tenant, userId, { name, role, active, email });
    return Response.json({ ok: true, user: sanitizeUser(user, { includeCredentials: true }) });
  } catch (err) {
    return Response.json({ error: err.message || 'No se pudo actualizar.' }, { status: 400 });
  }
}

export async function DELETE(req, { params }) {
  const { tenant, userId } = await params;
  const readOnly = labsReadOnlyResponse(tenant);
  if (readOnly) return readOnly;
  if (!(await isLabsAdminAuthorized())) {
    return Response.json({ error: 'No autorizado.' }, { status: 401 });
  }
  await deleteUser(tenant, userId);
  return Response.json({ ok: true });
}
