import { DM_Sans } from 'next/font/google';
import './gestion.css';

const dmSans = DM_Sans({ subsets: ['latin'], variable: '--font-dm-sans' });

export const metadata = {
  title: 'Kai Gestión — Bonsight',
  description: 'Comercial, Operaciones y Finanzas de Bonsight.',
  robots: { index: false, follow: false },
};

export default function GestionRoot({ children }) {
  return <div className={`gx-root ${dmSans.variable}`}>{children}</div>;
}
