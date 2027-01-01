/** Compter les messages, les arrivées et les départs, jour par jour. Rien d'autre n'est gardé. */
import type { Jour, Memoire } from './memoire.ts';

const GARDES = 90;

/** « 2027-01-31 », à l'heure de Goma : un serveur loué est souvent réglé sur une autre heure. */
export function jourDe(date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Lubumbashi' }).format(date);
}

const vide = (): Jour => ({ messages: 0, arrivees: 0, departs: 0, salons: {} });

export function compterUn(serveur: string, memoire: Memoire, quoi: 'messages' | 'arrivees' | 'departs', salon?: string): void {
  memoire.compter(serveur, ({ jours }) => {
    const cle = jourDe();
    if (!jours[cle]) for (const ancien of Object.keys(jours).sort().slice(0, 1 - GARDES)) delete jours[ancien];
    const jour = (jours[cle] ??= vide());
    jour[quoi]++;
    if (salon) jour.salons[salon] = (jour.salons[salon] ?? 0) + 1;
  });
}

/** Les derniers jours, du plus ancien à aujourd'hui, sans trou. */
export function derniersJours(serveur: string, memoire: Memoire, nombre: number): (Jour & { jour: string })[] {
  const { jours } = memoire.lire(serveur);
  const midi = Date.parse(`${jourDe()}T12:00:00Z`);
  return Array.from({ length: nombre }, (_, i) => {
    const jour = new Date(midi - (nombre - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return { jour, ...(jours[jour] ?? vide()) };
  });
}

/** Avant ce jour-là, Rose ne comptait pas encore : zéro ne veut rien dire. */
export const premierJour = (serveur: string, memoire: Memoire): string | null => Object.keys(memoire.lire(serveur).jours).sort()[0] ?? null;
