'use client';

import { useState } from 'react';

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '·';
}

// Personas de una tarea de Seguimiento: Responsable (una), Colaboradores y En copia. Cada persona
// va en un solo grupo; elegir a alguien en otro grupo lo mueve. Se guarda como
// responsables = [responsable, ...colaboradores] y enCopia (ver lib/kaiNext/projects.js).
const PEOPLE_GROUPS = [
  { key: 'resp', label: 'Responsable', help: 'Responde por la tarea. Solo una persona.', empty: 'Sin responsable', add: '+ Asignar', change: 'Cambiar' },
  { key: 'col', label: 'Colaboradores', help: 'Trabajan en la tarea junto al responsable.', empty: 'Sin colaboradores', add: '+ Agregar' },
  { key: 'cc', label: 'En copia', help: 'Ven el avance, comentan y reciben avisos.', empty: 'Nadie en copia', add: '+ Poner en copia' },
];
const GROUP_WHERE = { resp: 'Responsable', col: 'Colaborador', cc: 'En copia' };

export default function TaskPeopleGroups({ people, value, onChange, disabled }) {
  const [open, setOpen] = useState(null);
  const [q, setQ] = useState('');
  const nameOf = (id) => people.find((p) => p.id === id)?.name ?? 'Persona sin acceso';
  const whereOf = (id) => (value.resp === id ? 'resp' : value.col.includes(id) ? 'col' : value.cc.includes(id) ? 'cc' : null);
  const idsOf = (k) => (k === 'resp' ? (value.resp ? [value.resp] : []) : value[k]);
  const move = (id, to) => {
    const next = { resp: value.resp === id ? null : value.resp, col: value.col.filter((x) => x !== id), cc: value.cc.filter((x) => x !== id) };
    if (to === 'resp') {
      if (next.resp && next.resp !== id) next.col = [...next.col, next.resp]; // el anterior pasa a colaborar
      next.resp = id;
    } else next[to] = [...next[to], id];
    onChange(next);
    setOpen(null);
    setQ('');
  };
  const remove = (k, id) => onChange({ ...value, ...(k === 'resp' ? { resp: null } : { [k]: value[k].filter((x) => x !== id) }) });
  const needle = q.trim().toLowerCase();

  return (
    <section className="knx-tpg" aria-labelledby="knx-tpg-t">
      <div className="knx-tpg-head"><h3 id="knx-tpg-t">Personas</h3><span>Cada persona va en un solo grupo</span></div>
      {PEOPLE_GROUPS.map((g) => {
        const ids = idsOf(g.key);
        const isOpen = open === g.key;
        const avail = people.filter((p) => !ids.includes(p.id) && (!needle || (p.name || '').toLowerCase().includes(needle)));
        return (
          <div key={g.key} className="knx-tpg-row">
            <div><div className="knx-tpg-label">{g.label}</div><div className="knx-tpg-help">{g.help}</div></div>
            <div className="knx-tpg-main">
              <div className="knx-tpg-chips">
                {ids.map((id) => (
                  <span key={id} className={`knx-tpg-chip${g.key === 'resp' ? ' knx-tpg-chip--main' : ''}`}>
                    <span className="knx-tpg-av" aria-hidden="true">{initials(nameOf(id))}</span>{nameOf(id)}
                    {!disabled && <button type="button" aria-label={`Quitar a ${nameOf(id)}`} onClick={() => remove(g.key, id)}>×</button>}
                  </span>
                ))}
                {!ids.length && <span className="knx-tpg-empty">{g.empty}</span>}
                {!disabled && (
                  <button type="button" className="knx-tpg-add" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : g.key); setQ(''); }}>
                    {g.key === 'resp' && ids.length ? g.change : g.add}
                  </button>
                )}
              </div>
              {isOpen && (
                <div className="knx-tpg-pick">
                  <label htmlFor={`tpg-${g.key}`} className="knx-sr-only">Buscar persona</label>
                  <input id={`tpg-${g.key}`} className="knx-dlg-input" placeholder="Buscar persona…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus
                    onKeyDown={(e) => { if (e.key === 'Escape') setOpen(null); }} />
                  <ul>
                    {avail.slice(0, 10).map((p) => {
                      const w = whereOf(p.id);
                      return (
                        <li key={p.id}>
                          <button type="button" onClick={() => move(p.id, g.key)}>
                            <span className="knx-tpg-av knx-tpg-av--muted" aria-hidden="true">{initials(p.name)}</span>
                            <span className="knx-tpg-name">{p.name || p.email}</span>
                            {w && <span className="knx-tpg-from">Mover desde {GROUP_WHERE[w]}</span>}
                          </button>
                        </li>
                      );
                    })}
                    {!avail.length && <li className="knx-tp-empty">{needle ? 'Nadie coincide.' : 'No hay más personas.'}</li>}
                  </ul>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}

