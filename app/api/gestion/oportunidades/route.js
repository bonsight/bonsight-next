import { ruta } from '@/lib/gestion/api';
import { crearOportunidad } from '@/lib/gestion/comercial';

export const POST = ruta(({ body, usuario }) => crearOportunidad(body, usuario.id));
