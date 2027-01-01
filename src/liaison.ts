/**
 * Relier un membre du serveur à son compte GitHub. La preuve vient de GitHub :
 * la personne s'y connecte, et Rose y lit qui elle est. Rose rend aussitôt cet
 * accès : elle ne garde que l'identifiant et le nom du compte.
 */
import { randomBytes } from 'node:crypto';
import { Acces, empreinte, type Identite } from './acces.ts';
import { type Profil, retenirProfil } from './github.ts';
import type { CompteGithub, Memoire } from './memoire.ts';

export const DIX_MINUTES = 10 * 60_000;
const SITE = 'https://github.com/login/oauth';
const API = 'https://api.github.com';

export interface Options {
  /** Le « Client ID » et le « Client secret » de l'application GitHub. */
  identifiant: string;
  secret: string;
  /** L'adresse publique de Rose, sans barre à la fin. */
  adresse: string;
}

export interface Demande extends Identite {
  /** Met à jour, dans Discord, le message qui portait le lien. */
  prevenir: () => Promise<unknown>;
}

interface Depart {
  demande: Demande;
  /** Prouve à GitHub que le retour vient bien de Rose (PKCE). */
  preuve: string;
}

export class Liaison {
  readonly #options: Options;
  readonly #liens = new Acces<Demande>(DIX_MINUTES);
  readonly #departs = new Acces<Depart>(DIX_MINUTES);

  constructor(options: Options) {
    this.#options = options;
  }

  get #retour(): string {
    return `${this.#options.adresse}/github/retour`;
  }

  /** Le code d'un lien personnel, valable dix minutes. */
  inviter(demande: Demande): string {
    return this.#liens.ouvrir(demande);
  }

  /** À qui est ce lien ? Le lire ne l'use pas : on peut rouvrir la page dans un autre navigateur. */
  lire(code: string): Demande | null {
    return this.#liens.lire(code);
  }

  /** Use le lien, et donne l'adresse de GitHub où aller. `etat` reste dans le navigateur jusqu'au retour. */
  partir(code: string): { etat: string; adresse: string } | null {
    const demande = this.#liens.prendre(code);
    if (!demande) return null;
    const preuve = randomBytes(32).toString('base64url');
    const etat = this.#departs.ouvrir({ demande, preuve });
    const questions = new URLSearchParams({
      client_id: this.#options.identifiant,
      redirect_uri: this.#retour,
      state: etat,
      code_challenge: empreinte(preuve),
      code_challenge_method: 'S256',
    });
    return { etat, adresse: `${SITE}/authorize?${questions}` };
  }

  /** La demande qui attend ce retour. Une seule fois. */
  revenir(etat: string): Depart | null {
    return this.#departs.prendre(etat);
  }

  /** Échange le code que donne GitHub contre le compte de la personne. */
  async identifier(code: string, preuve: string): Promise<CompteGithub> {
    const { identifiant, secret } = this.#options;
    const { access_token: acces } = await this.#demander<{ access_token?: string }>(`${SITE}/access_token`, {
      method: 'POST',
      body: JSON.stringify({ client_id: identifiant, client_secret: secret, code, redirect_uri: this.#retour, code_verifier: preuve }),
    });
    // GitHub répond 200 même quand il refuse le code.
    if (!acces) throw new Error('GitHub a refusé le code');
    try {
      const profil = await this.#demander<Profil>(`${API}/user`, { headers: { authorization: `Bearer ${acces}` } });
      const { id, login } = retenirProfil(profil);
      return { id, nom: login };
    } finally {
      await this.#rendre(acces);
    }
  }

  /** Rose n'a plus rien à lire : l'application disparaît des accès de la personne sur GitHub. */
  async #rendre(acces: string): Promise<void> {
    const { identifiant, secret } = this.#options;
    await this.#demander(`${API}/applications/${identifiant}/grant`, {
      method: 'DELETE',
      headers: { authorization: `Basic ${Buffer.from(`${identifiant}:${secret}`).toString('base64')}` },
      body: JSON.stringify({ access_token: acces }),
    }).catch((erreur: unknown) => console.error('Accès GitHub non rendu :', erreur));
  }

  async #demander<T>(adresse: string, { headers, ...demande }: RequestInit): Promise<T> {
    const reponse = await fetch(adresse, {
      ...demande,
      headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'rose-bot', ...headers },
      signal: AbortSignal.timeout(10_000),
    });
    if (!reponse.ok) throw new Error(`GitHub a répondu ${reponse.status}`);
    return (reponse.status === 204 ? undefined : await reponse.json()) as T;
  }
}

/* ----------------------------------------------------------- Ce qui reste */

/** Un compte GitHub n'a qu'un membre : le dernier qui a prouvé que ce compte est le sien. */
export function relier(memoire: Memoire, { serveur, personne }: Identite, compte: CompteGithub): void {
  memoire.modifier(serveur, (d) => {
    for (const [autre, { id }] of Object.entries(d.github)) if (id === compte.id) delete d.github[autre];
    d.github[personne] = compte;
  });
}

/** Renvoie false s'il n'y avait rien à délier. */
export function delier(memoire: Memoire, { serveur, personne }: Identite): boolean {
  if (!memoire.lire(serveur).github[personne]) return false;
  memoire.modifier(serveur, (d) => void delete d.github[personne]);
  return true;
}

/** Le membre relié à ce compte GitHub, s'il y en a un. */
export function membreDe(memoire: Memoire, serveur: string, compte: number): string | undefined {
  return Object.entries(memoire.lire(serveur).github).find(([, { id }]) => id === compte)?.[0];
}
