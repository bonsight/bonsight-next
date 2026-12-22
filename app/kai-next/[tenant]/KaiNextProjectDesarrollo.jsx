'use client';

import { useState, useEffect, useRef } from 'react';
import KaiNextConfirmDialog from './KaiNextConfirmDialog';
import { KaiNextColaboradoresPicker, KaiNextCollabAvatars, colaboradorOptions, sameColaboradores } from './KaiNextColaboradores';
import { useSidePanelClose } from '@/lib/kaiNext/useSidePanelClose';
import KaiNextProjectRepos from './KaiNextProjectRepos';
import KaiNextProjectCommits from './KaiNextProjectCommits';
import { sortByOrder, dropsBefore, computeDropOrder } from '@/lib/kaiNext/dragOrder';
import { ItemFeedback } from './KaiNextProjectTabs';

// Proyecto de Desarrollo: iniciativas, épicas, tareas y sprints viven en Kai
// (lib/kaiNext/devStore.js). Hasta noviembre de 2026 vivían en Notion; lo migrado conserva su id.

const FASE_OPTIONS = ['Preparación', 'Análisis', 'Diseño', 'Desarrollo', 'Pruebas', 'Producción', 'Monitoreo y Cierre'];
const FASE_COLORS = {
  'Preparación': '#9CA3AF', 'Análisis': '#A47148', 'Diseño': '#A78BFA', 'Desarrollo': '#60A5FA',
  'Pruebas': '#FBBF24', 'Producción': '#34D399', 'Monitoreo y Cierre': '#6B7280',
};

// Status guardado (ver STATUS_COLUMNS en lib/kaiNext/devStore.js) → etiqueta/clase visual.
const STATUS_LABELS = { Backlog: 'Backlog', 'Not started': 'Por hacer', 'In progress': 'En curso', 'In Review': 'En revisión', Done: 'Hecho' };
const STATUS_BADGE_CLASS = { Done: 'knx-badge--active', 'In progress': 'knx-badge--progress', Backlog: 'knx-badge--off' };

// Mismos valores que ya usa el tablero real de Sprints (KaiNextSprints.jsx) — createTask ya los
// acepta todos, acá solo faltaba exponerlos en los formularios y tarjetas de este tablero.
const PRIORITIES = ['Alta', 'Media', 'Baja'];
const TASK_TYPES = ['Desarrollo', 'Soporte', 'Bug', 'Mejora', 'Reunión'];
const SEVERITIES = ['Crítica', 'Alta', 'Media', 'Baja'];
const SEVERITY_APPLIES_TO = new Set(['Bug']);

// Convierte el archivo elegido a base64 y lo sube a la carpeta "Entregables" del proyecto (ver
// uploadEntregableToDrive en lib/kaiNext/projects.js) — usado tanto desde DevTaskDetailPanel
// como desde EditEpicaForm, de ahí vivir acá arriba en vez de adentro de uno de los dos.
function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function uploadEntregableFile(tenant, projectId, file) {
  const data = await readFileAsBase64(file);
  const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/entregable-upload`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: file.name, mimeType: file.type, data }),
  });
  const payload = await res.json();
  if (!res.ok) throw new Error(payload.error || 'No se pudo subir el archivo.');
  return payload.entregable;
}

// "2026-09-07" sin forzar UTC se interpreta como medianoche UTC y renderiza en la hora LOCAL
// del navegador — en cualquier timezone detrás de UTC (toda Latinoamérica) eso corre la fecha
// un día para atrás (6 sept en vez de 7 sept). Mismo fix que ya usa formatShortDate más abajo.
function fmtDate(iso) {
  if (!iso) return null;
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('es', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '·';
}

function truncateText(text, max) {
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max).trim()}…` : text;
}

function NotionLinkIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><path d="M15 3h6v6M10 14 21 3" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" />
    </svg>
  );
}

