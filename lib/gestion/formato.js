// Formato de cifras y fechas en pantalla (es, separador de miles con punto, centavos → unidades).
const nf0 = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MES3 = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export const usd = (cents, { dec = false } = {}) => `USD ${(dec ? nf2 : nf0).format(Number(cents ?? 0) / 100)}`;
export const num = (cents, { dec = false } = {}) => (dec ? nf2 : nf0).format(Number(cents ?? 0) / 100);
export const pct = (x) => (x == null ? '—' : `${nf2.format(x * 100).replace(/,00$/, '')} %`);
export const mesLargo = (ym) => { const [y, m] = String(ym).split('-'); return `${MES[Number(m) - 1]} ${y}`; };
export const fechaCorta = (iso) => { if (!iso) return '—'; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${Number(d)} ${MES3[Number(m) - 1]} ${y}`; };
export const mesActual = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date()).slice(0, 7);
