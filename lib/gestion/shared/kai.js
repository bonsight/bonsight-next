// Adaptador de SOLO LECTURA hacia Kai: proyectos de un tenant y su equipo. Es el único punto en que
// Gestión toca código de Kai. Al separar el repo se reemplaza por una llamada a una API de Kai.
import { listProjects } from '@/lib/kaiNext/projects';
import { listTenantUsers } from '@/lib/kai/tenantUsers';

export async function proyectosKai(tenant = 'bonsight') {
  const [proyectos, usuarios] = await Promise.all([listProjects(tenant), listTenantUsers(tenant)]);
  const persona = Object.fromEntries(usuarios.map((u) => [u.id, u]));
  return proyectos.map((p) => ({
    id: p.id,
    nombre: p.name,
    estado: p.status ?? 'activo',
    tipo: p.projectKind ?? p.type ?? null,
    cliente: p.clienteName ?? null,
    notionId: p.notionProyectoId ?? null,
    inicio: p.fechaInicioProyecto ?? null,
    fin: p.fechaFinProyecto ?? null,
    equipo: (p.supervisorIds ?? []).map((id) => persona[id]).filter(Boolean)
      .map((u) => ({ nombre: u.name ?? [u.firstName, u.lastName].filter(Boolean).join(' '), email: u.email ?? null })),
  }));
}
