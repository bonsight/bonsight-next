import { ruta } from '@/lib/gestion/api';
import { propuestaDeCierre, ganarOportunidad } from '@/lib/gestion/comercial';

// GET: lo que el sistema propone crear al ganar (contrato y proyecto). POST: lo confirmado.
export const GET = ruta(({ params }) => propuestaDeCierre(Number(params.id)));
export const POST = ruta(({ params, body, usuario }) => ganarOportunidad(Number(params.id), body, usuario.id));
