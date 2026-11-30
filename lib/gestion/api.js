// Envoltura común de las rutas de Gestión: usuario con rol, body JSON y errores como 400.
import { apiUsuario } from './auth.js';

export function ruta(fn, { roles = ['founder', 'comercial'] } = {}) {
  return async (req, ctx) => {
    const { usuario, error } = await apiUsuario({ roles });
    if (error) return error;
    let body = {};
    if (req.method !== 'GET') { try { body = await req.json(); } catch { return Response.json({ error: 'Body inválido.' }, { status: 400 }); } }
    try {
      const params = ctx?.params ? await ctx.params : {};
      return Response.json((await fn({ body, params, usuario, req })) ?? { ok: true });
    } catch (err) {
      return Response.json({ error: err.message }, { status: 400 });
    }
  };
}
