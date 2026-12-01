import { ruta } from '@/lib/gestion/api';
import { actualizarPropuesta } from '@/lib/gestion/comercial';

export const PATCH = ruta(({ params, body, usuario }) => actualizarPropuesta(Number(params.id), body, usuario.id));
