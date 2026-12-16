import { verifyChatToken, unreadTotal } from '@/lib/kaiNext/teamChat';
import { fullAuth } from '../_shared';

// Contador de mensajes sin leer para el sidebar. Con pase firmado no lee la sesión; sin él (o
// vencido) valida la sesión una vez y devuelve un pase nuevo para las siguientes.
export async function GET(req, { params }) {
  const { tenant } = await params;
  let email = verifyChatToken(tenant, req.headers.get('x-chat-token'));
  let token = null;
  if (!email) {
    const auth = await fullAuth(tenant);
    if (auth.error) return Response.json({ total: 0 });
    email = auth.me.email;
    token = auth.token;
  }
  return Response.json({ total: await unreadTotal(tenant, email), ...(token ? { token } : {}) });
}
