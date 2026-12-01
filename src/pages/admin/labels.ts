/** Etiquetas de presentación compartidas (estados, métodos, formatos). */
import type { Format, RegStatus, TStatus } from '../../types';
import type { Method } from '../../engine/payments';

export const TSTATUS_LABEL: Record<TStatus, string> = {
  BORRADOR: 'Borrador', INSCRIPCIONES_ABIERTAS: 'Inscripciones abiertas', INSCRIPCIONES_CERRADAS: 'Inscripciones cerradas', SORTEO: 'Sorteo realizado',
  PROGRAMADO: 'Programado', EN_CURSO: 'En curso', FINALIZADO: 'Finalizado', ARCHIVADO: 'Archivado',
};
export const REG_LABEL: Record<RegStatus, string> = {
  INICIADA: 'Iniciada', PENDIENTE_PAREJA: 'Falta pareja', PENDIENTE_CONFIRMACION: 'Pareja por confirmar', CONFIRMADA_SIN_PAGO: 'Confirmada · sin pago', PAGO_PARCIAL: 'Pago parcial',
  PAGADA: 'Pagada', LISTA_ESPERA: 'Lista de espera', CANCELADA: 'Cancelada', RETIRADA: 'Retirada',
};
export const REG_TONE: Record<RegStatus, 'lime' | 'ok' | 'warn' | 'bad' | 'mute' | 'info'> = {
  INICIADA: 'mute', PENDIENTE_PAREJA: 'warn', PENDIENTE_CONFIRMACION: 'warn', CONFIRMADA_SIN_PAGO: 'info', PAGO_PARCIAL: 'warn', PAGADA: 'ok', LISTA_ESPERA: 'mute', CANCELADA: 'bad', RETIRADA: 'bad',
};
export const METHOD_LABEL: Record<Method, string> = {
  PAGO_MOVIL: 'Pago móvil', TRANSFERENCIA: 'Transferencia', EFECTIVO_VES: 'Efectivo Bs.', EFECTIVO_USD: 'Efectivo USD', ZELLE: 'Zelle', OTRO: 'Otro',
};
export const FORMATS: Format[] = ['ELIMINACION', 'ELIMINACION_CONSOLACION', 'ROUND_ROBIN', 'GRUPOS_ELIMINATORIA'];
