/**
 * Des accès remis contre un secret, et qui expirent. Seules les empreintes des
 * secrets sont gardées, en mémoire : un redémarrage les oublie tous.
 */
import { createHash, randomBytes } from 'node:crypto';

export interface Identite {
  serveur: string;
  personne: string;
}

export const CINQ_MINUTES = 5 * 60_000;
export const UNE_SEMAINE = 7 * 24 * 3600_000;

export const empreinte = (secret: string) => createHash('sha256').update(secret).digest('base64url');

export class Acces<T> {
  readonly #duree: number;
  readonly #tous = new Map<string, { valeur: T; fin: number }>();

  constructor(duree: number) {
    this.#duree = duree;
  }

  /** Le secret à remettre à la personne. */
  ouvrir(valeur: T): string {
    for (const [cle, { fin }] of this.#tous) if (fin <= Date.now()) this.#tous.delete(cle);
    const secret = randomBytes(32).toString('base64url');
    this.#tous.set(empreinte(secret), { valeur, fin: Date.now() + this.#duree });
    return secret;
  }

  lire(secret: string): T | null {
    const acces = this.#tous.get(empreinte(secret));
    return acces && acces.fin > Date.now() ? acces.valeur : null;
  }

  /** Comme `lire`, mais ce secret ne marche plus ensuite. */
  prendre(secret: string): T | null {
    const valeur = this.lire(secret);
    this.#tous.delete(empreinte(secret));
    return valeur;
  }
}
