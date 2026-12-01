/**
 * @file types.ts
 * @brief Modelo de dominio del cliente. Espeja las tablas de `supabase/migrations`.
 */
import type { BMatch } from './engine/bracket';
import type { SetScore } from './engine/scoring';
import type { MatchStatus } from './engine/scheduler';
import type { Charge, PaymentTx } from './engine/payments';

export type Sport = 'PADEL' | 'BEACH_TENNIS';
export type Gender = 'M' | 'F' | 'MIXTO';
export type Format = 'ELIMINACION' | 'ELIMINACION_CONSOLACION' | 'ROUND_ROBIN' | 'GRUPOS_ELIMINATORIA';

export type Role =
  | 'SUPERADMIN'
  | 'DIRECTOR'
  | 'ARBITRO_PRINCIPAL'
  | 'ARBITRO_PADEL'
  | 'ARBITRO_BT'
  | 'MESA_TECNICA'
  | 'CAJERO'
  | 'KITS'
  | 'RESULTADOS'
  | 'JUGADOR'
  | 'PUBLICO';

export type TStatus = 'BORRADOR' | 'INSCRIPCIONES_ABIERTAS' | 'INSCRIPCIONES_CERRADAS' | 'SORTEO' | 'PROGRAMADO' | 'EN_CURSO' | 'FINALIZADO' | 'ARCHIVADO';

export type RegStatus =
  | 'INICIADA'
  | 'PENDIENTE_PAREJA'
  | 'PENDIENTE_CONFIRMACION'
  | 'CONFIRMADA_SIN_PAGO'
  | 'PAGO_PARCIAL'
  | 'PAGADA'
  | 'LISTA_ESPERA'
  | 'CANCELADA'
  | 'RETIRADA';

export interface Player {
  id: string;
  code: string; // QR personal
  firstName: string;
  lastName: string;
  docId: string | null;
  birthDate: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  gender: 'M' | 'F' | null;
  whatsappConsent: boolean;
  lookingForPartner: boolean;
  rating: number;
  demo?: boolean;
}

export interface DayWindow {
  date: string; // YYYY-MM-DD
  open: string; // HH:mm
  close: string; // HH:mm | 24:00
}

export interface Tournament {
  id: string;
  code: string;
  name: string;
  description: string;
  venue: string;
  address: string;
  city: string;
  tz: string;
  startDate: string;
  endDate: string;
  status: TStatus;
  days: DayWindow[];
  regOpenAt: string | null;
  regCloseAt: string | null;
  partnerChangeDeadline: string | null;
  maxTotalPairs: number | null;
  contactPhone: string;
  rules: string;
  refundPolicy: string;
  allowPayOnSite: boolean;
  sports: Sport[];
  kitRule: 'SOLO_CHECKIN' | 'CHECKIN_Y_ALGUN_PAGO' | 'CHECKIN_Y_PAGO_TOTAL';
  schedulePublished: boolean;
  scheduleVersion: number;
  demo?: boolean;
}

export interface Category {
  id: string;
  tournamentId: string;
  name: string;
  sport: Sport;
  gender: Gender;
  level: string;
  minAge: number | null;
  maxAge: number | null;
  format: Format;
  minPairs: number;
  maxPairs: number;
  priceUsdCents: number;
  consolation: boolean;
  matchMinutes: number;
  restMin: number;
  rulesetId: string;
  color: string;
  seedsCount: number;
  rankingPoints: boolean;
  priority: number;
  groups?: number;
}

export interface Court {
  id: string;
  tournamentId: string;
  code: string;
  name: string;
  sport: Sport;
  lights: boolean;
  changeoverMin: number;
  closedDates: string[];
  blocks: { start: number; end: number; reason: string }[];
}

export interface Registration {
  id: string;
  code: string;
  tournamentId: string;
  categoryId: string;
  playerIds: string[];
  confirmedBy: string[]; // jugadores que ya confirmaron
  status: RegStatus;
  seed: number | null;
  createdAt: number;
  waitlistedAt?: number;
}

