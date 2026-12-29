// Labs en modo solo lectura para los tenants que ya pasaron a Kai (Sesuveca desde 2026-11-19): se
// puede consultar todo, pero ya no se carga ni se modifica nada, porque el trabajo sigue en Kai.
// Pasó que un ingeniero cargó gastos en Labs en vez de Kai (2026-12-23). Lo usan todas las rutas de
// escritura de app/api/labs/[tenant]/… (salvo salir, el propio perfil, el tutorial, marcar novedades
// como vistas, el resumen con IA y transcribir voz, que no tocan los datos de los proyectos).
export const LABS_READ_ONLY_TENANTS = ['sesuveca'];

export function isLabsReadOnly(tenant) {
  return LABS_READ_ONLY_TENANTS.includes(tenant);
}

export function labsReadOnlyResponse(tenant) {
  if (!isLabsReadOnly(tenant)) return null;
  return Response.json({
    error: `Labs ahora es solo de consulta: este proyecto se gestiona en Kai (kai.bonsight.co/${tenant}). Carga ahí tus cambios.`,
    readOnly: true,
  }, { status: 403 });
}
