'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import BookingPanel from './BookingPanel';

// El agendador propio (BookingPanel) como modal, para abrirlo encima de cualquier página: /consulta
// y el widget flotante. Va en un portal a <body> porque el panel del widget usa transform, y un
// position:fixed dentro de un transform queda atrapado en ese contenedor.
export default function BookingModal({ open, onClose, locale, ...panelProps }) {
  const [montado, setMontado] = useState(false);
  useEffect(() => setMontado(true), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = overflow; window.removeEventListener('keydown', onKey); };
  }, [open, onClose]);

  if (!open || !montado) return null;
  const en = locale === 'en';
  return createPortal(
    <div className="book-modal" role="dialog" aria-modal="true" aria-label={en ? 'Schedule a call' : 'Agendar llamada'} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="book-modal-dialog">
        <button type="button" className="book-modal-close" onClick={onClose} aria-label={en ? 'Close' : 'Cerrar'}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
        </button>
        <BookingPanel locale={locale} {...panelProps} />
      </div>
    </div>,
    document.body,
  );
}
