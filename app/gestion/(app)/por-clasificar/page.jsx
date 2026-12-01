import { categorias, porClasificar } from '@/lib/gestion/consultas';
import Bandeja from './Bandeja';

export const metadata = { title: 'Por clasificar — Kai Gestión' };

export default async function PorClasificar() {
  const [movs, cats] = await Promise.all([porClasificar(), categorias()]);
  return (
    <>
      <header className="gx-head">
        <div>
          <div className="gx-muted">Finanzas</div>
          <h1>Por clasificar</h1>
          <p className="gx-lead">Movimientos del banco con una categoría sugerida. Hasta que los confirmes no entran en ningún indicador.</p>
        </div>
      </header>
      <Bandeja movimientos={movs} categorias={cats.map((c) => ({ id: c.id, nombre: c.nombre }))} />
    </>
  );
}
