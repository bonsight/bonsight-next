'use client';

import { useState } from 'react';

// Campo de contraseña con el «ojito» para mostrarla u ocultarla. Recibe las mismas props que un
// <input> (name, id, value, onChange, autoComplete…); solo controla el type.
export default function KaiNextPasswordInput(props) {
  const [show, setShow] = useState(false);
  return (
    <span className="knx-pw">
      <input {...props} type={show ? 'text' : 'password'} />
      <button
        type="button"
        className="knx-pw-eye"
        aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}
        aria-pressed={show}
        tabIndex={-1}
        onClick={() => setShow((v) => !v)}
      >
        {show ? (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7a12.4 12.4 0 0 1-3.2 4.3M6.6 6.6C4.4 8 2.8 10 2 12c1 2.5 5 7 10 7a9.6 9.6 0 0 0 4.4-1.1" /></svg>
        ) : (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
        )}
      </button>
    </span>
  );
}
