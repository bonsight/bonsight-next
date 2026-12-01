import { ruta } from '@/lib/gestion/api';
import { crearPropuesta } from '@/lib/gestion/comercial';

export const POST = ruta(({ params, body, usuario }) => crearPropuesta(Number(params.id), body, usuario.id));