// Tarjeta compartida por Tablero y el tab Sprints — misma estructura/clases que TaskCard del
// tablero real (KaiNextSprints.jsx), para que una tarea se vea igual en los dos lugares.
function DevTaskCard({ task, columns, onOpen, onStatusChange, statusDisabled = false, draggable, onDragStart, onDragEnd, dragging, entering, shake, showStatusSelect = true, allTasks, dropIndicator, onDragOverCard, onDropCard }) {
  const [childrenOpen, setChildrenOpen] = useState(false);
  const hasDates = task.startDate || task.dueDate;
  const vencida = task.status !== 'Done' && !!task.dueDate && task.dueDate < new Date().toISOString().slice(0, 10);
  const children = task.childIds?.length ? task.childIds.map((id) => allTasks?.find((t) => t.id === id)).filter(Boolean) : [];
  const childrenDone = children.filter((c) => c.status === 'Done').length;
  return (
    <div
      className={`knx-board-card${dragging ? ' knx-board-card--dragging' : ''}${entering ? ' knx-board-card--entering' : ''}${shake ? ' knx-board-card--shake' : ''}${dropIndicator ? ` knx-board-card--over-${dropIndicator}` : ''}`}
      onClick={() => onOpen(task.id)}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOverCard}
      onDrop={onDropCard}
    >
      <div className="knx-board-card-top">
        {task.outOfPlan ? <span className="knx-board-card-flag">Fuera de plan</span> : <span />}
        {task.url && (
          <a className="knx-board-card-icon-btn" href={task.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title="Abrir en Notion">
            <NotionLinkIcon />
          </a>
        )}
      </div>
      <p className="knx-board-card-title">{task.title}</p>
      {task.description && <p className="knx-board-card-desc">{truncateText(task.description, 90)}</p>}
      <div className="knx-board-card-tags">
        {task.taskType && <span className="knx-board-tag">{task.taskType}</span>}
        {task.priority && <span className={`knx-board-tag knx-board-tag--priority-${task.priority.toLowerCase()}`}>{task.priority}</span>}
        {task.severity && <span className="knx-board-tag knx-board-tag--severity">{task.severity}</span>}
      </div>
      {hasDates && (
        <div className="knx-board-card-dates">
          {task.startDate ? fmtDate(task.startDate) : '—'} → {task.dueDate ? fmtDate(task.dueDate) : '—'}
          {vencida && <span className="knx-board-card-overdue">Vencida</span>}
        </div>
      )}
      <div className="knx-board-card-foot">
        <span className="knx-board-card-resp">
          <span className={`knx-board-card-avatar${task.responsableName ? '' : ' knx-board-card-avatar--empty'}`}>
            {task.responsableName ? initials(task.responsableName) : ''}
          </span>
          {task.responsableName ?? 'Sin asignar'}
          <KaiNextCollabAvatars colaboradores={task.colaboradores} />
        </span>
        {task.estimatedHours != null && <span className="knx-board-card-hours">{task.estimatedHours}h</span>}
      </div>
      {showStatusSelect && (
        <select className="knx-board-card-status" value={task.status} disabled={statusDisabled} onClick={(e) => e.stopPropagation()} onChange={(e) => onStatusChange(task, e.target.value)}>
          {columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      {children.length > 0 && (
        <>
          <button
            type="button"
            className="knx-board-card-children"
            onClick={(e) => { e.stopPropagation(); setChildrenOpen((v) => !v); }}
          >
            {childrenOpen ? '▾' : '▸'} {childrenDone}/{children.length} subtareas
          </button>
          {childrenOpen && (
            <div className="knx-board-card-children-list" onClick={(e) => e.stopPropagation()}>
              {children.map((c) => (
                <div key={c.id} className="knx-board-card-child-row">
                  <button
                    type="button"
                    className={`knx-board-card-child-check${c.status === 'Done' ? ' knx-board-card-child-check--done' : ''}`}
                    aria-label={c.status === 'Done' ? 'Marcar como pendiente' : 'Marcar como hecha'}
                    onClick={() => onStatusChange(c, c.status === 'Done' ? 'Not started' : 'Done')}
                  />
                  <span className={`knx-board-card-child-title${c.status === 'Done' ? ' knx-board-card-child-title--done' : ''}`} onClick={() => onOpen(c.id)}>
                    {c.title}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// Commits que el equipo formalizó para esta tarea o sus subtareas (pestaña Commits). Se recargan
// al abrir la tarea; no consulta GitHub.
function TaskCommits({ tenant, projectId, task, subtasks }) {
  const [items, setItems] = useState(null);
  const [openId, setOpenId] = useState(null);
  const ids = [task.id, ...subtasks.map((c) => c.id)];
  const idsKey = ids.join(',');

  useEffect(() => {
    let alive = true;
    fetch(`/api/kai-next/${tenant}/projects/${projectId}/commits/formalizations?taskIds=${encodeURIComponent(idsKey)}`)
      .then((r) => (r.ok ? r.json() : { formalizations: [] }))
      .then((d) => { if (alive) setItems(d.formalizations ?? []); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [tenant, projectId, idsKey]);

  if (items === null) return null;
  const titleOf = new Map(subtasks.map((c) => [c.id, c.title]));
  const commitCount = items.reduce((n, f) => n + f.commits.length, 0);

  return (
    <div className="knx-board-field">
      <label>Código formalizado{commitCount ? ` (${items.filter((f) => f.pr).length ? `${items.filter((f) => f.pr).length} PR · ` : ''}${commitCount} commit${commitCount === 1 ? '' : 's'})` : ''}</label>
      {!items.length ? (
        <p className="knx-canvas-ficha-progress" style={{ margin: 0 }}>Todavía no hay código formalizado para esta tarea. Se formaliza en la pestaña Pull requests.</p>
      ) : (
        <div className="knx-task-commits">
          {items.map((f) => {
            const viaSubtask = !f.taskIds.includes(task.id) ? f.taskIds.map((id) => titleOf.get(id)).filter(Boolean) : [];
            const open = openId === f.id;
            return (
              <div key={f.id} className="knx-task-commit">
                <button type="button" className="knx-task-commit-head" onClick={() => setOpenId(open ? null : f.id)}>
                  <span className="knx-task-commit-summary">{open ? '▾' : '▸'} {f.summary}</span>
                  <span className="knx-task-commit-meta">
                    {f.by ? `${f.by} · ` : ''}{new Date(f.at).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}
                  </span>
                </button>
                {viaSubtask.length > 0 && <div className="knx-task-commit-meta">Por la subtarea: {viaSubtask.join(', ')}</div>}
                <div className="knx-task-commit-shas">
                  {f.pr && <a href={f.pr.url} target="_blank" rel="noreferrer" title={f.pr.title}>PR #{f.pr.number}</a>}
                  {f.commits.map((c) => (
                    <a key={c.sha} href={c.url} target="_blank" rel="noreferrer" title={c.message}>{c.shortSha}</a>
                  ))}
                  <span className="knx-task-commit-meta">{f.repo}</span>
                </div>
                {open && (
                  <div className="knx-task-commit-body">
                    <p>{f.description}</p>
                    {f.commits.map((c) => (
                      <div key={c.sha} className="knx-task-commit-meta">{c.shortSha} · {c.author} · {c.message}</div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Panel de detalle/edición de una tarea — mismos campos/acciones que TaskDetailPanel del
// tablero real, pegando a /dev/board en vez de /board.
// canManage: Supervisor del proyecto. canEdit: la tarea es suya (estado, descripción, fechas, horas
// y entregables). canDelete: Supervisor, o la creó y no empezó. canEditTask: para sus subtareas.
function DevTaskDetailPanel({ tenant, projectId, task, equipo, canManage, canEdit = canManage, canDelete = canManage, canEditTask = () => canEdit, columns, onClose, onAction, onRemove, allTasks, onCreateSubtask, onToggleSubtask, onOpenSubtask }) {
  const [closing, handleClose] = useSidePanelClose(onClose);
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? '');
  const [taskType, setTaskType] = useState(task.taskType ?? '');
  const [priority, setPriority] = useState(task.priority ?? '');
  const [severity, setSeverity] = useState(task.severity ?? '');
  const [responsableId, setResponsableId] = useState(task.responsableId ?? '');
  // Asignar a alguien nuevo crea su registro en Talento y cambia el ID: se sincroniza al recargar.
  useEffect(() => { setResponsableId(task.responsableId ?? ''); }, [task.responsableId]);
  const [colaboradorIds, setColaboradorIds] = useState(task.colaboradorIds ?? []);
  const colaboradoresKey = (task.colaboradorIds ?? []).join();
  useEffect(() => { setColaboradorIds(task.colaboradorIds ?? []); }, [colaboradoresKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Quien pasa a ser responsable deja de contar como colaborador.
  const colaboradoresFinal = colaboradorIds.filter((id) => id !== responsableId);
  // Una tarea ya asignada a alguien fuera del equipo conserva a esa persona como opción, para
  // que guardar otro campo no la deje sin responsable.
  const responsableOptions = task.responsableId && !(equipo ?? []).some((p) => p.id === task.responsableId)
    ? [{ id: task.responsableId, name: task.responsableName ?? 'Responsable actual' }, ...(equipo ?? [])]
    : (equipo ?? []);
  const [startDate, setStartDate] = useState(task.startDate ?? '');
  const [endDate, setEndDate] = useState(task.dueDate ?? '');
  const [estimatedHours, setEstimatedHours] = useState(task.estimatedHours ?? '');
  const [actualHours, setActualHours] = useState(task.actualHours ?? '');
  const [entregables, setEntregables] = useState(task.entregables ?? []);
  const [newSubtask, setNewSubtask] = useState('');
  const [savingSubtask, setSavingSubtask] = useState(false);
  const [saving, setSaving] = useState(false);

  // Un solo botón "Guardar" para todos los campos de edición libre — Estado queda aparte,
  // inmediato, porque no es "editar un campo" sino disparar una transición con sus propias
  // validaciones (ver requestStatusChange/ScheduleModal/HoursModal en el padre).
  const dirty = title !== task.title || description !== (task.description ?? '') || taskType !== (task.taskType ?? '')
    || priority !== (task.priority ?? '') || severity !== (task.severity ?? '') || responsableId !== (task.responsableId ?? '')
    || !sameColaboradores(colaboradoresFinal, task.colaboradorIds)
    || startDate !== (task.startDate ?? '') || endDate !== (task.dueDate ?? '')
    || String(estimatedHours) !== String(task.estimatedHours ?? '') || String(actualHours) !== String(task.actualHours ?? '')
    || JSON.stringify(entregables) !== JSON.stringify(task.entregables ?? []);

  // El tablero tarda un momento en recargar después de guardar y mientras tanto `dirty` sigue en
  // true: la foto de lo guardado evita avisar de cambios pendientes que ya no lo son.
  const draftSignature = JSON.stringify([
    title, description, taskType, priority, severity, responsableId, startDate, endDate,
    String(estimatedHours), String(actualHours), entregables, colaboradoresFinal,
  ]);
  const [savedSignature, setSavedSignature] = useState(null);
  const hasPendingChanges = dirty && !saving && draftSignature !== savedSignature;
  const [pendingExit, setPendingExit] = useState(null);
  const requestExit = (exit) => {
    if (hasPendingChanges) setPendingExit(() => exit);
    else exit();
  };

  useEffect(() => {
    if (!hasPendingChanges) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasPendingChanges]);

  const saveAll = async () => {
    setSaving(true);
    try {
      const results = [];
      results.push(await onAction('update_task_details', {
        title: title.trim() || task.title, description, taskType, priority,
        severity: SEVERITY_APPLIES_TO.has(taskType) ? severity : '',
        entregables: entregables.filter((e) => e.label?.trim() || e.url?.trim()),
      }));
      results.push(await onAction('update_schedule', { startDate, endDate, estimatedHours: estimatedHours === '' ? null : Number(estimatedHours) }));
      if (responsableId !== (task.responsableId ?? '')) {
        results.push(await onAction('update_responsable', { responsableId: responsableId || null }));
      }
      if (!sameColaboradores(colaboradoresFinal, task.colaboradorIds)) {
        results.push(await onAction('update_colaboradores', { colaboradorIds: colaboradoresFinal }));
      }
      results.push(await onAction('update_actual_hours', { actualHours: actualHours === '' ? null : Number(actualHours) }));
      if (results.every(Boolean)) setSavedSignature(draftSignature);
    } finally {
      setSaving(false);
    }
  };

  const [uploadingEntregable, setUploadingEntregable] = useState(false);
  const [uploadErr, setUploadErr] = useState(null);

  const updateEntregable = (idx, field, value) => {
    setEntregables((prev) => prev.map((e, i) => (i === idx ? { ...e, [field]: value } : e)));
  };
  const addEntregable = () => setEntregables((prev) => [...prev, { label: '', url: '' }]);
  const removeEntregable = (idx) => setEntregables((prev) => prev.filter((_, i) => i !== idx));
  const uploadEntregable = async (file) => {
    if (!file) return;
    setUploadingEntregable(true);
    setUploadErr(null);
    try {
      const entregable = await uploadEntregableFile(tenant, projectId, file);
      setEntregables((prev) => [...prev, entregable]);
    } catch (e) {
      setUploadErr(e.message || 'No se pudo subir el archivo.');
    } finally {
      setUploadingEntregable(false);
    }
  };

  const parentTask = task.parentId ? allTasks?.find((t) => t.id === task.parentId) : null;
  const children = task.childIds?.length ? task.childIds.map((id) => allTasks?.find((t) => t.id === id)).filter(Boolean) : [];

  // Clic afuera del panel lo cierra — pero clickear otra tarjeta de tarea NO debe pasar por acá:
  // eso ya navega directo a la otra tarea (vía onOpen/setSelectedTaskId, con el key={task.id}
  // que fuerza el remount). Si este handler igual llamara onClose() en ese caso, se dispararían
  // dos renders separados (cerrar, después volver a abrir con la otra tarea) y se vería un
  // parpadeo — por eso se excluye explícitamente cualquier click dentro de una tarjeta.
  const panelRef = useRef(null);
  const pressStartedInside = useRef(false);
  const skipExitGuard = useRef(false);
  useEffect(() => {
    const onDocMouseDown = (e) => {
      pressStartedInside.current = !!panelRef.current?.contains(e.target);
      if (hasPendingChanges || e.target.closest('.knx-board-card')) return;
      if (panelRef.current && !panelRef.current.contains(e.target)) handleClose();
    };
    // Con cambios pendientes se frena el clic antes de que llegue a su destino (otra tarjeta, las
    // pestañas, el menú) y se repite tal cual si la persona decide descartar. Una selección de
    // texto que empieza en el panel y termina afuera también dispara un clic: esa no cuenta.
    const onDocClickCapture = (e) => {
      const startedInside = pressStartedInside.current;
      pressStartedInside.current = false;
      if (!hasPendingChanges || skipExitGuard.current || startedInside) return;
      if (panelRef.current?.contains(e.target) || e.target.closest('.knx-confirm-backdrop, .knx-ficha-share-backdrop')) return;
      e.preventDefault();
      e.stopPropagation();
      const target = e.target;
      setPendingExit(() => () => {
        skipExitGuard.current = true;
        target.click();
        skipExitGuard.current = false;
        if (!target.closest('.knx-board-card')) handleClose();
      });
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('click', onDocClickCapture, true);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('click', onDocClickCapture, true);
    };
  }, [handleClose, hasPendingChanges]);

  const addSubtask = async () => {
    if (!newSubtask.trim() || savingSubtask) return;
    setSavingSubtask(true);
    try {
      await onCreateSubtask(newSubtask.trim());
      setNewSubtask('');
    } finally {
      setSavingSubtask(false);
    }
  };

  return (
    <div className={`knx-side-panel${closing ? ' knx-side-panel--closing' : ''}`} ref={panelRef}>
      <KaiNextConfirmDialog
        open={!!pendingExit}
        title="Cambios sin guardar"
        message="Tienes cambios pendientes en esta tarea. Si sales ahora, se perderán."
        confirmLabel="Descartar cambios"
        onCancel={() => setPendingExit(null)}
        onConfirm={() => { const exit = pendingExit; setPendingExit(null); exit(); }}
      />
      <div className="knx-side-panel-header">
        <span className="knx-side-panel-title">Tarea</span>
        {task.url && (
          <a className="knx-block-ask" href={task.url} target="_blank" rel="noreferrer" style={{ marginLeft: 'auto', marginRight: 10 }}>
            <NotionLinkIcon /> Ver en Notion
          </a>
        )}
        <button type="button" className="knx-side-panel-close" onClick={() => requestExit(() => handleClose())} aria-label="Cerrar">×</button>
      </div>
      <div className="knx-side-panel-thread knx-board-detail-body">
        {parentTask && (
          <p className="knx-board-detail-meta">
            Subtarea de: <a onClick={() => requestExit(() => onOpenSubtask(parentTask.id))}>{parentTask.title}</a>
          </p>
        )}
        <div className="knx-board-field">
          <label>Título</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={!canManage} />
        </div>
        <div className="knx-board-field">
          <label>Descripción</label>
          <textarea rows={8} value={description} onChange={(e) => setDescription(e.target.value)} disabled={!canEdit} />
        </div>
        <div className="knx-board-field-row">
          <div className="knx-board-field">
            <label>Tipo</label>
            <select value={taskType} onChange={(e) => setTaskType(e.target.value)} disabled={!canManage}>
              <option value="">Sin definir</option>
              {TASK_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div className="knx-board-field">
            <label>Prioridad</label>
            <select value={priority} onChange={(e) => setPriority(e.target.value)} disabled={!canManage}>
              <option value="">Sin definir</option>
              {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          {SEVERITY_APPLIES_TO.has(taskType) && (
            <div className="knx-board-field">
              <label>Severidad</label>
              <select value={severity} onChange={(e) => setSeverity(e.target.value)} disabled={!canManage}>
                <option value="">Sin definir</option>
                {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          )}
        </div>
        <div className="knx-board-field-row">
          <div className="knx-board-field">
            <label>Responsable</label>
            <select value={responsableId} onChange={(e) => setResponsableId(e.target.value)} disabled={!canManage}>
              <option value="">Sin asignar</option>
              {responsableOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div className="knx-board-field">
            <label>Estado</label>
            <select value={task.status} onChange={(e) => onAction('move_task', { status: e.target.value })} disabled={!canEdit}>
              {columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>
        <KaiNextColaboradoresPicker
          options={colaboradorOptions(equipo, responsableId, task.colaboradores)}
          value={colaboradoresFinal}
          onChange={setColaboradorIds}
          disabled={!canManage}
        />
        <div className="knx-board-field-row">
          <div className="knx-board-field">
            <label>Inicio</label>
            <input type="date" value={startDate ?? ''} onChange={(e) => setStartDate(e.target.value)} disabled={!canEdit} />
          </div>
          <div className="knx-board-field">
            <label>Fin</label>
            <input type="date" value={endDate ?? ''} onChange={(e) => setEndDate(e.target.value)} disabled={!canEdit} />
          </div>
          <div className="knx-board-field">
            <label>Estimación (hs)</label>
            <input type="number" min="0" step="0.5" value={estimatedHours ?? ''} onChange={(e) => setEstimatedHours(e.target.value)} disabled={!canEdit} />
          </div>
        </div>
        <div className="knx-board-field">
          <label>Horas reales</label>
          <input type="number" min="0" step="0.5" value={actualHours ?? ''} onChange={(e) => setActualHours(e.target.value)} disabled={!canEdit} />
        </div>
        <div className="knx-board-field">
          <label>Entregables</label>
          {uploadErr && <p className="knx-canvas-error">{uploadErr}</p>}
          <div className="knx-entregables-list">
            {entregables.map((e, idx) => (
              <div key={idx} className="knx-entregable-row">
                <input placeholder="Nombre (ej. Grabación)" value={e.label ?? ''} onChange={(ev) => updateEntregable(idx, 'label', ev.target.value)} />
                <input placeholder="URL" value={e.url ?? ''} onChange={(ev) => updateEntregable(idx, 'url', ev.target.value)} />
                <button type="button" className="knx-side-panel-close" aria-label="Quitar" onClick={() => removeEntregable(idx)}>×</button>
              </div>
            ))}
            <div className="knx-entregable-row" hidden={!canEdit}>
              <button type="button" className="knx-board-subtask-add-btn" onClick={addEntregable}>+ Agregar link</button>
              <label className="knx-board-subtask-add-btn" style={{ cursor: uploadingEntregable ? 'default' : 'pointer', opacity: uploadingEntregable ? 0.5 : 1 }}>
                {uploadingEntregable ? 'Subiendo…' : '+ Subir a Drive'}
                <input type="file" style={{ display: 'none' }} disabled={uploadingEntregable} onChange={(ev) => uploadEntregable(ev.target.files?.[0])} />
              </label>
            </div>
          </div>
        </div>
        {canEdit && (
          <button type="button" className="knx-new-chat" disabled={!dirty || saving} onClick={saveAll} style={{ width: '100%', justifyContent: 'center' }}>
            {saving ? 'Guardando…' : 'Guardar cambios'}
          </button>
        )}
        <div className="knx-board-field">
          <label>Subtareas{children.length > 0 ? ` (${children.filter((c) => c.status === 'Done').length}/${children.length})` : ''}</label>
          <div className="knx-board-subtask-list">
            {children.map((c) => (
              <div key={c.id} className="knx-board-card-child-row">
                <button
                  type="button"
                  className={`knx-board-card-child-check${c.status === 'Done' ? ' knx-board-card-child-check--done' : ''}`}
                  aria-label={c.status === 'Done' ? 'Marcar como pendiente' : 'Marcar como hecha'}
                  disabled={!canEditTask(c)}
                  onClick={() => onToggleSubtask(c.id, c.status !== 'Done')}
                />
                <span className={`knx-board-card-child-title${c.status === 'Done' ? ' knx-board-card-child-title--done' : ''}`} onClick={() => requestExit(() => onOpenSubtask(c.id))}>
                  {c.title}
                </span>
              </div>
            ))}
            <div className="knx-board-subtask-add">
              <input
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addSubtask()}
                placeholder="Nombre de la subtarea"
                disabled={savingSubtask}
              />
              <button type="button" className="knx-board-subtask-add-btn" disabled={!newSubtask.trim() || savingSubtask} onClick={addSubtask}>
                {savingSubtask ? 'Agregando…' : '+ Agregar'}
              </button>
            </div>
          </div>
        </div>
        <TaskCommits tenant={tenant} projectId={projectId} task={task} subtasks={children} />
        <ItemFeedback tenant={tenant} projectId={projectId} target={{ type: 'dev_tarea', id: task.id }} />
        <button type="button" className="knx-delete-task-btn" onClick={onRemove} hidden={!canDelete}>
          Eliminar tarea
        </button>
      </div>
    </div>
  );
}

function formatShortDate(iso) {
  if (!iso) return '—';
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// "Planificado" en Notion es el estado ANTES de cerrar la planificación — mostrarlo tal cual
// suena a que ya se terminó de planificar. Esto es solo de display, el valor real en Notion
// (y las comparaciones === 'Planificado' del resto del código) no cambian.
function sprintStatusLabel(status) {
  return status === 'Planificado' ? 'Planificando' : status;
}

function daysBetween(a, b) {
  const MS_DAY = 86400000;
  return Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / MS_DAY);
}

const ROADMAP_PX_PER_DAY = 10;
const ROADMAP_MIN_TRACK = 320;
const ROADMAP_INFO_WIDTH = 220;

function epicaDateStatus(e, todayIso) {
  if (todayIso < e.startDate) return 'planificada';
  if (todayIso > e.endDate) return 'completada';
  return 'en_curso';
}

const STATUS_FILTERS = [
  { id: 'all', label: 'Todas' },
  { id: 'en_curso', label: 'En curso' },
  { id: 'planificada', label: 'Planificadas' },
  { id: 'completada', label: 'Completadas' },
];

function RoadmapView({ iniciativas, selectedEpicaId, onSelectEpica }) {
  const [statusFilter, setStatusFilter] = useState('all');

  const allEpicas = iniciativas.flatMap((i) => i.epicas.map((e) => ({ ...e, iniciativaName: i.name })));
  const withDates = allEpicas.filter((e) => e.startDate && e.endDate);
  const withoutDates = allEpicas.filter((e) => !(e.startDate && e.endDate));
  const todayIso = new Date().toISOString().slice(0, 10);
  const statusCounts = STATUS_FILTERS.map((f) => ({
    ...f,
    count: f.id === 'all' ? withDates.length : withDates.filter((e) => epicaDateStatus(e, todayIso) === f.id).length,
  }));

  if (!withDates.length) {
    return (
      <div className="knx-canvas-group" style={{ marginBottom: 16 }}>
        <div className="knx-canvas-group-head"><span className="knx-canvas-group-name">Roadmap</span></div>
        <p className="knx-knowledge-empty">Ninguna épica tiene fecha inicio/fin cargadas todavía — se completan al editarlas.</p>
        {withoutDates.length > 0 && (
          <div className="knx-roadmap-nodates">
            {withoutDates.map((e) => (
              <span key={e.id} className="knx-epica-fase-badge">
                <span className="knx-epica-dot" style={{ width: 8, height: 8, background: FASE_COLORS[e.fase] ?? '#9CA3AF' }} />
                {e.name}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }

  const domainStart = withDates.map((e) => e.startDate).sort()[0];
  const ends = withDates.map((e) => e.endDate).sort();
  const domainEnd = ends[ends.length - 1];
  // El track visual se extiende hasta fin del mes de la última épica (no corta el Gantt a mitad
  // de mes dejando un borde en blanco sin etiqueta) — las barras siguen posicionándose con las
  // fechas reales, esto solo extiende el eje/grilla.
  const displayEndDate = new Date(`${domainEnd}T00:00:00Z`);
  displayEndDate.setUTCMonth(displayEndDate.getUTCMonth() + 1, 0);
  const displayDomainEnd = displayEndDate.toISOString().slice(0, 10);
  const totalDays = Math.max(1, daysBetween(domainStart, displayDomainEnd)) + 1;
  const trackWidth = Math.max(ROADMAP_MIN_TRACK, totalDays * ROADMAP_PX_PER_DAY);
  const showToday = todayIso >= domainStart && todayIso <= displayDomainEnd;
  const todayLeft = ROADMAP_INFO_WIDTH + daysBetween(domainStart, todayIso) * ROADMAP_PX_PER_DAY;

  // Eje superior: un tick por mes (etiqueta) + una línea de grilla cada 7 días (semanas).
  const monthTicks = [];
  const monthCursor = new Date(`${domainStart}T00:00:00Z`);
  monthCursor.setUTCDate(1);
  while (monthCursor <= displayEndDate) {
    const iso = monthCursor.toISOString().slice(0, 10);
    const label = monthCursor.toLocaleDateString('es-ES', { month: 'long', timeZone: 'UTC' });
    monthTicks.push({ left: Math.max(0, daysBetween(domainStart, iso)) * ROADMAP_PX_PER_DAY, label: label.charAt(0).toUpperCase() + label.slice(1) });
    monthCursor.setUTCMonth(monthCursor.getUTCMonth() + 1);
  }
  const weekTicks = [];
  for (let d = 0; d <= totalDays; d += 7) weekTicks.push(d * ROADMAP_PX_PER_DAY);

  return (
    <div className="knx-canvas-group" style={{ marginBottom: 16 }}>
      <div className="knx-canvas-group-head">
        <span className="knx-canvas-group-name">Roadmap</span>
        <div className="knx-roadmap-status-filters">
          {statusCounts.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`knx-filter-pill${statusFilter === f.id ? ` knx-filter-pill--active${f.id !== 'all' ? `-${f.id}` : ''}` : ''}`}
              onClick={() => setStatusFilter(f.id)}
            >
              {f.label} · {f.count}
            </button>
          ))}
        </div>
      </div>
      <div className="knx-gantt-scroll">
        <div className="knx-gantt-wrap" style={{ width: ROADMAP_INFO_WIDTH + trackWidth, position: 'relative' }}>
          <div className="knx-gantt-grid" style={{ left: ROADMAP_INFO_WIDTH, width: trackWidth }}>
            {weekTicks.map((left) => <div key={left} style={{ left }} />)}
          </div>
          <div className="knx-gantt-axisrow">
            <div className="knx-gantt-corner" style={{ width: ROADMAP_INFO_WIDTH, flexShrink: 0 }} />
            <div className="knx-gantt-axis" style={{ width: trackWidth }}>
              {monthTicks.map((tk) => <span key={tk.left} style={{ left: tk.left }}>{tk.label}</span>)}
            </div>
          </div>
          {showToday && (
            <>
              <div className="knx-gantt-today" style={{ left: todayLeft }} title="Hoy" />
              <span className="knx-gantt-today-label" style={{ left: todayLeft }}>Hoy · {formatShortDate(todayIso)}</span>
            </>
          )}
          {iniciativas.map((ini) => {
            const epicasConFecha = ini.epicas
              .filter((e) => e.startDate && e.endDate)
              .filter((e) => statusFilter === 'all' || epicaDateStatus(e, todayIso) === statusFilter)
              .sort((a, b) => a.startDate.localeCompare(b.startDate));
            if (!epicasConFecha.length) return null;
            return (
              <div key={ini.id}>
                <div className="knx-gantt-fase"><span>{ini.name}{iniciativaRange(ini) && <span className="knx-gantt-fase-dates"> · {iniciativaRange(ini)}</span>}</span></div>
                {epicasConFecha.map((e) => {
                  const barLeft = Math.max(0, daysBetween(domainStart, e.startDate)) * ROADMAP_PX_PER_DAY;
                  const barWidth = Math.max(ROADMAP_PX_PER_DAY, (daysBetween(e.startDate, e.endDate) + 1) * ROADMAP_PX_PER_DAY);
                  const selected = selectedEpicaId === e.id;
                  return (
                    <button
                      type="button"
                      key={e.id}
                      className={`knx-gantt-row knx-gantt-row--clickable${selected ? ' knx-gantt-row--selected' : ''}`}
                      onClick={() => onSelectEpica(e.id)}
                    >
                      <div className="knx-gantt-info" style={{ width: ROADMAP_INFO_WIDTH }}>
                        <div className="knx-gantt-task-name" title={e.name}>{e.name}</div>
                        <div className="knx-gantt-assignee">{e.fase ?? 'Sin fase'} · {formatShortDate(e.startDate)} → {formatShortDate(e.endDate)}</div>
                      </div>
                      <div className="knx-gantt-track" style={{ width: trackWidth }}>
                        <div className="knx-gantt-bar" style={{ left: barLeft, width: barWidth, background: FASE_COLORS[e.fase] ?? '#9CA3AF', borderColor: FASE_COLORS[e.fase] ?? '#9CA3AF' }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      {withoutDates.length > 0 && (
        <div className="knx-roadmap-nodates">
          <span className="knx-canvas-ficha-progress">Sin fecha todavía:</span>
          {withoutDates.map((e) => (
            <span key={e.id} className="knx-epica-fase-badge">
              <span className="knx-epica-dot" style={{ width: 8, height: 8, background: FASE_COLORS[e.fase] ?? '#9CA3AF' }} />
              {e.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function iniciativaRange(ini) {
  if (!ini.startDate && !ini.endDate) return '';
  return `${ini.startDate ? formatShortDate(ini.startDate) : '—'} → ${ini.endDate ? formatShortDate(ini.endDate) : '—'}`;
}

// Fila de una Iniciativa existente — nombre en modo lectura, con ✎ para renombrar inline y 🗑
// para borrar (soft delete en Notion, bloqueado del lado del servidor si todavía tiene épicas).
function IniciativaRow({ tenant, projectId, iniciativa, onReload, onRequestDelete }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(iniciativa.name);
  const [startDate, setStartDate] = useState(iniciativa.startDate ?? '');
  const [endDate, setEndDate] = useState(iniciativa.endDate ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const cancel = () => {
    setEditing(false);
    setName(iniciativa.name);
    setStartDate(iniciativa.startDate ?? '');
    setEndDate(iniciativa.endDate ?? '');
    setError(null);
  };

  const save = async () => {
    const unchanged = name.trim() === iniciativa.name && startDate === (iniciativa.startDate ?? '') && endDate === (iniciativa.endDate ?? '');
    if (!name.trim() || unchanged) { cancel(); return; }
    if (startDate && endDate && endDate < startDate) { setError('La fecha de fin no puede ser anterior a la de inicio.'); return; }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/iniciativas/${iniciativa.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, startDate: startDate || null, endDate: endDate || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo renombrar.');
      setEditing(false);
      onReload();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '6px 0', borderBottom: '1px solid #EEF0F2' }}>
        <input
          className="knx-canvas-meta-select"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
          disabled={saving}
          autoFocus
        />
        <IniciativaDateFields startDate={startDate} endDate={endDate} onStart={setStartDate} onEnd={setEndDate} disabled={saving} />
        {error && <p className="knx-canvas-error" style={{ margin: 0 }}>{error}</p>}
        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" className="knx-canvas-mini" disabled={saving} onClick={save}>{saving ? 'Guardando…' : 'Guardar'}</button>
          <button type="button" className="knx-canvas-mini" disabled={saving} onClick={cancel}>Cancelar</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <span>
        {iniciativa.name} <span className="knx-canvas-group-count">{iniciativa.epicas.length} épica{iniciativa.epicas.length !== 1 ? 's' : ''}</span>
        {iniciativaRange(iniciativa) && <span className="knx-canvas-ficha-progress" style={{ display: 'block' }}>{iniciativaRange(iniciativa)}</span>}
      </span>
      <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
        <button type="button" className="knx-canvas-mini" onClick={() => setEditing(true)}>✎</button>
        <button type="button" className="knx-canvas-mini" onClick={() => onRequestDelete(iniciativa)}>🗑</button>
      </div>
    </div>
  );
}

function IniciativaDateFields({ startDate, endDate, onStart, onEnd, disabled }) {
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      <label style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span className="knx-canvas-meta-field-label">Inicio (opcional)</span>
        <input type="date" className="knx-canvas-meta-select" value={startDate} onChange={(e) => onStart(e.target.value)} disabled={disabled} />
      </label>
      <label style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span className="knx-canvas-meta-field-label">Fin (opcional)</span>
        <input type="date" className="knx-canvas-meta-select" value={endDate} min={startDate || undefined} onChange={(e) => onEnd(e.target.value)} disabled={disabled} />
      </label>
    </div>
  );
}

function NewIniciativaForm({ tenant, projectId, iniciativas, onCreate, onReload }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [createError, setCreateError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteError, setDeleteError] = useState(null);

  const submit = async () => {
    if (!name.trim()) { setCreateError('Escribe un nombre para la iniciativa.'); return; }
    if (startDate && endDate && endDate < startDate) { setCreateError('La fecha de fin no puede ser anterior a la de inicio.'); return; }
    setSaving(true);
    setCreateError(null);
    try {
      await onCreate({ name, startDate: startDate || null, endDate: endDate || null });
      setName('');
      setStartDate('');
      setEndDate('');
    } catch (e) {
      setCreateError(e.message || 'No se pudo crear la iniciativa.');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    const target = deleteTarget;
    setDeleteTarget(null);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/iniciativas/${target.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo eliminar.');
      onReload();
    } catch (e) {
      setDeleteError(e.message);
    }
  };

  return (
    <div style={{ position: 'relative' }}>
      <button type="button" className="knx-new-chat" onClick={() => setOpen((v) => !v)}>+ Nueva iniciativa</button>
      {open && (
        <div className="knx-canvas-newcol-form knx-popover-form" style={{ width: 320 }}>
          {iniciativas.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }}>
              {iniciativas.map((ini) => (
                <IniciativaRow key={ini.id} tenant={tenant} projectId={projectId} iniciativa={ini} onReload={onReload} onRequestDelete={setDeleteTarget} />
              ))}
            </div>
          )}
          {deleteError && <p className="knx-canvas-error">{deleteError}</p>}
          <input className="knx-canvas-meta-select" placeholder="Nombre de la iniciativa…" value={name} onChange={(e) => setName(e.target.value)} disabled={saving} />
          <div style={{ marginTop: 6 }}>
            <IniciativaDateFields startDate={startDate} endDate={endDate} onStart={setStartDate} onEnd={setEndDate} disabled={saving} />
          </div>
          {createError && <p className="knx-canvas-error">{createError}</p>}
          <div className="knx-canvas-newcol-actions">
            <button type="button" className="knx-canvas-mini" disabled={saving} onClick={submit}>{saving ? 'Agregando…' : 'Agregar'}</button>
            <button type="button" className="knx-canvas-mini" onClick={() => setOpen(false)}>Cerrar</button>
          </div>
        </div>
      )}
      <KaiNextConfirmDialog
        open={!!deleteTarget}
        title="Eliminar iniciativa"
        message={`¿Eliminar "${deleteTarget?.name}"? No se puede deshacer. Solo se puede borrar si no tiene épicas.`}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

// Fila inline de una sola línea — fase y fechas quedan en blanco al crear, se completan después
// con el editor (lápiz ✎) que ya tiene cada épica, en vez de pedir todo de una al crearla.
function NewEpicaModal({ tenant, projectId, iniciativas, onClose, onCreated }) {
  const [iniciativaId, setIniciativaId] = useState(iniciativas[0]?.id || '');
  const [name, setName] = useState('');
  const [fase, setFase] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    if (!name.trim()) { setError('Ponele un nombre a la épica.'); return; }
    if (!iniciativaId) { setError('Elige una iniciativa.'); return; }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/epicas`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, iniciativaId, fase: fase || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo crear.');
      onCreated();
    } catch (e) {
      setError(e.message || 'No se pudo crear.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="knx-ficha-share-backdrop" onClick={onClose}>
      <div className="knx-ficha-review-modal" onClick={(e) => e.stopPropagation()} style={{ width: 'min(420px, 92vw)' }}>
        <div className="knx-ficha-review-head">
          <div><h3 className="knx-ficha-review-title">Nueva épica</h3></div>
          <button type="button" className="knx-side-panel-close" aria-label="Cerrar" onClick={onClose}>×</button>
        </div>
        {error && <p className="knx-canvas-error">{error}</p>}
        <div className="knx-ficha-review-field" style={{ marginBottom: 14 }}>
          <label>Iniciativa</label>
          <select className="knx-canvas-meta-select" value={iniciativaId} onChange={(e) => setIniciativaId(e.target.value)}>
            {iniciativas.map((ini) => <option key={ini.id} value={ini.id}>{ini.name}</option>)}
          </select>
        </div>
        <div className="knx-ficha-review-field">
          <label>Nombre</label>
          <input className="knx-canvas-meta-select" placeholder="Nombre de la épica…" value={name} onChange={(e) => setName(e.target.value)} autoFocus onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
        </div>
        <div className="knx-ficha-review-field" style={{ marginTop: 14 }}>
          <label>Fase</label>
          <select className="knx-canvas-meta-select" value={fase} onChange={(e) => setFase(e.target.value)}>
            <option value="">Sin fase</option>
            {FASE_OPTIONS.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </div>
        <div className="knx-canvas-ficha-draft-actions" style={{ marginTop: 16 }}>
          <button type="button" className="knx-canvas-mini" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="button" className="knx-analisis-sources-save" onClick={submit} disabled={saving}>{saving ? 'Creando…' : 'Crear épica'}</button>
        </div>
      </div>
    </div>
  );
}

function NewTareaForm({ activeSprint, onCreate }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [addToSprint, setAddToSprint] = useState(!!activeSprint);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [estimatedHours, setEstimatedHours] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);

  if (!open) return <button type="button" className="knx-canvas-add-item-btn" onClick={() => setOpen(true)}>+ Nueva tarea</button>;

  const submit = async () => {
    if (!title.trim() || !description.trim() || !startDate || !endDate || !estimatedHours) {
      setErr('Completa título, descripción, fechas y estimación.');
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      await onCreate({ title, description, sprintId: addToSprint && activeSprint ? activeSprint.id : null, startDate, endDate, estimatedHours });
      setTitle(''); setDescription(''); setStartDate(''); setEndDate(''); setEstimatedHours('');
      setOpen(false);
    } catch (e) {
      setErr(e.message || 'No se pudo crear.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="knx-canvas-newcol-form">
      {err && <p className="knx-canvas-error">{err}</p>}
      <input className="knx-canvas-meta-select" placeholder="Título de la tarea…" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      <textarea className="knx-canvas-meta-select" rows={2} placeholder="Descripción" value={description} onChange={(e) => setDescription(e.target.value)} />
      {activeSprint && (
        <label className="knx-canvas-meta-checkbox">
          <input type="checkbox" checked={addToSprint} onChange={(e) => setAddToSprint(e.target.checked)} />
          <span className="knx-canvas-meta-checkbox-box" />
          Agregar al sprint activo ({activeSprint.title})
        </label>
      )}
      <div className="knx-canvas-meta-form-row">
        <div className="knx-canvas-meta-field">
          <label className="knx-canvas-meta-field-label">Inicio</label>
          <input type="date" className="knx-canvas-meta-select" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div className="knx-canvas-meta-field">
          <label className="knx-canvas-meta-field-label">Fin</label>
          <input type="date" className="knx-canvas-meta-select" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </div>
      </div>
      <input className="knx-canvas-meta-select" type="number" placeholder="Estimación (horas)" value={estimatedHours} onChange={(e) => setEstimatedHours(e.target.value)} />
      <div className="knx-canvas-newcol-actions">
        <button type="button" className="knx-canvas-mini" disabled={saving} onClick={submit}>Agregar</button>
        <button type="button" className="knx-canvas-mini" onClick={() => setOpen(false)}>Cancelar</button>
      </div>
    </div>
  );
}

// Strip liviano de HTML a texto plano (sin dependencia nueva) — preserva saltos de línea en
// elementos de bloque para que la IA todavía distinga títulos/párrafos/items al leerlo.
function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(h1|h2|h3|h4|p|div|li|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeText(name) {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

const IMPORT_STEPS = [
  { id: 'documento', label: 'Documento' },
  { id: 'revisar', label: 'Revisar' },
];

function ImportDocModal({ tenant, projectId, iniciativas, onClose, onImported }) {
  const [iniciativaId, setIniciativaId] = useState(iniciativas[0]?.id || '');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [preview, setPreview] = useState(null); // { objetivo, epicas: [{name, notas, fase, historias:[{text, included, existing}], included, matchedEpicaId, expanded}] }
  const existingEpicas = iniciativas.find((i) => i.id === iniciativaId)?.epicas || [];

  const onFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const isHtml = /\.html?$/i.test(file.name) || raw.trim().startsWith('<');
      setText(isHtml ? stripHtml(raw) : raw);
    };
    reader.readAsText(file);
  };

  const extract = async () => {
    if (!iniciativaId) { setError('Elige una iniciativa primero.'); return; }
    if (!text.trim()) { setError('Pega texto o sube un documento primero.'); return; }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/import/extract`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo interpretar el documento.');
      const existingByName = new Map((existingEpicas || []).map((e) => [normalizeText(e.name), e]));

      // Para cada épica que matchea con una ya existente, traigo sus tareas actuales para
      // detectar qué historias ya están cargadas y no duplicarlas.
      const matches = (data.epicas || []).map((e) => existingByName.get(normalizeText(e.name)) || null);
      const existingTareasByEpicaId = new Map();
      await Promise.all(
        [...new Set(matches.filter(Boolean).map((m) => m.id))].map(async (epicaId) => {
          const r = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/epicas/${epicaId}/tareas`);
          const d = await r.json();
          existingTareasByEpicaId.set(epicaId, new Set((d.tareas || []).map((t) => normalizeText(t.title))));
        })
      );

      const epicas = (data.epicas || []).map((e, idx) => {
        const match = matches[idx];
        const existingTitles = match ? existingTareasByEpicaId.get(match.id) : null;
        return {
          name: e.name,
          notas: e.notas || '',
          // Si la épica ya existe y ya tenía una fase propia, esa gana (no la pisamos con la
          // estimación de Kai); si no tenía, o es una épica nueva, se precarga con lo que Kai
          // infirió del contenido de sus historias — editable antes de confirmar.
          fase: match?.fase || (FASE_OPTIONS.includes(e.fase) ? e.fase : ''),
          included: true,
          expanded: false,
          matchedEpicaId: match?.id || null,
          historias: (e.historias || []).map((h) => {
            const dup = existingTitles?.has(normalizeText(h));
            return { text: h, included: !dup, existing: !!dup };
          }),
        };
      });
      setPreview({ objetivo: data.objetivo || '', epicas });
    } catch (e) {
      setError(e.message || 'No se pudo interpretar el documento.');
    } finally {
      setLoading(false);
    }
  };

  const updateEpicaField = (idx, field, value) => {
    setPreview((p) => ({ ...p, epicas: p.epicas.map((e, i) => (i === idx ? { ...e, [field]: value } : e)) }));
  };
  const updateHistoria = (epIdx, hIdx, field, value) => {
    setPreview((p) => ({ ...p, epicas: p.epicas.map((e, i) => (i === epIdx ? { ...e, historias: e.historias.map((h, j) => (j === hIdx ? { ...h, [field]: value } : h)) } : e)) }));
  };
  const addHistoria = (epIdx) => {
    setPreview((p) => ({ ...p, epicas: p.epicas.map((e, i) => (i === epIdx ? { ...e, historias: [...e.historias, { text: '', included: true, existing: false }] } : e)) }));
  };
  const toggleAll = (value) => {
    setPreview((p) => ({ ...p, epicas: p.epicas.map((e) => ({ ...e, included: value, historias: e.historias.map((h) => (h.existing ? h : { ...h, included: value })) })) }));
  };

  const confirm = async () => {
    setSaving(true);
    setError(null);
    try {
      const body = {
        iniciativaId,
        objetivo: preview.objetivo,
        epicas: preview.epicas
          .filter((e) => e.included && e.name.trim())
          .map((e) => ({
            name: e.name,
            notas: e.notas,
            fase: e.fase || undefined,
            matchedEpicaId: e.matchedEpicaId,
            historias: e.historias.filter((h) => h.included && h.text.trim()).map((h) => h.text),
          }))
          // Una épica que ya existe se manda igual aunque no tenga historias nuevas, si trae una
          // fase para actualizar — si no, no tiene nada que hacer en el confirm y se descarta.
          .filter((e) => e.historias.length || e.fase || !e.matchedEpicaId),
      };
      const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/import/confirm`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo importar.');
      onImported();
    } catch (e) {
      setError(e.message || 'No se pudo importar.');
    } finally {
      setSaving(false);
    }
  };

  const totalEpicas = preview?.epicas.length ?? 0;
  const totalHistorias = preview?.epicas.reduce((n, e) => n + e.historias.length, 0) ?? 0;
  const matchedCount = preview?.epicas.filter((e) => e.matchedEpicaId).length ?? 0;
  const dupHistoriasCount = preview?.epicas.reduce((n, e) => n + e.historias.filter((h) => h.existing).length, 0) ?? 0;
  const includedEpicas = preview?.epicas.filter((e) => e.included).length ?? 0;
  const newEpicasCount = preview?.epicas.filter((e) => e.included && !e.matchedEpicaId).length ?? 0;
  const updatedEpicasCount = includedEpicas - newEpicasCount;
  const includedHistorias = preview?.epicas.reduce((n, e) => (e.included ? n + e.historias.filter((h) => h.included).length : n), 0) ?? 0;
  const step = preview ? 'revisar' : 'documento';

  return (
    <div className="knx-ficha-share-backdrop" onClick={onClose}>
      <div className="knx-ficha-review-modal" onClick={(e) => e.stopPropagation()} style={{ width: 'min(680px, 94vw)', maxHeight: '86vh', overflowY: 'auto' }}>
        <div className="knx-ficha-review-head">
          <div>
            <h3 className="knx-ficha-review-title">Importar épicas con Kai</h3>
            <div className="knx-import-steps">
              {IMPORT_STEPS.map((s, i) => {
                const done = IMPORT_STEPS.findIndex((x) => x.id === step) > i;
                const current = s.id === step;
                return (
                  <span key={s.id} className={`knx-import-step${current ? ' knx-import-step--current' : ''}${done ? ' knx-import-step--done' : ''}`}>
                    <span className="knx-import-step-dot">{done ? '✓' : i + 1}</span>{s.label}
                  </span>
                );
              })}
            </div>
          </div>
          <button type="button" className="knx-side-panel-close" aria-label="Cerrar" onClick={onClose}>×</button>
        </div>
        {error && <p className="knx-canvas-error">{error}</p>}

        {!preview ? (
          <>
            <div className="knx-ficha-review-field" style={{ marginBottom: 14 }}>
              <label>Iniciativa destino</label>
              <select className="knx-canvas-meta-select" value={iniciativaId} onChange={(e) => setIniciativaId(e.target.value)}>
                {iniciativas.map((ini) => <option key={ini.id} value={ini.id}>{ini.name}</option>)}
              </select>
            </div>
            {fileName ? (
              <div className="knx-import-file-card" style={{ marginBottom: 14 }}>
                <span>📄</span>
                <span className="knx-import-file-name">{fileName}</span>
                <button type="button" className="knx-epica-inline-add-link" onClick={() => { setFileName(null); setText(''); }} disabled={loading}>Quitar</button>
              </div>
            ) : (
              <>
                <div className="knx-ficha-review-field" style={{ marginBottom: 14 }}>
                  <label>Documento (.txt, .md o .html)</label>
                  <input type="file" accept=".txt,.md,.markdown,.html,.htm" onChange={onFile} />
                </div>
                <div className="knx-ficha-review-field" style={{ marginBottom: 14 }}>
                  <label>O pega el texto acá</label>
                  <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder="Pega el contenido del documento…" />
                </div>
              </>
            )}
            <div className="knx-canvas-ficha-draft-actions" style={{ marginTop: 16 }}>
              <button type="button" className="knx-canvas-mini" onClick={onClose} disabled={loading}>Cancelar</button>
              <button type="button" className="knx-analisis-sources-save" onClick={extract} disabled={loading}>
                {loading && <span className="knx-spinner" />}
                {loading ? 'Extrayendo…' : 'Extraer con IA'}
              </button>
            </div>
          </>
        ) : (
          <>
            {fileName && (
              <div className="knx-import-file-card">
                <span>📄</span>
                <span className="knx-import-file-name">{fileName}</span>
                <button type="button" className="knx-epica-inline-add-link" onClick={() => setPreview(null)}>Cambiar</button>
              </div>
            )}
            <div className="knx-import-summary">
              <span className="knx-canvas-avatar">K</span>
              <p>
                Encontré <strong>{totalEpicas} épica{totalEpicas !== 1 ? 's' : ''} y {totalHistorias} historia{totalHistorias !== 1 ? 's' : ''}</strong>.
                {matchedCount > 0 ? ` ${matchedCount} ya exist${matchedCount !== 1 ? 'en' : 'e'} en esta iniciativa: le${matchedCount !== 1 ? 's' : ''} sumo las historias nuevas.` : ''}
                {dupHistoriasCount > 0 ? ` ${dupHistoriasCount} historia${dupHistoriasCount !== 1 ? 's' : ''} ya estaba${dupHistoriasCount !== 1 ? 'n' : ''} cargada${dupHistoriasCount !== 1 ? 's' : ''}, no la${dupHistoriasCount !== 1 ? 's' : ''} vuelvo a crear.` : ''}
              </p>
            </div>
            <div className="knx-ficha-review-field" style={{ marginBottom: 14 }}>
              <label>Objetivo de la iniciativa (se completa solo si está vacío)</label>
              <textarea rows={3} value={preview.objetivo} onChange={(e) => setPreview((p) => ({ ...p, objetivo: e.target.value }))} />
            </div>
            <div className="knx-import-toolbar">
              <span className="knx-canvas-ficha-progress">Marca lo que quieres crear. Puedes editar nombres antes de confirmar.</span>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" className="knx-epica-inline-add-link" onClick={() => toggleAll(true)}>Seleccionar todo</button>
                <button type="button" className="knx-epica-inline-add-link" onClick={() => toggleAll(false)}>Ninguno</button>
              </div>
            </div>
            {preview.epicas.map((e, epIdx) => (
              <div className="knx-import-epica" key={epIdx}>
                <div className="knx-import-epica-head">
                  <input type="checkbox" checked={e.included} onChange={(ev) => updateEpicaField(epIdx, 'included', ev.target.checked)} />
                  <button type="button" className="knx-import-epica-chevron" onClick={() => updateEpicaField(epIdx, 'expanded', !e.expanded)} aria-label="Expandir">
                    {e.expanded ? '▾' : '▸'}
                  </button>
                  <div className="knx-import-epica-name-col">
                    <input className="knx-import-epica-name-input" value={e.name} onChange={(ev) => updateEpicaField(epIdx, 'name', ev.target.value)} placeholder="Nombre de la épica" disabled={!!e.matchedEpicaId} />
                    <span className="knx-canvas-ficha-progress">{e.historias.length} historia{e.historias.length !== 1 ? 's' : ''}{e.matchedEpicaId ? ' · se suma a la épica existente' : ''}</span>
                  </div>
                  <select className="knx-canvas-meta-select knx-import-fase-select" value={e.fase} onChange={(ev) => updateEpicaField(epIdx, 'fase', ev.target.value)}>
                    <option value="">Sin fase</option>
                    {FASE_OPTIONS.map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                  <span className={`knx-badge ${e.matchedEpicaId ? 'knx-badge--off' : 'knx-badge--active'}`}>{e.matchedEpicaId ? 'Ya existe' : 'Nueva'}</span>
                </div>
                {e.expanded && (
                  <div className="knx-import-epica-body">
                    {!e.matchedEpicaId && (
                      <textarea rows={2} value={e.notas} onChange={(ev) => updateEpicaField(epIdx, 'notas', ev.target.value)} placeholder="Notas/contexto de la épica" />
                    )}
                    {e.historias.map((h, hIdx) => (
                      <div className={`knx-import-historia-row${h.existing ? ' knx-import-historia-row--existing' : ''}`} key={hIdx}>
                        <input type="checkbox" checked={h.included} onChange={(ev) => updateHistoria(epIdx, hIdx, 'included', ev.target.checked)} />
                        <input className="knx-canvas-meta-select" value={h.text} onChange={(ev) => updateHistoria(epIdx, hIdx, 'text', ev.target.value)} />
                        {h.existing && <span className="knx-canvas-ficha-progress">ya existe</span>}
                      </div>
                    ))}
                    <button type="button" className="knx-canvas-mini" onClick={() => addHistoria(epIdx)}>+ Historia</button>
                  </div>
                )}
              </div>
            ))}
            <div className="knx-canvas-ficha-draft-actions" style={{ marginTop: 16 }}>
              <button type="button" className="knx-canvas-mini" onClick={() => setPreview(null)} disabled={saving}>Volver</button>
              <button type="button" className="knx-analisis-sources-save" onClick={confirm} disabled={saving || !includedEpicas}>
                {saving ? 'Importando…' : (() => {
                  const parts = [];
                  if (newEpicasCount) parts.push(`crear ${newEpicasCount} épica${newEpicasCount !== 1 ? 's' : ''}`);
                  if (updatedEpicasCount) parts.push(`actualizar ${updatedEpicasCount} existente${updatedEpicasCount !== 1 ? 's' : ''}`);
                  return `${parts.join(' y ')} · ${includedHistorias} historia${includedHistorias !== 1 ? 's' : ''}`;
                })()}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function EpicaTareas({ tenant, projectId, epicaId, activeSprint, canWork, canEditTask = () => canWork, onReload }) {
  const [tareas, setTareas] = useState(null);
  const [scheduleFor, setScheduleFor] = useState(null); // taskId pendiente de completar antes de salir de Backlog
  const [err, setErr] = useState(null);

  const load = () => {
    fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/epicas/${epicaId}/tareas`)
      .then((r) => r.json())
      .then((d) => setTareas(d.tareas ?? []));
  };
  useEffect(() => { load(); }, [tenant, projectId, epicaId]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = async (payload) => {
    const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/board`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo actualizar.');
  };

  const createTarea = async (payload) => {
    const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/epicas/${epicaId}/tareas`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo crear.');
    load();
    onReload?.();
  };

  // Mismo PATCH que ya usa Tablero (assign_sprint → addExistingTask) — expuesto acá para no
  // tener que salir del panel de la épica solo para jalar una historia existente al sprint.
  // Dentro de un sprint no debería quedar nada en Backlog: si la tarea ya tiene fecha de fin y
  // estimación, pasa directo a "Por hacer"; si le faltan, se pide completarlas acá mismo (mismo
  // ScheduleModal/validación que ya exige moveTask para salir de Backlog en Tablero).
  const assignSprint = async (pageId, sprintId) => {
    setErr(null);
    try {
      await patch({ action: 'assign_sprint', pageId, sprintId });
      const task = tareas.find((t) => t.id === pageId);
      if (task?.status === 'Backlog') {
        const incompleta = !task.startDate || !task.dueDate || task.estimatedHours == null;
        if (incompleta) {
          setScheduleFor(pageId);
          return;
        }
        await patch({ action: 'move_task', pageId, status: 'Not started' });
      }
      load();
      onReload?.();
    } catch (e) {
      setErr(e.message);
    }
  };

  const confirmSchedule = async ({ startDate, endDate, estimatedHours }) => {
    const pageId = scheduleFor;
    setScheduleFor(null);
    setErr(null);
    try {
      await patch({ action: 'update_schedule', pageId, startDate, endDate, estimatedHours });
      await patch({ action: 'move_task', pageId, status: 'Not started' });
      load();
      onReload?.();
    } catch (e) {
      setErr(e.message);
    }
  };

  if (tareas === null) return <p className="knx-knowledge-empty">Cargando…</p>;

  return (
    <div className="knx-historia-list">
      {err && <p className="knx-canvas-error">{err}</p>}
      {!tareas.length ? <p className="knx-knowledge-empty">Sin tareas todavía.</p> : tareas.map((t) => (
        <div className="knx-historia-row" key={t.id}>
          <span className="knx-historia-title">{t.title}</span>
          <div className="knx-historia-meta">
            <span className={`knx-badge ${STATUS_BADGE_CLASS[t.status] ?? 'knx-badge--off'}`}>{STATUS_LABELS[t.status] ?? t.status}</span>
            {t.sprintIds?.length ? (
              <span className="knx-badge knx-badge--progress">{activeSprint && t.sprintIds.includes(activeSprint.id) ? activeSprint.title : 'En un sprint'}</span>
            ) : (
              <span className="knx-badge knx-badge--off">Sin sprint</span>
            )}
            {t.status === 'Backlog' && (!t.startDate || !t.dueDate || t.estimatedHours == null) && (
              <span className="knx-canvas-ficha-progress">faltan fechas/estimación</span>
            )}
          </div>
          {canEditTask(t) && !t.sprintIds?.length && <AssignSprintControl pageId={t.id} activeSprint={activeSprint} onAssigned={assignSprint} />}
        </div>
      ))}
      {canWork && <NewTareaForm activeSprint={activeSprint} onCreate={createTarea} />}
      {scheduleFor && <ScheduleModal onCancel={() => setScheduleFor(null)} onConfirm={confirmSchedule} />}
    </div>
  );
}

function EditEpicaForm({ tenant, projectId, epica, onSaved, onCancel, onDirtyChange }) {
  const [name, setName] = useState(epica.name ?? '');
  const [fase, setFase] = useState(epica.fase ?? '');
  const [startDate, setStartDate] = useState(epica.startDate ?? '');
  const [endDate, setEndDate] = useState(epica.endDate ?? '');
  const [entregables, setEntregables] = useState(epica.entregables ?? []);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);

  const dirty = name !== (epica.name ?? '') || fase !== (epica.fase ?? '') || startDate !== (epica.startDate ?? '')
    || endDate !== (epica.endDate ?? '') || JSON.stringify(entregables) !== JSON.stringify(epica.entregables ?? []);
  useEffect(() => { onDirtyChange?.(dirty && !saving); }, [dirty, saving]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDirtyChange?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps

  const [uploadingEntregable, setUploadingEntregable] = useState(false);
  const [uploadErr, setUploadErr] = useState(null);

  const updateEntregable = (idx, field, value) => {
    setEntregables((prev) => prev.map((e, i) => (i === idx ? { ...e, [field]: value } : e)));
  };
  const addEntregable = () => setEntregables((prev) => [...prev, { label: '', url: '' }]);
  const removeEntregable = (idx) => setEntregables((prev) => prev.filter((_, i) => i !== idx));
  const uploadEntregable = async (file) => {
    if (!file) return;
    setUploadingEntregable(true);
    setUploadErr(null);
    try {
      const entregable = await uploadEntregableFile(tenant, projectId, file);
      setEntregables((prev) => [...prev, entregable]);
    } catch (e) {
      setUploadErr(e.message || 'No se pudo subir el archivo.');
    } finally {
      setUploadingEntregable(false);
    }
  };

  const save = async () => {
    if (!name.trim()) { setErr('El nombre no puede quedar vacío.'); return; }
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/epicas/${epica.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(), fase: fase || null, startDate: startDate || null, endDate: endDate || null,
          entregables: entregables.filter((e) => e.label?.trim() || e.url?.trim()),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar.');
      onSaved();
    } catch (e) {
      setErr(e.message || 'No se pudo guardar.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="knx-epica-edit">
      {err && <p className="knx-canvas-error" style={{ flexBasis: '100%' }}>{err}</p>}
      <div className="knx-canvas-meta-field" style={{ flexBasis: '100%' }}>
        <label className="knx-canvas-meta-field-label">Nombre</label>
        <input className="knx-canvas-meta-select" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </div>
      <div className="knx-canvas-meta-field">
        <label className="knx-canvas-meta-field-label">Fase</label>
        <select className="knx-canvas-meta-select" value={fase} onChange={(e) => setFase(e.target.value)}>
          <option value="">Sin fase</option>
          {FASE_OPTIONS.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
      </div>
      <div className="knx-canvas-meta-field">
        <label className="knx-canvas-meta-field-label">Inicio</label>
        <input type="date" className="knx-canvas-meta-select" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
      </div>
      <div className="knx-canvas-meta-field">
        <label className="knx-canvas-meta-field-label">Fin</label>
        <input type="date" className="knx-canvas-meta-select" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
      </div>
      <div className="knx-canvas-meta-field" style={{ flexBasis: '100%' }}>
        <label className="knx-canvas-meta-field-label">Entregables</label>
        {uploadErr && <p className="knx-canvas-error">{uploadErr}</p>}
        <div className="knx-entregables-list">
          {entregables.map((e, idx) => (
            <div key={idx} className="knx-entregable-row">
              <input placeholder="Nombre (ej. Organigrama)" value={e.label ?? ''} onChange={(ev) => updateEntregable(idx, 'label', ev.target.value)} />
              <input placeholder="URL" value={e.url ?? ''} onChange={(ev) => updateEntregable(idx, 'url', ev.target.value)} />
              <button type="button" className="knx-side-panel-close" aria-label="Quitar" onClick={() => removeEntregable(idx)}>×</button>
            </div>
          ))}
          <div className="knx-entregable-row">
            <button type="button" className="knx-canvas-mini" onClick={addEntregable}>+ Agregar link</button>
            <label className="knx-canvas-mini" style={{ cursor: uploadingEntregable ? 'default' : 'pointer', opacity: uploadingEntregable ? 0.5 : 1 }}>
              {uploadingEntregable ? 'Subiendo…' : '+ Subir a Drive'}
              <input type="file" style={{ display: 'none' }} disabled={uploadingEntregable} onChange={(ev) => uploadEntregable(ev.target.files?.[0])} />
            </label>
          </div>
        </div>
      </div>
      <div className="knx-canvas-newcol-actions">
        <button type="button" className="knx-canvas-mini" disabled={saving} onClick={save}>Guardar</button>
        <button type="button" className="knx-canvas-mini" onClick={onCancel}>Cancelar</button>
      </div>
    </div>
  );
}

// Panel de detalle de una Épica — reemplaza la antigua tarjeta expandible: se abre al hacer click
// en el nombre de una épica en el Roadmap. Reusa .knx-side-panel (ya existente, overlay fijo a la
// derecha — ver TaskDetailPanel en KaiNextSprints.jsx) y el patrón de chat lateral ya probado en
// KaiNextAnalisis.jsx (panelMessages/sendToPanel), pero el chat pega a una ruta propia y liviana
// (.../dev/epicas/{epicaId}/ask) en vez del chat agéntico completo, para que las respuestas queden
// ancladas a esta épica y no se mezclen con el historial general de conversaciones.
function EpicaDetailPanel({ tenant, projectId, epica, index, total, activeSprint, canManage, canWork, canEditTask, onPrev, onNext, onClose, onReload }) {
  const [closing, handleClose] = useSidePanelClose(onClose);
  const [editing, setEditing] = useState(false);
  const [editDirty, setEditDirty] = useState(false);
  const hasPendingChanges = editing && editDirty;
  const [pendingExit, setPendingExit] = useState(null);
  const requestExit = (exit) => {
    if (hasPendingChanges) setPendingExit(() => exit);
    else exit();
  };

  useEffect(() => {
    if (!hasPendingChanges) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasPendingChanges]);

  // Igual que el detalle de tarea: clic afuera cierra, salvo que sea otra épica del Roadmap (esa
  // ya cambia el panel sola). Con cambios pendientes se frena el clic y se pregunta antes.
  const panelRef = useRef(null);
  const pressStartedInside = useRef(false);
  const skipExitGuard = useRef(false);
  useEffect(() => {
    const onDocMouseDown = (e) => {
      pressStartedInside.current = !!panelRef.current?.contains(e.target);
      if (hasPendingChanges || e.target.closest('.knx-gantt-row')) return;
      if (panelRef.current && !panelRef.current.contains(e.target)) handleClose();
    };
    const onDocClickCapture = (e) => {
      const startedInside = pressStartedInside.current;
      pressStartedInside.current = false;
      if (!hasPendingChanges || skipExitGuard.current || startedInside) return;
      if (panelRef.current?.contains(e.target) || e.target.closest('.knx-confirm-backdrop, .knx-ficha-share-backdrop')) return;
      e.preventDefault();
      e.stopPropagation();
      const target = e.target;
      setPendingExit(() => () => {
        skipExitGuard.current = true;
        target.click();
        skipExitGuard.current = false;
        if (!target.closest('.knx-gantt-row')) handleClose();
      });
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('click', onDocClickCapture, true);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('click', onDocClickCapture, true);
    };
  }, [handleClose, hasPendingChanges]);
  const [historias, setHistorias] = useState(null);
  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [sending, setSending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteErr, setDeleteErr] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteErr(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/epicas/${epica.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo eliminar.');
      setConfirmDelete(false);
      handleClose();
      onReload();
    } catch (e) {
      setDeleteErr(e.message || 'No se pudo eliminar.');
    } finally {
      setDeleting(false);
    }
  };

  const loadHistorias = () => {
    fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/epicas/${epica.id}/tareas`)
      .then((r) => r.json())
      .then((d) => setHistorias(d.tareas ?? []));
  };
  useEffect(() => {
    setHistorias(null);
    setMessages([]);
    setEditing(false);
    loadHistorias();
  }, [tenant, projectId, epica.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const doneCount = historias?.filter((t) => t.status === 'Done').length ?? 0;
  const totalCount = historias?.length ?? 0;
  const color = FASE_COLORS[epica.fase] ?? '#9CA3AF';

  const sendChat = async (question) => {
    const q = question.trim();
    if (!q || sending) return;
    setMessages((prev) => [...prev, { role: 'user', content: q }]);
    setChatInput('');
    setSending(true);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/epicas/${epica.id}/ask`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, history: messages }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo responder.');
      setMessages((prev) => [...prev, { role: 'assistant', content: data.answer }]);
    } catch (e) {
      setMessages((prev) => [...prev, { role: 'assistant', content: e.message || 'No se pudo responder.' }]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={`knx-side-panel${closing ? ' knx-side-panel--closing' : ''}`} ref={panelRef}>
      <KaiNextConfirmDialog
        open={!!pendingExit}
        title="Cambios sin guardar"
        message="Tienes cambios pendientes en esta épica. Si sales ahora, se perderán."
        confirmLabel="Descartar cambios"
        onCancel={() => setPendingExit(null)}
        onConfirm={() => { const exit = pendingExit; setPendingExit(null); exit(); }}
      />
      <div className="knx-side-panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button type="button" className="knx-side-panel-close" aria-label="Épica anterior" onClick={() => requestExit(onPrev)} disabled={index <= 0}>‹</button>
          <button type="button" className="knx-side-panel-close" aria-label="Épica siguiente" onClick={() => requestExit(onNext)} disabled={index >= total - 1}>›</button>
          <span className="knx-canvas-ficha-progress" style={{ marginLeft: 6 }}>{index + 1} de {total}</span>
        </div>
        <button type="button" className="knx-side-panel-close" aria-label="Cerrar panel" onClick={() => requestExit(() => handleClose())}>×</button>
      </div>
      <div className="knx-side-panel-thread">
        <h3 className="knx-epica-panel-title">{epica.name}</h3>
        <div className="knx-epica-panel-badges">
          <span className="knx-epica-fase-badge" style={{ color, background: `${color}1A` }}>{epica.fase ?? 'Sin fase'}</span>
          {canManage && <button type="button" className="knx-canvas-icon-btn" title="Editar nombre/fase/fechas" onClick={() => (editing ? requestExit(() => setEditing(false)) : setEditing(true))}>✎</button>}
          {canManage && <button type="button" className="knx-canvas-icon-btn knx-canvas-icon-btn--danger" title="Eliminar épica" onClick={() => setConfirmDelete(true)}>🗑</button>}
        </div>
        {deleteErr && <p className="knx-canvas-error">{deleteErr}</p>}

        {editing && (
          <EditEpicaForm
            tenant={tenant}
            projectId={projectId}
            epica={epica}
            onDirtyChange={setEditDirty}
            onCancel={() => setEditing(false)}
            onSaved={() => { setEditDirty(false); setEditing(false); onReload(); }}
          />
        )}

        <div className="knx-epica-panel-stats">
          <div className="knx-epica-panel-stat-item">
            <span className="knx-canvas-meta-field-label">Fechas</span>
            <span>{epica.startDate && epica.endDate ? `${formatShortDate(epica.startDate)} → ${formatShortDate(epica.endDate)}` : 'Sin fecha'}</span>
          </div>
          <div className="knx-epica-panel-stat-item">
            <span className="knx-canvas-meta-field-label">Avance</span>
            <div className="knx-epica-progress-row">
              <div className="knx-epica-progress-bar"><div className="knx-epica-progress-fill" style={{ width: totalCount ? `${(doneCount / totalCount) * 100}%` : '0%' }} /></div>
              <span className="knx-canvas-ficha-progress">{doneCount}/{totalCount}</span>
            </div>
          </div>
        </div>

        {epica.notas && <p className="knx-epica-notas" style={{ marginLeft: 0 }}>{epica.notas}</p>}

        {epica.entregables?.length > 0 && (
          <div className="knx-epica-panel-stat-item" style={{ marginTop: 10 }}>
            <span className="knx-canvas-meta-field-label">Entregables</span>
            <div className="knx-entregables-list">
              {epica.entregables.map((e, idx) => (
                <a key={idx} href={e.url} target="_blank" rel="noreferrer" className="knx-entregable-link">
                  {e.label || e.url}
                </a>
              ))}
            </div>
          </div>
        )}

        <div style={{ marginTop: 10 }}>
          <h4 className="knx-canvas-meta-field-label">Historias · {totalCount}</h4>
          <EpicaTareas tenant={tenant} projectId={projectId} epicaId={epica.id} activeSprint={activeSprint} canWork={canWork} canEditTask={canEditTask} onReload={onReload} />
        </div>

        <ItemFeedback tenant={tenant} projectId={projectId} target={{ type: 'epica', id: epica.id }} />

        {messages.map((m, i) => (
          <div key={i} className={`knx-side-msg knx-side-msg--${m.role}`}>{m.content}</div>
        ))}
        {sending && <div className="knx-side-thinking"><span className="knx-thinking-dot" /> Kai está pensando…</div>}
      </div>
      <form className="knx-side-panel-input" onSubmit={(e) => { e.preventDefault(); sendChat(chatInput); }}>
        <input value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder="Preguntale a Kai sobre esta épica…" disabled={sending} />
        <button type="submit" disabled={sending || !chatInput.trim()}>Enviar</button>
      </form>
      <KaiNextConfirmDialog
        open={confirmDelete}
        title="Eliminar épica"
        message={`¿Eliminar "${epica.name}"? No se puede deshacer. Solo se puede borrar si no tiene historias.`}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}

// Rollup a nivel Proyecto: agrupa TODAS las épicas (todas las iniciativas) por Fase, con el
// rango de fechas (mín. inicio / máx. fin) de las que ya tienen fecha en esa fase. No inventa
// fechas "propuestas" — fases sin ninguna épica muestran "Sin épicas".
function FaseStepper({ iniciativas }) {
  const allEpicas = iniciativas.flatMap((i) => i.epicas);
  const porFase = FASE_OPTIONS.map((fase) => {
    const epicas = allEpicas.filter((e) => e.fase === fase);
    const dated = epicas.filter((e) => e.startDate && e.endDate);
    const starts = dated.map((e) => e.startDate).sort();
    const ends = dated.map((e) => e.endDate).sort();
    return { fase, count: epicas.length, start: starts[0] ?? null, end: ends[ends.length - 1] ?? null };
  });

  return (
    <div className="knx-fase-stepper">
      {porFase.map((f, idx) => (
        <div className={`knx-fase-step${!f.count ? ' knx-fase-step--empty' : ''}`} key={f.fase}>
          <div className="knx-fase-step-top">
            <span className="knx-fase-step-dot" style={{ background: FASE_COLORS[f.fase], borderColor: FASE_COLORS[f.fase] }} />
            {idx < porFase.length - 1 && <span className="knx-fase-step-line" style={{ background: FASE_COLORS[f.fase] }} />}
          </div>
          <span className="knx-fase-step-name">{f.fase}</span>
          <span className="knx-fase-step-dates">
            {!f.count ? 'Sin épicas' : f.start ? `${formatShortDate(f.start)} → ${formatShortDate(f.end)}` : `${f.count} épica${f.count !== 1 ? 's' : ''} sin fecha`}
          </span>
        </div>
      ))}
    </div>
  );
}

// Mismo alta de tarea que ya existe por Épica (EpicaTareas/NewTareaForm), pero disponible desde
// el Tablero — acá no hay una épica implícita, así que se elige (agrupada por Iniciativa); el
// resto (proyecto/iniciativa) ya está dado por estar parado en este proyecto, no hace falta
// repetir ese picker como en el "Nueva tarea" de Sprints (que sí es multi-proyecto).
function NewTareaModal({ tenant, projectId, iniciativas, equipo, activeSprint, onClose, onCreated }) {
  const [colaboradorIds, setColaboradorIds] = useState([]);
  const epicasOptions = iniciativas.map((ini) => ({ iniciativaName: ini.name, epicas: ini.epicas }));
  const firstEpicaId = epicasOptions.flatMap((g) => g.epicas)[0]?.id || '';

  const [epicaId, setEpicaId] = useState(firstEpicaId);
  const [title, setTitle] = useState('');
  const [addToSprint, setAddToSprint] = useState(!!activeSprint);
  const [taskType, setTaskType] = useState('');
  const [priority, setPriority] = useState('');
  const [severity, setSeverity] = useState('');
  const [responsableId, setResponsableId] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [estimatedHours, setEstimatedHours] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);

  const submit = async () => {
    if (!epicaId) { setErr('Elige una épica.'); return; }
    if (!title.trim() || !description.trim() || !startDate || !endDate || !estimatedHours) {
      setErr('Completa título, descripción, fechas y estimación.');
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/epicas/${epicaId}/tareas`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title, sprintId: addToSprint && activeSprint ? activeSprint.id : null, startDate, endDate, estimatedHours,
          taskType: taskType || undefined, priority: priority || undefined, severity: severity || undefined,
          responsableId: responsableId || undefined, description,
          colaboradorIds: colaboradorIds.filter((id) => id !== responsableId),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo crear.');
      onCreated();
    } catch (e) {
      setErr(e.message || 'No se pudo crear.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="knx-ficha-share-backdrop" onClick={onClose}>
      <div className="knx-ficha-review-modal" onClick={(e) => e.stopPropagation()} style={{ width: 'min(460px, 92vw)' }}>
        <div className="knx-ficha-review-head">
          <div><h3 className="knx-ficha-review-title">Nueva tarea</h3></div>
          <button type="button" className="knx-side-panel-close" aria-label="Cerrar" onClick={onClose}>×</button>
        </div>
        {err && <p className="knx-canvas-error">{err}</p>}
        <div className="knx-ficha-review-field" style={{ marginBottom: 10 }}>
          <label>Épica</label>
          <select className="knx-canvas-meta-select" value={epicaId} onChange={(e) => setEpicaId(e.target.value)}>
            {epicasOptions.map((g) => (
              <optgroup key={g.iniciativaName} label={g.iniciativaName}>
                {g.epicas.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
        <input className="knx-canvas-meta-select" placeholder="Título de la tarea…" value={title} onChange={(e) => setTitle(e.target.value)} style={{ marginBottom: 10 }} />
        <div className="knx-canvas-meta-form-row">
          <select className="knx-canvas-meta-select" value={taskType} onChange={(e) => { setTaskType(e.target.value); if (!SEVERITY_APPLIES_TO.has(e.target.value)) setSeverity(''); }}>
            <option value="">Tipo: sin definir</option>
            {TASK_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className="knx-canvas-meta-select" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">Prioridad: sin definir</option>
            {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        {SEVERITY_APPLIES_TO.has(taskType) && (
          <select className="knx-canvas-meta-select" value={severity} onChange={(e) => setSeverity(e.target.value)} style={{ marginTop: 8 }}>
            <option value="">Severidad: sin definir</option>
            {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
        <select className="knx-canvas-meta-select" value={responsableId} onChange={(e) => setResponsableId(e.target.value)} style={{ marginTop: 8 }}>
          <option value="">Responsable: sin asignar</option>
          {(equipo ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <KaiNextColaboradoresPicker
          options={colaboradorOptions(equipo, responsableId)}
          value={colaboradorIds.filter((id) => id !== responsableId)}
          onChange={setColaboradorIds}
        />
        {activeSprint ? (
          <label className="knx-canvas-meta-checkbox" style={{ marginTop: 8, marginBottom: 10 }}>
            <input type="checkbox" checked={addToSprint} onChange={(e) => setAddToSprint(e.target.checked)} />
            <span className="knx-canvas-meta-checkbox-box" />
            Agregar directamente al sprint activo ({activeSprint.title})
          </label>
        ) : (
          <p className="knx-canvas-meta-empty" style={{ marginTop: 8, marginBottom: 10 }}>Sin sprint activo todavía — la tarea queda en backlog.</p>
        )}
        <div className="knx-canvas-meta-form-row">
          <div className="knx-canvas-meta-field">
            <label className="knx-canvas-meta-field-label">Inicio</label>
            <input type="date" className="knx-canvas-meta-select" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div className="knx-canvas-meta-field">
            <label className="knx-canvas-meta-field-label">Fin</label>
            <input type="date" className="knx-canvas-meta-select" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        </div>
        <input className="knx-canvas-meta-select" type="number" placeholder="Estimación (horas)" value={estimatedHours} onChange={(e) => setEstimatedHours(e.target.value)} style={{ marginTop: 8 }} />
        <textarea className="knx-canvas-meta-select" rows={2} placeholder="Descripción" value={description} onChange={(e) => setDescription(e.target.value)} style={{ marginTop: 8 }} />
        <div className="knx-canvas-ficha-draft-actions" style={{ marginTop: 16 }}>
          <button type="button" className="knx-canvas-mini" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="button" className="knx-analisis-sources-save" onClick={submit} disabled={saving}>{saving ? 'Creando…' : 'Crear tarea'}</button>
        </div>
      </div>
    </div>
  );
}

function ScheduleModal({ onCancel, onConfirm }) {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [estimatedHours, setEstimatedHours] = useState('');
  const [err, setErr] = useState(null);

  const submit = () => {
    if (!startDate || !endDate || !estimatedHours) { setErr('Completa fecha de inicio, fin y estimación.'); return; }
    onConfirm({ startDate, endDate, estimatedHours });
  };

  return (
    <div className="knx-ficha-share-backdrop" onClick={onCancel}>
      <div className="knx-ficha-review-modal" onClick={(e) => e.stopPropagation()} style={{ width: 'min(420px, 92vw)' }}>
        <div className="knx-ficha-review-head">
          <div><h3 className="knx-ficha-review-title">Completa la tarea antes de moverla</h3></div>
          <button type="button" className="knx-side-panel-close" aria-label="Cerrar" onClick={onCancel}>×</button>
        </div>
        {err && <p className="knx-canvas-error">{err}</p>}
        <div className="knx-canvas-meta-form-row">
          <div className="knx-canvas-meta-field">
            <label className="knx-canvas-meta-field-label">Inicio</label>
            <input type="date" className="knx-canvas-meta-select" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div className="knx-canvas-meta-field">
            <label className="knx-canvas-meta-field-label">Fin</label>
            <input type="date" className="knx-canvas-meta-select" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        </div>
        <input className="knx-canvas-meta-select" type="number" placeholder="Estimación (horas)" value={estimatedHours} onChange={(e) => setEstimatedHours(e.target.value)} style={{ marginTop: 8 }} />
        <div className="knx-canvas-ficha-draft-actions" style={{ marginTop: 16 }}>
          <button type="button" className="knx-canvas-mini" onClick={onCancel}>Cancelar</button>
          <button type="button" className="knx-analisis-sources-save" onClick={submit}>Guardar y mover</button>
        </div>
      </div>
    </div>
  );
}

// Gate separado del de ScheduleModal — entrar a Hecho exige horas reales, no fecha/estimación
// (antes se reusaba por error el modal de fechas para esto, ver requestStatusChange).
function HoursModal({ onCancel, onConfirm }) {
  const [actualHours, setActualHours] = useState('');
  const [err, setErr] = useState(null);

  const submit = () => {
    if (actualHours === '') { setErr('Completa las horas reales.'); return; }
    onConfirm({ actualHours });
  };

  return (
    <div className="knx-ficha-share-backdrop" onClick={onCancel}>
      <div className="knx-ficha-review-modal" onClick={(e) => e.stopPropagation()} style={{ width: 'min(360px, 92vw)' }}>
        <div className="knx-ficha-review-head">
          <div><h3 className="knx-ficha-review-title">Carga las horas reales antes de marcarla Hecho</h3></div>
          <button type="button" className="knx-side-panel-close" aria-label="Cerrar" onClick={onCancel}>×</button>
        </div>
        {err && <p className="knx-canvas-error">{err}</p>}
        <input className="knx-canvas-meta-select" type="number" min="0" step="0.5" placeholder="Horas reales" value={actualHours} onChange={(e) => setActualHours(e.target.value)} />
        <div className="knx-canvas-ficha-draft-actions" style={{ marginTop: 16 }}>
          <button type="button" className="knx-canvas-mini" onClick={onCancel}>Cancelar</button>
          <button type="button" className="knx-analisis-sources-save" onClick={submit}>Guardar y mover</button>
        </div>
      </div>
    </div>
  );
}

// Asignar una tarea sin sprint a un sprint real — mismo addExistingTask que ya usa el tablero
// real de Sprints para "jalar" una tarea existente, expuesto acá para no tener que ir al otro
// tablero solo para esto.
function AssignSprintControl({ pageId, activeSprint, onAssigned }) {
  const [saving, setSaving] = useState(false);

  if (!activeSprint) return null;

  const confirm = async (e) => {
    e.stopPropagation();
    setSaving(true);
    try {
      await onAssigned(pageId, activeSprint.id);
    } finally {
      setSaving(false);
    }
  };

  return (
    <button type="button" className="knx-sprint-assign-pill" disabled={saving} onClick={confirm}>
      {saving ? 'Agregando…' : `${activeSprint.title} →`}
    </button>
  );
}

// Kanban propio del proyecto (todas las iniciativas) — mismo criterio visual que el tablero real
// de Sprints pero implementación independiente, sin importar/tocar KaiNextSprints.jsx.
// Carriles por Épica (no por Iniciativa) — con solo 1-2 iniciativas por proyecto, agrupar por
// iniciativa colapsa casi siempre a un único carril gigante; la épica es el nivel donde de
// verdad varía qué se está trabajando sprint a sprint / en el tablero. Compartido entre Tablero
// y Sprints para no duplicar el criterio de agrupación.
function buildEpicaLanes(tasks, iniciativas) {
  // uniformType: si TODAS las tareas del carril comparten el mismo Tipo (ej. heredado de la
  // Fase de la épica, ver backfill de Tipo = Desarrollo), el tag se oculta tarjeta por tarjeta —
  // repetir el mismo tag en cada una del carril es puro ruido.
  const toLane = (id, name, laneTasks, iniciativaName) => {
    const uniformType = laneTasks.length > 0 && laneTasks.every((t) => t.taskType && t.taskType === laneTasks[0].taskType)
      ? laneTasks[0].taskType : null;
    const doneCount = laneTasks.filter((t) => t.status === 'Done').length;
    const backlogCount = laneTasks.filter((t) => t.status === 'Backlog').length;
    return { id, name, tasks: laneTasks, uniformType, doneCount, backlogCount, iniciativaName };
  };
  const allEpicas = iniciativas.flatMap((ini) => ini.epicas.map((e) => ({ id: e.id, name: e.name, iniciativaName: ini.name })));
  const epicaIds = new Set(allEpicas.map((e) => e.id));
  const lanes = allEpicas
    .map((e) => toLane(e.id, e.name, tasks.filter((t) => t.epicaId === e.id), e.iniciativaName))
    .filter((lane) => lane.tasks.length > 0);
  const sinEpica = tasks.filter((t) => !t.epicaId || !epicaIds.has(t.epicaId));
  if (sinEpica.length) lanes.push(toLane('__sin_epica', 'Sin épica', sinEpica));
  return lanes;
}

// Nombre del carril + chevron colapsable — mismo look en Tablero y Sprints. `full` es la
// variante de cabecera ancha (carril expandido, arriba de sus tarjetas): nombre completo,
// "N tareas" y barra de avance — la compacta (carril colapsado, columna angosta) solo
// chevron + nombre truncado + conteo.
function LaneToggle({ name, iniciativaName, count, doneCount = 0, collapsed, onToggle, full }) {
  const pct = count > 0 ? Math.round((doneCount / count) * 100) : 0;
  const nameBlock = (
    <span className="knx-sprintboard-lane-name">
      {name}
      {iniciativaName && <span className="knx-sprintboard-lane-sub">{iniciativaName}</span>}
    </span>
  );
  return (
    <button type="button" className={`knx-sprintboard-lane-toggle${full ? ' knx-sprintboard-lane-toggle--full' : ''}`} onClick={onToggle} title={name}>
      <svg className={`knx-sprintboard-lane-chevron${collapsed ? ' knx-sprintboard-lane-chevron--collapsed' : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
      {full ? (
        <>
          {nameBlock}
          <span className="knx-sprintboard-lane-stat">
            <span className="knx-sprintboard-lane-count">{count} tarea{count !== 1 ? 's' : ''}</span>
            <span className="knx-sprintboard-lane-progress"><span className="knx-sprintboard-lane-progress-fill" style={{ width: `${pct}%` }} /></span>
          </span>
        </>
      ) : (
        // El nombre crece para llenar el espacio (flex:1) y empuja el badge al borde derecho
        // de su columna — fijo ahí sin importar cuán largo sea el nombre, así queda alineado en
        // columna con el resto de las filas.
        <>
          {nameBlock}
          <span className="knx-sprintboard-cell-count">{count}</span>
        </>
      )}
    </button>
  );
}

function ProjectBoard({ canManage, canWork, canEditTask = () => canWork, canDeleteTask = () => canManage, tenant, projectId, board, onReload, iniciativas, activeSprint, onOptimisticMove, initialTaskId = null }) {
  const [scheduleFor, setScheduleFor] = useState(null); // { taskId, status }
  const [hoursFor, setHoursFor] = useState(null); // { taskId, status }
  const [newTareaOpen, setNewTareaOpen] = useState(false);
  // Desde un aviso (?task=): la tarea se abre sola apenas carga el tablero.
  const [selectedTaskId, setSelectedTaskId] = useState(initialTaskId);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [justMovedTaskId, setJustMovedTaskId] = useState(null);
  const [collapsedLanes, setCollapsedLanes] = useState(new Set());
  const [err, setErr] = useState(null);
  const [responsableFilter, setResponsableFilter] = useState('');
  const [epicaFilter, setEpicaFilter] = useState('');

  // Se limpia recién después de que `board` ya trajo a la tarea en su nueva columna — así la
  // animación de "acabo de llegar" (.knx-board-card--entering) juega sobre la tarjeta ya
  // posicionada, no sobre la vieja. Mismo patrón que KaiNextSprints.jsx. Tiene que ir ANTES del
  // return condicional de abajo (board === null en el primer render) — si no, el useEffect no se
  // llama siempre en el mismo orden entre renders y React tira "change in order of Hooks".
  useEffect(() => {
    if (!justMovedTaskId) return;
    const t = setTimeout(() => setJustMovedTaskId(null), 450);
    return () => clearTimeout(t);
  }, [board]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!board) return <p className="knx-knowledge-empty">Cargando…</p>;
  const { tasks, columns, equipo } = board;
  const selectedTask = selectedTaskId ? tasks.find((t) => t.id === selectedTaskId) : null;
  // Anidados entre sí: elegir un Responsable acota el select de Épica a solo las épicas donde
  // ESE responsable tiene tareas, y viceversa — no son dos filtros independientes.
  const epicaIdsForResponsable = new Set(tasks.filter((t) => !responsableFilter || t.responsableName === responsableFilter).map((t) => t.epicaId).filter(Boolean));
  const epicaOptions = iniciativas.flatMap((ini) => ini.epicas.map((e) => ({ id: e.id, name: e.name }))).filter((e) => epicaIdsForResponsable.has(e.id));
  const responsableOptions = Array.from(new Set(
    tasks.filter((t) => !epicaFilter || t.epicaId === epicaFilter).map((t) => t.responsableName).filter(Boolean),
  )).sort();
  const onResponsableFilterChange = (value) => {
    setResponsableFilter(value);
    if (epicaFilter && !tasks.some((t) => t.epicaId === epicaFilter && (!value || t.responsableName === value))) setEpicaFilter('');
  };
  const onEpicaFilterChange = (value) => {
    setEpicaFilter(value);
    if (responsableFilter && !tasks.some((t) => t.responsableName === responsableFilter && (!value || t.epicaId === value))) setResponsableFilter('');
  };
  const filteredTasks = tasks.filter((t) => {
    if (responsableFilter && t.responsableName !== responsableFilter) return false;
    if (epicaFilter && t.epicaId !== epicaFilter) return false;
    return true;
  });
  const lanes = buildEpicaLanes(filteredTasks, iniciativas);
  const toggleLane = (id) => setCollapsedLanes((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const expandAll = () => setCollapsedLanes(new Set());
  const collapseAll = () => setCollapsedLanes(new Set(lanes.map((l) => l.id)));
  const allLanesCollapsed = lanes.length > 0 && lanes.every((l) => collapsedLanes.has(l.id));
  const gridCols = { gridTemplateColumns: `repeat(${columns.length}, minmax(140px, 1fr))` };

  const patch = async (payload) => {
    const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/board`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo actualizar.');
  };

  // Pinta la tarjeta en su columna nueva AL INSTANTE (sin esperar la ida y vuelta a Notion) — si
  // el PATCH falla, vuelve a su columna anterior. Mismo criterio que moveTaskOptimistic en
  // KaiNextSprints.jsx, para que el drop "pegue" al toque.
  const move = async (pageId, status) => {
    setErr(null);
    const prevStatus = tasks.find((t) => t.id === pageId)?.status;
    setJustMovedTaskId(pageId);
    onOptimisticMove(pageId, status);
    try {
      await patch({ action: 'move_task', pageId, status });
      onReload();
    } catch (e) {
      setErr(e.message);
      if (prevStatus) onOptimisticMove(pageId, prevStatus);
    }
  };

  // Dos gates independientes, no uno solo: salir de Backlog exige fecha inicio/fin/estimación
  // (lo de siempre); entrar a Hecho exige horas reales — son reglas sobre campos distintos, así
  // que cada una abre su propio modal en vez de reusar el de la otra (antes pasaba esto último:
  // mover a Hecho con la estimación vacía abría el modal de fechas pidiendo lo que no corresponde).
  const requestStatusChange = (taskId, status) => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task || task.status === status) return;
    const incompleta = status !== 'Backlog' && (!task.startDate || !task.dueDate || task.estimatedHours == null);
    if (incompleta) {
      setScheduleFor({ taskId, status });
      return;
    }
    if (status === 'Done' && task.actualHours == null) {
      setHoursFor({ taskId, status });
      return;
    }
    move(taskId, status);
  };

  // Dentro de un sprint no debería quedar nada en Backlog — si la tarea ya tiene fecha de fin y
  // estimación, pasa directo a "Por hacer" al asignarla; si le faltan, se abre el mismo
  // ScheduleModal que ya exige completarlos antes de salir de Backlog (misma validación que el
  // drag-and-drop, ver requestStatusChange).
  const assignSprint = async (pageId, sprintId) => {
    setErr(null);
    try {
      await patch({ action: 'assign_sprint', pageId, sprintId });
      const task = tasks.find((t) => t.id === pageId);
      if (task?.status === 'Backlog') {
        requestStatusChange(pageId, 'Not started');
      } else {
        onReload();
      }
    } catch (e) {
      setErr(e.message);
    }
  };

  const confirmSchedule = async ({ startDate, endDate, estimatedHours }) => {
    const { taskId, status } = scheduleFor;
    setScheduleFor(null);
    setErr(null);
    try {
      await patch({ action: 'update_schedule', pageId: taskId, startDate, endDate, estimatedHours });
      const task = tasks.find((t) => t.id === taskId);
      if (status === 'Done' && task?.actualHours == null) {
        setHoursFor({ taskId, status });
        return;
      }
      await move(taskId, status);
    } catch (e) {
      setErr(e.message);
    }
  };

  const confirmHours = async ({ actualHours }) => {
    const { taskId, status } = hoursFor;
    setHoursFor(null);
    setErr(null);
    try {
      await patch({ action: 'update_actual_hours', pageId: taskId, actualHours });
      await move(taskId, status);
    } catch (e) {
      setErr(e.message);
    }
  };

  const detailAction = async (action, extra) => {
    if (!selectedTask) return;
    if (action === 'move_task') {
      requestStatusChange(selectedTask.id, extra.status);
      return;
    }
    setErr(null);
    try {
      await patch({ action, pageId: selectedTask.id, ...extra });
      onReload();
      return true;
    } catch (e) {
      setErr(e.message);
      return false;
    }
  };

  const createSubtask = async (title) => {
    if (!selectedTask) return;
    setErr(null);
    try {
      await patch({
        action: 'create_subtask', pageId: selectedTask.id, title,
        proyectoId: selectedTask.proyectoId, iniciativaId: selectedTask.iniciativaId, epicaId: selectedTask.epicaId,
      });
      onReload();
    } catch (e) {
      setErr(e.message);
    }
  };

  const confirmRemove = async () => {
    const taskId = removeTarget;
    setRemoveTarget(null);
    setSelectedTaskId(null);
    setErr(null);
    try {
      await patch({ action: 'remove_task', pageId: taskId });
      onReload();
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <div className="knx-board">
      {err && <p className="knx-canvas-error">{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <div className="knx-board-filter-group">
          <select className="knx-canvas-meta-select" value={responsableFilter} onChange={(e) => onResponsableFilterChange(e.target.value)}>
            <option value="">Todos los responsables</option>
            {responsableOptions.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          <select className="knx-canvas-meta-select" value={epicaFilter} onChange={(e) => onEpicaFilterChange(e.target.value)}>
            <option value="">Todas las épicas</option>
            {epicaOptions.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </div>
        {lanes.length > 1 && (
          <button type="button" className="knx-analisis-compare" onClick={allLanesCollapsed ? expandAll : collapseAll}>
            {allLanesCollapsed ? 'Expandir todo' : 'Colapsar todo'}
          </button>
        )}
        {canWork && <button type="button" className="knx-new-chat" onClick={() => setNewTareaOpen(true)}>+ Nueva tarea</button>}
      </div>
      {!lanes.length ? (
        <p className="knx-knowledge-empty">
          {responsableFilter || epicaFilter ? 'Ninguna tarea coincide con el filtro.' : 'Sin tareas en este proyecto todavía.'}
        </p>
      ) : (
        <>
          <div className="knx-sprintboard-row knx-sprintboard-header" style={gridCols}>
            {columns.map((col) => (
              <span key={col.id} className="knx-sprintboard-col-label">{col.name} <span className="knx-sprintboard-col-total">{filteredTasks.filter((t) => t.status === col.id).length}</span></span>
            ))}
          </div>
          {lanes.map((lane) => {
            const collapsed = collapsedLanes.has(lane.id);
            return (
              <div key={lane.id}>
                {collapsed ? (
                  // Colapsado: todo en UNA sola fila — nombre+chevron ocupa la columna de
                  // Backlog (con SU conteo ahí mismo, en círculo, en vez de una celda aparte) y
                  // las otras 4 columnas siguen normales al lado — así no se corre nada.
                  <div className="knx-sprintboard-row" style={gridCols}>
                    <LaneToggle name={lane.name} iniciativaName={lane.iniciativaName} count={lane.backlogCount} collapsed onToggle={() => toggleLane(lane.id)} />
                    {columns.filter((col) => col.id !== 'Backlog').map((col) => {
                      const cellTasks = lane.tasks.filter((t) => t.status === col.id);
                      return (
                        <div key={col.id} className="knx-sprintboard-cell knx-sprintboard-cell--collapsed">
                          {cellTasks.length > 0 ? <span className="knx-sprintboard-cell-count">{cellTasks.length}</span> : <span className="knx-sprintboard-cell-dash">—</span>}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <>
                  <div style={{ display: 'grid', ...gridCols }}>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <LaneToggle name={lane.name} iniciativaName={lane.iniciativaName} count={lane.tasks.length} doneCount={lane.doneCount} collapsed={false} onToggle={() => toggleLane(lane.id)} full />
                    </div>
                  </div>
                  <div className="knx-sprintboard-row knx-sprintboard-row--expanded" style={gridCols}>
                    {columns.map((col) => {
                      const cellTasks = lane.tasks.filter((t) => t.status === col.id);
                      return (
                        <div key={col.id} className="knx-sprintboard-cell">
                          {cellTasks.map((t) => (
                            <div key={t.id}>
                              <DevTaskCard
                                task={t}
                                columns={columns}
                                onOpen={setSelectedTaskId}
                                onStatusChange={(task, status) => requestStatusChange(task.id, status)}
                                showStatusSelect={false}
                                entering={justMovedTaskId === t.id}
                                allTasks={tasks}
                              />
                              {canEditTask(t) && !t.sprintIds?.length && <AssignSprintControl pageId={t.id} activeSprint={activeSprint} onAssigned={assignSprint} />}
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                  </>
                )}
              </div>
            );
          })}
        </>
      )}
      {scheduleFor && <ScheduleModal onCancel={() => setScheduleFor(null)} onConfirm={confirmSchedule} />}
      {hoursFor && <HoursModal onCancel={() => setHoursFor(null)} onConfirm={confirmHours} />}
      {newTareaOpen && (
        <NewTareaModal
          tenant={tenant}
          projectId={projectId}
          iniciativas={iniciativas}
          equipo={equipo}
          activeSprint={activeSprint}
          onClose={() => setNewTareaOpen(false)}
          onCreated={() => { setNewTareaOpen(false); onReload(); }}
        />
      )}
      {selectedTask && (
        <DevTaskDetailPanel
          key={selectedTask.id}
          canManage={canManage}
          canEdit={canEditTask(selectedTask)}
          canDelete={canDeleteTask(selectedTask)}
          canEditTask={canEditTask}
          tenant={tenant}
          projectId={projectId}
          task={selectedTask}
          equipo={equipo}
          columns={columns}
          onClose={() => setSelectedTaskId(null)}
          onAction={detailAction}
          onRemove={() => setRemoveTarget(selectedTask.id)}
          allTasks={tasks}
          onCreateSubtask={createSubtask}
          onToggleSubtask={(childId, done) => requestStatusChange(childId, done ? 'Done' : 'Not started')}
          onOpenSubtask={setSelectedTaskId}
        />
      )}
      <KaiNextConfirmDialog
        open={!!removeTarget}
        title="Eliminar tarea"
        message="¿Eliminar esta tarea? No se puede deshacer."
        onConfirm={confirmRemove}
        onCancel={() => setRemoveTarget(null)}
      />
    </div>
  );
}

// Mismo shape que NewSprintForm de KaiNextSprints.jsx — implementación independiente (no se
// importa/toca ese archivo), reusando las clases .knx-board-popover/-field-row/-field ya
// compartidas entre ambos tableros.
function NewProjectSprintForm({ busy, onCreate, onClose }) {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [objetivo, setObjetivo] = useState('');
  const missing = !startDate || !endDate;
  return (
    <div className="knx-board-popover">
      <div className="knx-board-field-row">
        <div className="knx-board-field">
          <label>Inicio</label>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div className="knx-board-field">
          <label>Fin</label>
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </div>
      </div>
      <div className="knx-board-field">
        <label>Objetivo</label>
        <input value={objetivo} onChange={(e) => setObjetivo(e.target.value)} placeholder="Opcional" />
      </div>
      <div className="knx-board-popover-actions">
        <button type="button" className="knx-analisis-sources-save" disabled={busy || missing} onClick={() => onCreate({ startDate, endDate, objetivo })}>
          {busy ? 'Creando…' : 'Crear sprint'}
        </button>
        <button type="button" onClick={onClose}>Cancelar</button>
      </div>
    </div>
  );
}

// Mismo concepto que BringTasksModal en KaiNextSprints.jsx, pero sin fetch propio: acá `tasks`
// ya trae TODAS las tareas del proyecto (todos los sprints a la vez, ver board.tasks en el
// componente padre), así que filtrar por sprint de origen es local, no un viaje a la red.
function BringTasksModal({ tasks, sprintOptions, busy, onConfirm, onClose }) {
  const [sourceId, setSourceId] = useState('');
  const [selected, setSelected] = useState(new Set());

  const sourceTasks = sourceId ? tasks.filter((t) => t.sprintIds?.includes(sourceId) && t.status !== 'Done') : null;

  const chooseSource = (id) => {
    setSourceId(id);
    const pending = id ? tasks.filter((t) => t.sprintIds?.includes(id) && t.status !== 'Done') : [];
    setSelected(new Set(pending.map((t) => t.id)));
  };

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const allSelected = sourceTasks?.length > 0 && sourceTasks.every((t) => selected.has(t.id));

  return (
    <div className="knx-confirm-backdrop" onClick={onClose}>
      <div className="knx-confirm-modal" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true">
        <h3>Traer tareas de otro sprint</h3>
        <div className="knx-board-field" style={{ marginBottom: 12 }}>
          <label>Desde</label>
          <select value={sourceId} onChange={(e) => chooseSource(e.target.value)} autoFocus>
            <option value="">Elegí un sprint…</option>
            {sprintOptions.map((s) => <option key={s.id} value={s.id}>{s.title} · {sprintStatusLabel(s.status)}</option>)}
          </select>
        </div>
        {sourceTasks && (
          sourceTasks.length === 0 ? (
            <p className="knx-knowledge-empty">Ese sprint no tiene tareas sin terminar.</p>
          ) : (
            <>
              <p>Tiene {sourceTasks.length} tarea{sourceTasks.length !== 1 ? 's' : ''} sin terminar. Elegí cuáles traer.</p>
              <div className="knx-board-popover-actions" style={{ marginBottom: 8 }}>
                <button type="button" onClick={() => setSelected(allSelected ? new Set() : new Set(sourceTasks.map((t) => t.id)))}>
                  {allSelected ? 'Ninguna' : 'Todas'}
                </button>
              </div>
              <div className="knx-meeting-attendee-list" style={{ maxHeight: 280, overflowY: 'auto', marginBottom: 12 }}>
                {sourceTasks.map((t) => (
                  <label key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', cursor: 'pointer' }}>
                    <input type="checkbox" checked={selected.has(t.id)} onChange={() => toggle(t.id)} />
                    <span style={{ flex: 1 }}>{t.title}</span>
                    <span style={{ fontSize: 12, color: 'var(--knx-text-muted)', flexShrink: 0 }}>{t.responsableName ?? 'Sin asignar'}</span>
                  </label>
                ))}
              </div>
            </>
          )
        )}
        <div className="knx-confirm-actions">
          <button type="button" className="knx-confirm-cancel" onClick={onClose}>Cancelar</button>
          <button
            type="button"
            className="knx-analisis-sources-save"
            disabled={busy || !sourceTasks?.length || !selected.size}
            onClick={() => onConfirm([...selected])}
          >
            {busy ? 'Trayendo…' : `Traer ${selected.size} tarea${selected.size !== 1 ? 's' : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}

// Ciclo de vida del sprint de ESTE proyecto (Planificado → En curso → Cerrado) + carriles por
// Iniciativa con las tareas de ese sprint — a diferencia del tablero universal, numeración y
// sprint activo están acotados a este proyecto (ver dev/sprints/route.js y el plan en
// /Users/itriagor/.claude/plans/serene-spinning-mochi.md). A propósito NO deja soltar una
// tarjeta en el carril de OTRA iniciativa (la Iniciativa de una tarea no cambia acá, solo su
// Status) — si se permitiera, la tarjeta "volvería" a su carril real al recargar, que confunde
// más de lo que ayuda.
function SprintsBoardTab({ canManage, canWork, canEditTask = () => canWork, canDeleteTask = () => canManage, tenant, projectId, tasks, columns, talento, equipo, iniciativas, activeSprint, sprints, onReload, onSprintReload, onOptimisticMove, onOptimisticReorder }) {
  const [dragInfo, setDragInfo] = useState(null); // { taskId, laneId }
  const [dragOverCell, setDragOverCell] = useState(null);
  const [dragOverTaskId, setDragOverTaskId] = useState(null);
  const [dragOverBefore, setDragOverBefore] = useState(true);
  const [scheduleFor, setScheduleFor] = useState(null); // { taskId, status }
  const [hoursFor, setHoursFor] = useState(null); // { taskId, status }
  const [selectedTaskId, setSelectedTaskId] = useState(null);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [creating, setCreating] = useState(false);
  const [closeTarget, setCloseTarget] = useState(null); // 'planning' | 'sprint' | null
  const [busy, setBusy] = useState(false);
  const [justMovedTaskId, setJustMovedTaskId] = useState(null);
  const [responsableFilter, setResponsableFilter] = useState('');
  const [newTareaOpen, setNewTareaOpen] = useState(false);
  const [viewedSprintId, setViewedSprintId] = useState(null); // null = sigue al sprint activo
  const [collapsedLanes, setCollapsedLanes] = useState(new Set());
  const [err, setErr] = useState(null);
  const [shakeTaskId, setShakeTaskId] = useState(null);
  const [bringTasksOpen, setBringTasksOpen] = useState(false);
  const [bringTasksBusy, setBringTasksBusy] = useState(false);

  // El selector deja ver cualquier sprint de este proyecto (incluidos los cerrados), igual que
  // el tablero real — por defecto sigue al sprint activo hasta que el usuario elige otro. Sin
  // sprint activo muestra el más reciente: `sprints` viene ordenado por número descendente.
  const viewedSprint = sprints.find((s) => s.id === viewedSprintId) ?? activeSprint ?? sprints[0] ?? null;

  // Dentro de un sprint no debería quedar nada en Backlog (ver assignSprint en Tablero/
  // EpicaTareas, que promueve a "Por hacer" apenas entra) — esa columna no tiene sentido acá.
  const sprintColumns = columns.filter((c) => c.id !== 'Backlog');
  const sprintTasksAll = viewedSprint ? tasks.filter((t) => t.sprintIds?.includes(viewedSprint.id)) : [];
  // Solo responsables con al menos una tarea en ESTE sprint — mismo criterio que el tablero real.
  const activeResponsableIds = new Set(sprintTasksAll.map((t) => t.responsableId).filter(Boolean));
  const activeResponsables = (talento ?? []).filter((t) => activeResponsableIds.has(t.id));
  const sprintTasks = sprintTasksAll.filter((t) => !responsableFilter || t.responsableId === responsableFilter);
  const lanes = buildEpicaLanes(sprintTasks, iniciativas);
  const toggleLane = (id) => setCollapsedLanes((prev) => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  // Ojo: busca en `tasks` (TODO el proyecto), no en `sprintTasks` (acotado al sprint que se está
  // viendo) — una subtarea puede no estar en el sprint activo (se crea en Backlog, ver
  // createSubtask) y aun así hay que poder abrirla/tildarla desde el panel de su padre.
  const selectedTask = selectedTaskId ? tasks.find((t) => t.id === selectedTaskId) : null;

  // Mismo patrón que ProjectBoard/KaiNextSprints.jsx — se limpia recién después de que `tasks`
  // ya trajo a la tarea en su nueva columna, así la animación de entrada juega en su posición
  // final en vez de sobre la vieja.
  useEffect(() => {
    if (!justMovedTaskId) return;
    const t = setTimeout(() => setJustMovedTaskId(null), 450);
    return () => clearTimeout(t);
  }, [tasks]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = async (payload) => {
    const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/board`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo actualizar.');
  };

  const sprintPatch = async (payload) => {
    const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/sprints`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo actualizar el sprint.');
  };

  // "Traer tareas de otro sprint" — mueve varias de un saque al sprint que se está viendo ahora
  // (viewedSprint), sin pasar por los gates de Backlog/Hecho (addExistingTask ya recompromete
  // fechas al sprint destino, ver lib/aria/board.js).
  const bringTasks = async (pageIds) => {
    setBringTasksBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/board`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'move_tasks_sprint', pageIds, sprintId: viewedSprint.id }),
      });
      const json = await res.json();
      if (!res.ok) { setErr(json.error || 'No se pudieron traer las tareas.'); return; }
      if (json.moveResult?.failed?.length) setErr(`${json.moveResult.failed.length} tarea(s) no se pudieron traer.`);
      setBringTasksOpen(false);
      onReload();
    } catch {
      setErr('Error de conexión.');
    } finally {
      setBringTasksBusy(false);
    }
  };

  // Pinta la tarjeta en su columna nueva AL INSTANTE — mismo criterio que ProjectBoard.move.
  const move = async (pageId, status, order) => {
    setErr(null);
    const prevStatus = tasks.find((t) => t.id === pageId)?.status;
    setJustMovedTaskId(pageId);
    onOptimisticMove(pageId, status, order);
    try {
      await patch({ action: 'move_task', pageId, status, order });
      onReload();
    } catch (e) {
      setErr(e.message);
      if (prevStatus) onOptimisticMove(pageId, prevStatus);
    }
  };

  // Drag vertical dentro de la misma celda (lane+status), sin cambio de status — no pasa por
  // los gates de Backlog/Hecho (no cambia nada que esos gates validen).
  const reorder = async (pageId, order) => {
    setErr(null);
    onOptimisticReorder(pageId, order);
    try {
      await patch({ action: 'reorder_task', pageId, order });
    } catch (e) {
      setErr(e.message);
      onReload();
    }
  };

  // Migra a un order real las vecinas que todavía estaban en null (ver `backfill` en
  // computeDropOrder) — mismo criterio que reorder pero sin su propio try/catch visible: si
  // falla, se pierde en silencio y queda en null hasta el próximo drag en esa celda.
  const backfillOrder = (pageId, order) => {
    onOptimisticReorder(pageId, order);
    patch({ action: 'reorder_task', pageId, order }).catch(() => null);
  };

  // Dos gates independientes (ver misma nota en ProjectBoard): salir de Backlog exige fecha
  // inicio/fin/estimación; entrar a Hecho exige horas reales — cada una con su propio modal.
  const requestStatusChange = (taskId, status, order) => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task || task.status === status) return;
    const incompleta = status !== 'Backlog' && (!task.startDate || !task.dueDate || task.estimatedHours == null);
    if (incompleta) {
      setScheduleFor({ taskId, status, order });
      return;
    }
    if (status === 'Done' && task.actualHours == null) {
      setHoursFor({ taskId, status, order });
      return;
    }
    move(taskId, status, order);
  };

  // `order` viaja en dragInfo (no en los argumentos de handleDrop) porque se calcula recién al
  // soltar, con la posición exacta dentro de la celda — ver dropOnCard/dropOnCell más abajo.
  const handleDrop = (laneId, status, order) => {
    const info = dragInfo;
    setDragOverCell(null);
    setDragInfo(null);
    setDragOverTaskId(null);
    if (!info || info.laneId !== laneId) return;
    // Bloqueo visual, no solo de servidor: si hay subtareas pendientes, la tarjeta ni siquiera
    // "pega" en Hecho — tiembla en rojo donde estaba y el mensaje aparece al lado, en vez de
    // dejar que se suelte y recién after fallar en el servidor la vuelva a su lugar.
    if (status === 'Done') {
      const task = tasks.find((t) => t.id === info.taskId);
      const pending = (task?.childIds ?? []).some((id) => tasks.find((t) => t.id === id)?.status !== 'Done');
      if (pending) {
        setErr('Esta tarea tiene subtareas sin terminar — marcalas como Hecho antes de cerrar la tarea padre.');
        setShakeTaskId(info.taskId);
        setTimeout(() => setShakeTaskId(null), 500);
        return;
      }
    }
    const task = tasks.find((t) => t.id === info.taskId);
    if (task && task.status === status) {
      if (order !== task.order) reorder(info.taskId, order);
    } else {
      requestStatusChange(info.taskId, status, order);
    }
  };

  const confirmSchedule = async ({ startDate, endDate, estimatedHours }) => {
    const { taskId, status, order } = scheduleFor;
    setScheduleFor(null);
    setErr(null);
    try {
      await patch({ action: 'update_schedule', pageId: taskId, startDate, endDate, estimatedHours });
      const task = tasks.find((t) => t.id === taskId);
      if (status === 'Done' && task?.actualHours == null) {
        setHoursFor({ taskId, status, order });
        return;
      }
      await move(taskId, status, order);
    } catch (e) {
      setErr(e.message);
    }
  };

  const confirmHours = async ({ actualHours }) => {
    const { taskId, status, order } = hoursFor;
    setHoursFor(null);
    setErr(null);
    try {
      await patch({ action: 'update_actual_hours', pageId: taskId, actualHours });
      await move(taskId, status, order);
    } catch (e) {
      setErr(e.message);
    }
  };

  const detailAction = async (action, extra) => {
    if (!selectedTask) return;
    if (action === 'move_task') {
      requestStatusChange(selectedTask.id, extra.status);
      return;
    }
    setErr(null);
    try {
      await patch({ action, pageId: selectedTask.id, ...extra });
      onReload();
      return true;
    } catch (e) {
      setErr(e.message);
      return false;
    }
  };

  const createSubtask = async (title) => {
    if (!selectedTask) return;
    setErr(null);
    try {
      await patch({
        action: 'create_subtask', pageId: selectedTask.id, title,
        proyectoId: selectedTask.proyectoId, iniciativaId: selectedTask.iniciativaId, epicaId: selectedTask.epicaId,
      });
      onReload();
    } catch (e) {
      setErr(e.message);
    }
  };

  const confirmRemove = async () => {
    const taskId = removeTarget;
    setRemoveTarget(null);
    setSelectedTaskId(null);
    setErr(null);
    try {
      await patch({ action: 'remove_task', pageId: taskId });
      onReload();
    } catch (e) {
      setErr(e.message);
    }
  };

  const createSprint = async ({ startDate, endDate, objetivo }) => {
    setBusy(true);
    setErr(null);
    try {
      await sprintPatch({ action: 'create_sprint', startDate, endDate, objetivo });
      setCreating(false);
      onSprintReload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const closePlanning = async () => {
    setBusy(true);
    setErr(null);
    try {
      await sprintPatch({ action: 'close_planning', sprintId: viewedSprint.id });
      onSprintReload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const confirmCloseSprint = async () => {
    setCloseTarget(null);
    setBusy(true);
    setErr(null);
    try {
      await sprintPatch({ action: 'close_sprint', sprintId: viewedSprint.id });
      setViewedSprintId(null); // vuelve a seguir al sprint activo (el que recién arrancó, si Kai ya lo creó)
      onSprintReload();
      onReload();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!viewedSprint) {
    return (
      <div className="knx-board">
        {err && <p className="knx-canvas-error">{err}</p>}
        <p className="knx-knowledge-empty">Este proyecto todavía no tiene sprints.</p>
        {creating ? (
          <NewProjectSprintForm busy={busy} onCreate={createSprint} onClose={() => setCreating(false)} />
        ) : (
          canManage && <button type="button" className="knx-new-chat" onClick={() => setCreating(true)}>+ Nuevo sprint</button>
        )}
      </div>
    );
  }

  return (
    <div className="knx-board">
      {err && <p className="knx-canvas-error">{err}</p>}
      {!activeSprint && <p className="knx-knowledge-empty">Este proyecto no tiene un sprint activo. Puedes revisar los sprints cerrados o crear uno nuevo.</p>}
      <div className="knx-board-sprint-head">
        <div />
        <div className="knx-board-sprint-actions">
          {sprints.length > 0 && (
            <select className="knx-analisis-period" value={viewedSprint.id} onChange={(e) => setViewedSprintId(e.target.value)}>
              {sprints.map((s) => <option key={s.id} value={s.id}>{s.title} · {sprintStatusLabel(s.status)}</option>)}
            </select>
          )}
          {canManage && sprints.length > 1 && viewedSprint.status !== 'Cerrado' && (
            <button type="button" className="knx-analisis-compare" onClick={() => setBringTasksOpen(true)}>Traer tareas de otro sprint</button>
          )}
          {canManage && viewedSprint.status === 'Planificado' && (
            <button type="button" className="knx-analisis-compare" disabled={busy} onClick={closePlanning}>Cerrar planificación</button>
          )}
          {canManage && viewedSprint.status === 'En curso' && (
            <button type="button" className="knx-analisis-compare" disabled={busy} onClick={() => setCloseTarget('sprint')}>Cerrar sprint</button>
          )}
          {creating ? (
            <NewProjectSprintForm busy={busy} onCreate={createSprint} onClose={() => setCreating(false)} />
          ) : (
            canManage && <button type="button" className="knx-new-chat" onClick={() => setCreating(true)}>+ Nuevo sprint</button>
          )}
        </div>
      </div>
      <div className="knx-board-sprint-head">
        <div>
          <strong>{viewedSprint.title}</strong>{' '}
          <span className="knx-activity-status knx-activity-status--active">{sprintStatusLabel(viewedSprint.status)}</span>
          {viewedSprint.startDate && <span className="knx-board-sprint-dates"> {formatShortDate(viewedSprint.startDate)} → {formatShortDate(viewedSprint.endDate)}</span>}
          <span className="knx-board-sprint-dates">
            {' '}· {viewedSprint.loggedHours ?? 0}h / {viewedSprint.committedHours ?? 0}h comprometidas · {sprintTasksAll.length} tarea{sprintTasksAll.length !== 1 ? 's' : ''}
          </span>
          {viewedSprint.objetivo && <span className="knx-board-sprint-objetivo"> · {viewedSprint.objetivo}</span>}
        </div>
        <div className="knx-board-sprint-actions">
          {activeResponsables.length > 0 && (
            <select className="knx-analisis-period" value={responsableFilter} onChange={(e) => setResponsableFilter(e.target.value)}>
              <option value="">Todos los responsables</option>
              {activeResponsables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          {canWork && <button type="button" className="knx-new-chat" onClick={() => setNewTareaOpen(true)}>+ Nueva tarea</button>}
        </div>
      </div>
      {!lanes.length ? (
        <p className="knx-knowledge-empty">Ninguna tarea de este proyecto está en este sprint todavía — asignalas desde el tab Tablero ("+ Sprint activo").</p>
      ) : (
        <>
          <div className="knx-sprintboard-row knx-sprintboard-header">
            {sprintColumns.map((col) => (
              <span key={col.id} className="knx-sprintboard-col-label">{col.name} <span className="knx-sprintboard-col-total">{sprintTasksAll.filter((t) => t.status === col.id).length}</span></span>
            ))}
          </div>
          {lanes.map((lane) => {
            const collapsed = collapsedLanes.has(lane.id);
            return (
              <div key={lane.id}>
                {collapsed ? (
                  // Igual criterio que Tablero: nombre+chevron ocupa la primera columna con SU
                  // propio conteo ahí (en círculo), el resto de columnas sigue al lado.
                  <div className="knx-sprintboard-row">
                    <LaneToggle name={lane.name} iniciativaName={lane.iniciativaName} count={lane.tasks.filter((t) => t.status === sprintColumns[0]?.id).length} collapsed onToggle={() => toggleLane(lane.id)} />
                    {sprintColumns.slice(1).map((col) => {
                      const cellTasks = lane.tasks.filter((t) => t.status === col.id);
                      return (
                        <div key={col.id} className="knx-sprintboard-cell knx-sprintboard-cell--collapsed">
                          {cellTasks.length > 0 ? <span className="knx-sprintboard-cell-count">{cellTasks.length}</span> : <span className="knx-sprintboard-cell-dash">—</span>}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <>
                  <div className="knx-sprintboard-row">
                    <div style={{ gridColumn: '1 / -1' }}>
                      <LaneToggle name={lane.name} iniciativaName={lane.iniciativaName} count={lane.tasks.length} doneCount={lane.doneCount} collapsed={false} onToggle={() => toggleLane(lane.id)} full />
                    </div>
                  </div>
                  <div className="knx-sprintboard-row knx-sprintboard-row--expanded">
                    {sprintColumns.map((col) => {
                      const cellKey = `${lane.id}:${col.id}`;
                      const cellTasks = sortByOrder(lane.tasks.filter((t) => t.status === col.id));
                      const clearCellDrag = () => { setDragInfo(null); setDragOverCell(null); setDragOverTaskId(null); };
                      return (
                        <div
                          key={col.id}
                          className={`knx-sprintboard-cell${dragOverCell === cellKey ? ' knx-sprintboard-cell--over' : ''}`}
                          onDragOver={(e) => { e.preventDefault(); setDragOverCell(cellKey); }}
                          onDragLeave={() => setDragOverCell((c) => (c === cellKey ? null : c))}
                          onDrop={(e) => {
                            e.preventDefault();
                            // Zona vacía de la celda (no sobre una tarjeta puntual): al final.
                            const { order, backfill } = computeDropOrder(cellTasks, dragInfo?.taskId, null, false);
                            backfill.forEach((b) => backfillOrder(b.id, b.order));
                            handleDrop(lane.id, col.id, order);
                          }}
                        >
                          {cellTasks.length === 0 && <span className="knx-sprintboard-cell-placeholder">Arrastra aquí</span>}
                          {cellTasks.map((t) => (
                            <DevTaskCard
                              key={t.id}
                              task={t}
                              columns={sprintColumns}
                              onOpen={setSelectedTaskId}
                              onStatusChange={(task, status) => requestStatusChange(task.id, status)}
                              statusDisabled={!canEditTask(t)}
                              draggable={canEditTask(t)}
                              onDragStart={() => setDragInfo({ taskId: t.id, laneId: lane.id })}
                              onDragEnd={clearCellDrag}
                              dragging={dragInfo?.taskId === t.id}
                              entering={justMovedTaskId === t.id}
                              shake={shakeTaskId === t.id}
                              allTasks={tasks}
                              dropIndicator={dragOverTaskId === t.id && dragInfo?.taskId !== t.id ? (dragOverBefore ? 'top' : 'bottom') : null}
                              onDragOverCard={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setDragOverCell(cellKey);
                                if (dragInfo?.taskId === t.id) return;
                                setDragOverTaskId(t.id);
                                setDragOverBefore(dropsBefore(e, e.currentTarget));
                              }}
                              onDropCard={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                const { order, backfill } = computeDropOrder(cellTasks, dragInfo?.taskId, t.id, dragOverBefore);
                                backfill.forEach((b) => backfillOrder(b.id, b.order));
                                handleDrop(lane.id, col.id, order);
                              }}
                            />
                          ))}
                        </div>
                      );
                    })}
                  </div>
                  </>
                )}
              </div>
            );
          })}
        </>
      )}
      {scheduleFor && <ScheduleModal onCancel={() => setScheduleFor(null)} onConfirm={confirmSchedule} />}
      {hoursFor && <HoursModal onCancel={() => setHoursFor(null)} onConfirm={confirmHours} />}
      {bringTasksOpen && (
        <BringTasksModal
          tasks={tasks}
          sprintOptions={sprints.filter((s) => s.id !== viewedSprint.id)}
          busy={bringTasksBusy}
          onConfirm={bringTasks}
          onClose={() => setBringTasksOpen(false)}
        />
      )}
      {newTareaOpen && (
        <NewTareaModal
          tenant={tenant}
          projectId={projectId}
          iniciativas={iniciativas}
          equipo={equipo}
          activeSprint={activeSprint}
          onClose={() => setNewTareaOpen(false)}
          onCreated={() => { setNewTareaOpen(false); onReload(); }}
        />
      )}
      {selectedTask && (
        <DevTaskDetailPanel
          key={selectedTask.id}
          canManage={canManage}
          canEdit={canEditTask(selectedTask)}
          canDelete={canDeleteTask(selectedTask)}
          canEditTask={canEditTask}
          tenant={tenant}
          projectId={projectId}
          task={selectedTask}
          equipo={equipo}
          columns={columns}
          onClose={() => setSelectedTaskId(null)}
          onAction={detailAction}
          onRemove={() => setRemoveTarget(selectedTask.id)}
          allTasks={tasks}
          onCreateSubtask={createSubtask}
          onToggleSubtask={(childId, done) => requestStatusChange(childId, done ? 'Done' : 'Not started')}
          onOpenSubtask={setSelectedTaskId}
        />
      )}
      <KaiNextConfirmDialog
        open={!!removeTarget}
        title="Eliminar tarea"
        message="¿Eliminar esta tarea? No se puede deshacer."
        onConfirm={confirmRemove}
        onCancel={() => setRemoveTarget(null)}
      />
      <KaiNextConfirmDialog
        open={closeTarget === 'sprint'}
        title="Cerrar sprint"
        message={`¿Cerrar ${viewedSprint.title}? No se puede deshacer — vas a poder iniciar el siguiente después.`}
        confirmLabel="Cerrar sprint"
        onConfirm={confirmCloseSprint}
        onCancel={() => setCloseTarget(null)}
      />
    </div>
  );
}

// Kai propone fechas para épicas sin agendar — a diferencia de "propuesta vs confirmada" del
// mockup original, acá se revisa/edita en este modal y al confirmar se escribe DIRECTO en Fecha
// inicio/fin (mismo PATCH que ya usa el editor ✎ de cada épica) — sin estado dual nuevo.
function SuggestFechasModal({ tenant, projectId, epicasSinFecha, epicasConFecha, onClose, onApplied }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [items, setItems] = useState(null); // [{id, name, fase, included, startDate, endDate}]
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/suggest-fechas`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ epicasSinFecha, epicasConFecha }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) { setError(d.error); return; }
        const byId = new Map((d.suggestions || []).map((s) => [s.id, s]));
        setItems(
          epicasSinFecha
            .filter((e) => byId.has(e.id))
            .map((e) => ({ id: e.id, name: e.name, fase: e.fase, included: true, ...byId.get(e.id) }))
        );
      })
      .catch(() => setError('No se pudo conectar con Kai.'))
      .finally(() => setLoading(false));
  }, [tenant, projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (id, field, value) => {
    setItems((list) => list.map((it) => (it.id === id ? { ...it, [field]: value } : it)));
  };

  const apply = async () => {
    setSaving(true);
    setError(null);
    try {
      const toApply = items.filter((it) => it.included);
      const results = await Promise.all(toApply.map((it) =>
        fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/epicas/${it.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ startDate: it.startDate, endDate: it.endDate }),
        })
      ));
      if (results.some((r) => !r.ok)) throw new Error('No se pudieron guardar algunas fechas.');
      onApplied();
    } catch (e) {
      setError(e.message || 'No se pudieron guardar algunas fechas.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="knx-ficha-share-backdrop" onClick={onClose}>
      <div className="knx-ficha-review-modal" onClick={(e) => e.stopPropagation()} style={{ width: 'min(620px, 94vw)', maxHeight: '86vh', overflowY: 'auto' }}>
        <div className="knx-ficha-review-head">
          <div><h3 className="knx-ficha-review-title">Kai sugiere fechas</h3></div>
          <button type="button" className="knx-side-panel-close" aria-label="Cerrar" onClick={onClose}>×</button>
        </div>
        {error && <p className="knx-canvas-error">{error}</p>}

        {loading ? (
          <p className="knx-knowledge-empty"><span className="knx-spinner" /> Pensando fechas razonables…</p>
        ) : !items?.length ? (
          <p className="knx-knowledge-empty">Kai no pudo proponer fechas esta vez.</p>
        ) : (
          <>
            <div className="knx-import-summary">
              <span className="knx-canvas-avatar">K</span>
              <p>Propuse fechas para <strong>{items.length} épica{items.length !== 1 ? 's' : ''}</strong> sin fecha, respetando el orden de fases. Revisalas y ajusta lo que haga falta antes de confirmar.</p>
            </div>
            {items.map((it) => (
              <div className="knx-import-epica" key={it.id}>
                <div className="knx-import-epica-head">
                  <input type="checkbox" checked={it.included} onChange={(e) => update(it.id, 'included', e.target.checked)} />
                  <div className="knx-import-epica-name-col">
                    <span className="knx-epica-name">{it.name}</span>
                    <span className="knx-canvas-ficha-progress">{it.fase || 'Sin fase'}</span>
                  </div>
                  <div className="knx-canvas-meta-form-row" style={{ flexShrink: 0, width: 'auto' }}>
                    <input type="date" className="knx-canvas-meta-select" value={it.startDate} onChange={(e) => update(it.id, 'startDate', e.target.value)} />
                    <input type="date" className="knx-canvas-meta-select" value={it.endDate} onChange={(e) => update(it.id, 'endDate', e.target.value)} />
                  </div>
                </div>
                {it.reason && <p className="knx-epica-notas" style={{ marginLeft: 26 }}>{it.reason}</p>}
              </div>
            ))}
          </>
        )}

        <div className="knx-canvas-ficha-draft-actions" style={{ marginTop: 16 }}>
          <button type="button" className="knx-canvas-mini" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="button" className="knx-analisis-sources-save" onClick={apply} disabled={saving || loading || !items?.some((it) => it.included)}>
            {saving && <span className="knx-spinner" />}
            {saving ? 'Guardando…' : 'Aplicar fechas'}
          </button>
        </div>
      </div>
    </div>
  );
}

const DEV_TABS = [
  { id: 'plan', label: 'Plan' },
  { id: 'tablero', label: 'Tablero' },
  { id: 'sprints', label: 'Sprints' },
  { id: 'commits', label: 'Pull requests' },
];

export default function KaiNextProjectDesarrollo({ tenant, projectId, iniciativas, canManage, canWork = canManage, onReload, focusTaskId = null }) {
  // Desde un aviso de una tarea: se abre el Tablero con esa tarea.
  const [tab, setTab] = useState(focusTaskId ? 'tablero' : 'plan');
  const [board, setBoard] = useState(null);
  const [activeSprint, setActiveSprint] = useState(null);
  const [projectSprints, setProjectSprints] = useState([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [newEpicaOpen, setNewEpicaOpen] = useState(false);
  const [selectedEpicaId, setSelectedEpicaId] = useState(null);

  const loadBoard = () => {
    fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/board`)
      .then((r) => r.json())
      .then((d) => setBoard(d));
  };

  // Marcar varias subtareas seguidas (ej. desde el panel de detalle) dispara un `move()` por
  // cada una, y cada `move()` exitoso pide recargar el tablero — si eso llamara a loadBoard()
  // directo, saldrían N pedidos GET en paralelo que pueden volver en cualquier orden; el que
  // responda último pisa el estado con una foto más vieja, aunque sea de un cambio más reciente.
  // Debounced a un solo loadBoard() real, recién cuando se aquieta la racha de cambios.
  const loadBoardTimeoutRef = useRef(null);
  const scheduleBoardReload = () => {
    clearTimeout(loadBoardTimeoutRef.current);
    loadBoardTimeoutRef.current = setTimeout(loadBoard, 600);
  };
  // Sprint activo de ESTE proyecto (o null si todavía no inició ninguno) — se carga una vez
  // acá y se pasa a Tablero/Sprints/Historias, así ninguno de esos tiene que elegir entre
  // sprints de otros proyectos (ver plan en /Users/itriagor/.claude/plans/serene-spinning-mochi.md).
  const loadActiveSprint = () => {
    fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/sprints`)
      .then((r) => r.json())
      .then((d) => { setActiveSprint(d.sprint ?? null); setProjectSprints(d.sprints ?? []); });
  };
  useEffect(() => { loadBoard(); loadActiveSprint(); }, [tenant, projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const reload = () => { onReload(); loadBoard(); };

  // canManage = Supervisor de ESTE proyecto. El resto del equipo solo incide en sus tareas: las que
  // tiene a cargo o en las que colabora, o las que creó y siguen sin responsable. Mismo criterio que
  // isOwnDevTask/canDeleteOwnDevTask en lib/kaiNext/devOwnership.js (el servidor vuelve a validarlo).
  const me = board?.me ?? null;
  const creatorById = new Map((board?.tasks ?? []).map((t) => [t.id, t.createdBy ?? null]));
  const createdByOf = (t) => t?.createdBy ?? creatorById.get(t?.id) ?? null;
  const canEditTask = (t) => {
    if (!t || !canWork) return false;
    if (canManage) return true;
    if (!me) return false;
    if (me.personId && (t.responsableId === me.personId || (t.colaboradorIds ?? []).includes(me.personId))) return true;
    return !t.responsableId && !!me.personId && createdByOf(t) === me.personId;
  };
  const canDeleteTask = (t) => {
    if (!t || !canWork) return false;
    if (canManage) return true;
    return !!me?.personId && createdByOf(t) === me.personId && ['Backlog', 'Not started'].includes(t.status) && !(Number(t.actualHours) > 0);
  };

  // Pinta el nuevo status AL INSTANTE (sin esperar la ida y vuelta a Notion) — mismo criterio
  // que moveTaskOptimistic en KaiNextSprints.jsx, para que el drop "pegue" al toque en vez de
  // que la tarjeta vuelva a su columna un segundo y recién salte cuando llega la respuesta.
  const setTaskStatusLocally = (taskId, status, order) => {
    setBoard((prev) => (prev ? { ...prev, tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, status, ...(order != null ? { order } : {}) } : t)) } : prev));
  };

  // Drag vertical dentro de la misma columna/celda (sin cambio de status) — mismo criterio que
  // setTaskStatusLocally, pero solo toca `order`.
  const setTaskOrderLocally = (taskId, order) => {
    setBoard((prev) => (prev ? { ...prev, tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, order } : t)) } : prev));
  };

  const createIniciativa = async ({ name, startDate, endDate }) => {
    const res = await fetch(`/api/kai-next/${tenant}/projects/${projectId}/dev/iniciativas`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, startDate, endDate }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo crear la iniciativa.');
    reload();
  };

  const totalEpicas = iniciativas.reduce((n, i) => n + i.epicas.length, 0);
  const totalHistorias = board?.tasks?.length ?? null;
  const allEpicas = iniciativas.flatMap((i) => i.epicas);
  const epicasSinFecha = allEpicas.filter((e) => !e.startDate || !e.endDate).map((e) => ({ id: e.id, name: e.name, fase: e.fase }));
  const epicasConFecha = allEpicas.filter((e) => e.startDate && e.endDate).map((e) => ({ name: e.name, fase: e.fase, startDate: e.startDate, endDate: e.endDate }));
  // Mismo orden que pinta el Roadmap (cronológico ascendente) — así "X de N" y prev/next
  // coinciden con lo que se ve ahí.
  const epicasNavegables = allEpicas.filter((e) => e.startDate && e.endDate).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const selectedIndex = selectedEpicaId ? epicasNavegables.findIndex((e) => e.id === selectedEpicaId) : -1;
  const selectedEpica = selectedIndex >= 0 ? epicasNavegables[selectedIndex] : null;

  return (
    <>
      <KaiNextProjectRepos tenant={tenant} projectId={projectId} />
      <p className="knx-canvas-ficha-progress" style={{ marginBottom: 10 }}>
        {totalEpicas} épica{totalEpicas !== 1 ? 's' : ''}{totalHistorias != null ? ` · ${totalHistorias} historia${totalHistorias !== 1 ? 's' : ''}` : ''}
      </p>
      <div className="knx-dev-tabs" style={{ justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 8 }}>
          {DEV_TABS.map((t) => (
            <button key={t.id} type="button" className={`knx-filter-pill${tab === t.id ? ' knx-filter-pill--active' : ''}`} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
        </div>
        {tab === 'plan' && (
          <div style={{ display: 'flex', gap: 8 }}>
            {canManage && <NewIniciativaForm tenant={tenant} projectId={projectId} iniciativas={iniciativas} onCreate={createIniciativa} onReload={reload} />}
            {canManage && <button type="button" className="knx-new-chat" onClick={() => setNewEpicaOpen(true)}>+ Nueva épica</button>}
            {canManage && <button type="button" className="knx-canvas-mini" onClick={() => setImportOpen(true)}>Importar con Kai</button>}
            {canManage && epicasSinFecha.length > 0 && (
              <button type="button" className="knx-canvas-mini" onClick={() => setSuggestOpen(true)}>✨ Sugerir fechas con Kai</button>
            )}
          </div>
        )}
      </div>

      {suggestOpen && (
        <SuggestFechasModal
          tenant={tenant}
          projectId={projectId}
          epicasSinFecha={epicasSinFecha}
          epicasConFecha={epicasConFecha}
          onClose={() => setSuggestOpen(false)}
          onApplied={() => { setSuggestOpen(false); reload(); }}
        />
      )}

      {importOpen && (
        <ImportDocModal
          tenant={tenant}
          projectId={projectId}
          iniciativas={iniciativas}
          onClose={() => setImportOpen(false)}
          onImported={() => { setImportOpen(false); reload(); }}
        />
      )}

      {newEpicaOpen && (
        <NewEpicaModal
          tenant={tenant}
          projectId={projectId}
          iniciativas={iniciativas}
          onClose={() => setNewEpicaOpen(false)}
          onCreated={() => { setNewEpicaOpen(false); reload(); }}
        />
      )}

      {tab === 'plan' && (
        <>
          <FaseStepper iniciativas={iniciativas} />
          <RoadmapView
            iniciativas={iniciativas}
            selectedEpicaId={selectedEpicaId}
            onSelectEpica={setSelectedEpicaId}
          />
        </>
      )}

      {tab === 'tablero' && <ProjectBoard initialTaskId={focusTaskId} canManage={canManage} canWork={canWork} canEditTask={canEditTask} canDeleteTask={canDeleteTask} tenant={tenant} projectId={projectId} board={board} onReload={scheduleBoardReload} iniciativas={iniciativas} activeSprint={activeSprint} onOptimisticMove={setTaskStatusLocally} />}

      {tab === 'sprints' && (
        board ? (
          <SprintsBoardTab
            canManage={canManage}
            canWork={canWork}
            canEditTask={canEditTask}
            canDeleteTask={canDeleteTask}
            tenant={tenant}
            projectId={projectId}
            tasks={board.tasks}
            columns={board.columns}
            talento={board.talento}
            equipo={board.equipo}
            iniciativas={iniciativas}
            activeSprint={activeSprint}
            sprints={projectSprints}
            onReload={scheduleBoardReload}
            onSprintReload={loadActiveSprint}
            onOptimisticMove={setTaskStatusLocally}
            onOptimisticReorder={setTaskOrderLocally}
          />
        ) : <p className="knx-knowledge-empty">Cargando…</p>
      )}

      {tab === 'commits' && <KaiNextProjectCommits tenant={tenant} projectId={projectId} />}

      {selectedEpica && (
        <EpicaDetailPanel
          key={selectedEpica.id}
          tenant={tenant}
          projectId={projectId}
          epica={selectedEpica}
          index={selectedIndex}
          total={epicasNavegables.length}
          activeSprint={activeSprint}
          canManage={canManage}
          canWork={canWork}
          canEditTask={canEditTask}
          onPrev={() => setSelectedEpicaId(epicasNavegables[selectedIndex - 1]?.id)}
          onNext={() => setSelectedEpicaId(epicasNavegables[selectedIndex + 1]?.id)}
          onClose={() => setSelectedEpicaId(null)}
          onReload={reload}
        />
      )}
    </>
  );
}
