import { sendEmail as gmailSend } from '@/lib/labs/gmail';

// Adaptador de correo transaccional (enlace de acceso, avisos). Hoy usa la misma cuenta de Gmail
// API que Kai; al separar el repo se reemplaza solo este archivo.
export function sendEmail({ to, subject, html }) {
  return gmailSend({ to, subject, html, fromName: 'Kai Gestión' });
}
