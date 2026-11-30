// Adaptador: registra el consumo de Claude de Gestión en el mismo tablero de costos de IA de Kai
// (/kai/admin/costs). Al separar el repo, reemplazar por el registro propio.
import { trackUsage } from '@/lib/kai/usage';

export function registrarConsumo({ feature, model, usage, actorId, actorName }) {
  return trackUsage({ tenant: 'gestion', product: 'gestion', feature, model, usage, actorId, actorName }).catch(() => {});
}
