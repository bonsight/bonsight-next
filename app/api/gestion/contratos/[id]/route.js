import { ruta } from '@/lib/gestion/api';
import { actualizarContrato } from '@/lib/gestion/comercial';

export const PATCH = ruta(({ params, body, usuario }) => actualizarContrato(Number(params.id), body, usuario.id));
