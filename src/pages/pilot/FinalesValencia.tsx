import { useState } from 'react';
import { UserRound } from 'lucide-react';

interface Jugador { nombre: string; foto: string }
type Pareja = [Jugador, Jugador];
export interface FinalValencia {
  id: string;
  visible: boolean;
  categoria: string;
  hora: string; // Hora local de Caracas en formato HH:mm.
  local: Pareja;
  visitante: Pareja;
}

const pendiente = (): Jugador => ({ nombre: '', foto: '' });
const pareja = (): Pareja => [pendiente(), pendiente()];

// Completar aquí cada final confirmada. "foto" es el nombre del archivo
// dentro de public/finalistas/. Para retirar una tarjeta usar visible: false.
// Ejemplo de jugador: { nombre: 'Nombre Apellido', foto: 'final-1-local-1.webp' }
export const finalesValencia: FinalValencia[] = [
  { id: '1', visible: true, categoria: '', hora: '', local: pareja(), visitante: pareja() },
  { id: '2', visible: true, categoria: '', hora: '', local: pareja(), visitante: pareja() },
  { id: '3', visible: true, categoria: '', hora: '', local: pareja(), visitante: pareja() },
  { id: '4', visible: true, categoria: '', hora: '', local: pareja(), visitante: pareja() },
  { id: '5', visible: true, categoria: '', hora: '', local: pareja(), visitante: pareja() },
  { id: '6', visible: true, categoria: '', hora: '', local: pareja(), visitante: pareja() },
];

function Retrato({ jugador }: { jugador: Jugador }) {
  const [fallida, setFallida] = useState('');
  const src = jugador.foto ? import.meta.env.BASE_URL + 'finalistas/' + encodeURIComponent(jugador.foto) : '';
  return <div style={{ minWidth: 0, textAlign: 'center' }}>
    <div style={{ width: '100%', maxWidth: '20vh', aspectRatio: '1', margin: '0 auto',
      borderRadius: '50%', overflow: 'hidden', background: '#192932', border: '2px solid currentColor',
      display: 'grid', placeItems: 'center' }}>
      {src && fallida !== src
        ? <img src={src} alt={jugador.nombre} onError={() => setFallida(src)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center 30%' }} />
        : <UserRound aria-hidden="true" style={{ width: '55%', height: '55%', opacity: 0.7 }} />}
    </div>
    <strong style={{ display: 'block', marginTop: '1vh', color: '#fff', fontSize: 'clamp(14px, 2.1vw, 38px)',
      lineHeight: 1.15, overflowWrap: 'anywhere' }}>{jugador.nombre || 'Por definir'}</strong>
  </div>;
}

function Equipo({ jugadores, lado }: { jugadores: Pareja; lado: string }) {
  return <div aria-label={lado} style={{ minWidth: 0, display: 'grid', gap: '1.5vw',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', alignItems: 'start' }}>
    {jugadores.map((jugador, i) => <Retrato key={i} jugador={jugador} />)}
  </div>;
}

export function TarjetaFinal({ final }: { final: FinalValencia }) {
  return <article aria-label="Final de dobles" style={{ flex: '1 1 auto', display: 'grid', alignContent: 'center',
    padding: '3vw', borderRadius: '1.5rem', minHeight: 0, color: '#d0f442',
    background: 'linear-gradient(145deg,#162c38,#0b1923 60%,#142321)' }}>
    <p style={{ textAlign: 'center', fontWeight: 700, marginBottom: '3vh', fontSize: 'clamp(16px,2.6vw,44px)' }}>
      Cancha principal · {final.hora || 'Hora por confirmar'}
    </p>
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto minmax(0,1fr)', alignItems: 'center', gap: '1.5vw' }}>
      <Equipo jugadores={final.local} lado="Pareja local" />
      <b style={{ color: 'white', fontSize: 'clamp(18px,3vw,54px)' }}>VS</b>
      <Equipo jugadores={final.visitante} lado="Pareja visitante" />
    </div>
  </article>;
}
