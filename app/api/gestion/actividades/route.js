import { ruta } from '@/lib/gestion/api';
import { registrarActividad } from '@/lib/gestion/comercial';

export const POST = ruta(({ body, usuario }) => registrarActividad(body, usuario.id), { roles: ['founder', 'comercial', 'lider'] });