export interface MatchRecord extends BMatch {
  tournamentId: string;
  categoryId: string;
  sport: Sport;
  number: number;
  drawId: string;
  groupId?: string | null;
  courtId: string | null;
  start: number | null;
  durationMin: number;
  restMin: number;
  locked: boolean;
  mstatus: MatchStatus;
  sets: SetScore[];
  actualStart: number | null;
  actualEnd: number | null;
  refereeId: string | null;
  version: number;
  walkover?: { winner: 'A' | 'B'; reason: string } | null;
  incidents: string[];
}

export interface DrawRecord {
  id: string;
  categoryId: string;
  version: number;
  randomSeed: number;
  mode: string;
  createdAt: number;
  createdBy: string;
  entrants: { id: string; seed: number | null }[];
  results: Record<string, string>; // matchId -> regId ganador
  size: number;
  byes: number;
  active: boolean;
  phase: 'MAIN' | 'GROUPS' | 'KNOCKOUT';
}

export interface ExceptionRecord {
  key: string;
  matchIds: string[];
  reason: string;
  by: string;
  at: number;
}

export interface OutboxItem {
  id: string;
  key: string;
  tournamentId: string;
  playerId: string;
  matchId: string | null;
  kind: 'REG_RECEIVED' | 'PAYMENT_CONFIRMED' | 'SCHEDULE_PUBLISHED' | 'MATCH_RESCHEDULED' | 'MATCH_CALLED' | 'RESULT' | 'ANNOUNCEMENT';
  body: string;
  createdAt: number;
  status: 'QUEUED' | 'SENT_TEST' | 'SKIPPED_NO_CONSENT' | 'FAILED';
  attempts: number;
}

export interface AuditEntry {
  id: string;
  at: number;
  role: Role;
  actor: string;
  action: string;
  entity: string;
  entityId: string;
  detail: string;
}

export interface CheckIn {
  id: string;
  tournamentId: string;
  playerId: string;
  at: number;
  by: string;
}

export interface KitDelivery {
  id: string;
  tournamentId: string;
  playerId: string;
  at: number;
  by: string;
  note: string;
  reversedAt?: number;
  reversedBy?: string;
}

export interface KitStock {
  tournamentId: string;
  name: string;
  items: string[];
  initial: number;
  adjustments: { at: number; by: string; delta: number; reason: string }[];
}

export interface ExchangeRate {
  id: string;
  at: number;
  rateMicro: number;
  source: string;
  by: string;
}

export interface PayoutSettings {
  bank: string;
  phone: string;
  docId: string;
  holder: string;
  note: string;
}

export interface Incident {
  id: string;
  tournamentId: string;
  matchId: string | null;
  playerId: string | null;
  kind: string;
  detail: string;
  at: number;
  by: string;
}

export interface CashClosure {
  id: string;
  tournamentId: string;
  operator: string;
  from: number;
  to: number;
  expectedUsdCents: number;
  countedUsdCents: number;
  diffUsdCents: number;
  byMethod: Record<string, { count: number; amountMinor: number; usdEquivCents: number }>;
  closedAt: number;
  note: string;
}

export interface Dataset {
  tournaments: Tournament[];
  categories: Category[];
  courts: Court[];
  players: Player[];
  registrations: Registration[];
  matches: MatchRecord[];
  draws: DrawRecord[];
  exceptions: ExceptionRecord[];
  charges: Charge[];
  payments: PaymentTx[];
  rates: ExchangeRate[];
  checkins: CheckIn[];
  kitStock: KitStock[];
  kitDeliveries: KitDelivery[];
  outbox: OutboxItem[];
  audit: AuditEntry[];
  incidents: Incident[];
  cashClosures: CashClosure[];
  payout: PayoutSettings;
  simNow: number | null;
  matchCounter: number;
}

export const SPORT_LABEL: Record<Sport, string> = { PADEL: 'Pádel', BEACH_TENNIS: 'Beach tennis' };
export const GENDER_LABEL: Record<Gender, string> = { M: 'Masculino', F: 'Femenino', MIXTO: 'Mixto' };
export const FORMAT_LABEL: Record<Format, string> = {
  ELIMINACION: 'Eliminación directa',
  ELIMINACION_CONSOLACION: 'Eliminación + consolación',
  ROUND_ROBIN: 'Liga / todos contra todos',
  GRUPOS_ELIMINATORIA: 'Grupos + eliminatoria',
};
