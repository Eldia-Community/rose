/**
 * Qui a ouvert le tableau de bord. On n'y entre qu'avec un code à usage unique,
 * que Rose remet dans Discord à la personne qui le demande. Seules les
 * empreintes des codes sont gardées, en mémoire : un redémarrage déconnecte tout
 * le monde.
 */
import { createHash, randomBytes } from 'node:crypto';

export interface Identite {
  serveur: string;
  personne: string;
}

interface Acces extends Identite {
  fin: number;
}

const CINQ_MINUTES = 5 * 60_000;
export const UNE_SEMAINE = 7 * 24 * 3600_000;

const empreinte = (secret: string) => createHash('sha256').update(secret).digest('hex');

export class Sessions {
  readonly #codes = new Map<string, Acces>();
  readonly #ouvertes = new Map<string, Acces>();

  /** Un code pour entrer, valable cinq minutes et une seule fois. */
  inviter(qui: Identite): string {
    return this.#creer(this.#codes, qui, CINQ_MINUTES);
  }

  /** Échange un code contre une session. */
  entrer(code: string): string | null {
    const cle = empreinte(code);
    const acces = this.#codes.get(cle);
    this.#codes.delete(cle);
    return acces && acces.fin > Date.now() ? this.ouvrir(acces) : null;
  }

  ouvrir({ serveur, personne }: Identite): string {
    return this.#creer(this.#ouvertes, { serveur, personne }, UNE_SEMAINE);
  }

  lire(session: string): Identite | null {
    const acces = this.#ouvertes.get(empreinte(session));
    return acces && acces.fin > Date.now() ? acces : null;
  }

  sortir(session: string): void {
    this.#ouvertes.delete(empreinte(session));
  }

  #creer(acces: Map<string, Acces>, qui: Identite, duree: number): string {
    for (const [cle, { fin }] of acces) if (fin <= Date.now()) acces.delete(cle);
    const secret = randomBytes(32).toString('base64url');
    acces.set(empreinte(secret), { ...qui, fin: Date.now() + duree });
    return secret;
  }
}
