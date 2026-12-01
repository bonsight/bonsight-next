'use client';

import { usePathname } from 'next/navigation';

// Módulos del spec. Los que aún no existen se muestran como «Pronto» (no navegan).
const ITEMS = [
  { href: '', label: 'Dirección' },
  { href: '/clientes', label: 'Clientes' },
  { href: '/comercial', label: 'Comercial' },
  { href: '/operaciones', label: 'Operaciones' },
  { href: '/finanzas', label: 'Finanzas' },
  { href: '/por-clasificar', label: 'Por clasificar', badge: true },
  { href: '/costos', label: 'Estructura de costos' },
  { href: '/cierre', label: 'Cierre mensual' },
];

export default function GestionNav({ base, pendientes }) {
  const path = usePathname().replace(/^\/gestion/, '') || '';
  return (
    <div className="gx-nav">
      {ITEMS.map((it) => {
        if (it.pronto) return <span key={it.label} className="gx-nav-item gx-nav-item--off">{it.label}<span className="gx-pronto">Pronto</span></span>;
        const active = it.href === '' ? path === '' || path === '/' : path.startsWith(it.href);
        return (
          <a key={it.label} href={`${base}${it.href}` || '/'} className={`gx-nav-item${active ? ' gx-nav-item--on' : ''}`} aria-current={active ? 'page' : undefined}>
            {it.label}
            {it.badge && pendientes > 0 && <span className="gx-badge">{pendientes}</span>}
          </a>
        );
      })}
    </div>
  );
}
