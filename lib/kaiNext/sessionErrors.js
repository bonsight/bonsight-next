// Errores de una sesión de Kai tal como los ve el usuario: sin detalle técnico. Lo usan el
// servidor (lo que se guarda y lo que dice el correo) y la UI (sesiones viejas que quedaron con el
// mensaje técnico guardado). Sin imports de servidor: se usa también en componentes cliente.

export const NOT_ADMITTED = 'Kai no llegó a grabar: nadie lo admitió en la reunión o la reunión no ocurrió.';
export const NOT_TRANSCRIBED = 'No se pudo transcribir la grabación.';
export const GENERIC = 'No se pudo procesar la grabación.';

// Sub-códigos de bot.fatal de Recall que tienen una explicación clara.
const FATAL = {
  bot_kicked_from_waiting_room: 'Kai no llegó a grabar: lo sacaron de la sala de espera.',
  timeout_exceeded_waiting_room: NOT_ADMITTED,
  timeout_exceeded_noone_joined: 'Kai no llegó a grabar: nadie entró a la reunión.',
  bot_kicked_from_call: 'Sacaron a Kai de la reunión antes de que terminara.',
  meeting_not_found: 'Kai no encontró la reunión: revisa el enlace.',
  meeting_not_started: 'Kai no llegó a grabar: la reunión no había empezado.',
};

// Los que no se arreglan reintentando: no hubo grabación.
export const isNoRecording = (msg) => msg === NOT_ADMITTED || Object.values(FATAL).includes(msg) || msg === NOT_TRANSCRIBED;

export function friendlySessionError(msg) {
  if (!msg) return GENERIC;
  if (FATAL[msg]) return FATAL[msg];
  if (msg === NOT_ADMITTED || msg === NOT_TRANSCRIBED || Object.values(FATAL).includes(msg)) return msg;
  if (/no pudo transcribir/i.test(msg)) return NOT_TRANSCRIBED;
  if (/no lo admitió|nadie lo admitió/i.test(msg)) return NOT_ADMITTED;
  return GENERIC;
}
