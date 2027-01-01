/** Ce que Rose retient d'un serveur. Un fichier JSON par serveur. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lireReglages, type Reglages } from './reglages.ts';

export interface Avertissement {
  raison: string;
  par: string;
  date: string;
}

/** L'identifiant d'un compte GitHub ne change jamais. Son nom, si. */
export interface CompteGithub {
  id: number;
  nom: string;
}

/** Une commande écrite par l'équipe : /site, /horaires… */
export interface CommandePerso {
  nom: string;
  description: string;
  texte: string;
}

export interface AnnonceProgrammee {
  id: string;
  salon: string;
  titre: string;
  texte: string;
  notifier: boolean;
  quand: string;
  chaqueSemaine: boolean;
  /** L'identifiant de la personne qui l'a écrite. */
  par: string;
}

/** Des nombres, jamais le contenu des messages. */
export interface Jour {
  messages: number;
  arrivees: number;
  departs: number;
  salons: Record<string, number>;
}

/** Le droit d'écrire qu'avait un rôle avant la fermeture d'un salon. */
export interface Verrou {
  id: string;
  type: 0 | 1;
  ecrire: boolean | null;
  fils: boolean | null;
  /** Ce rôle n'avait aucun droit à part dans ce salon. */
  absent: boolean;
}

export interface Donnees {
  roles: Record<string, string>;
  salons: Record<string, string>;
  messageRegles?: string;
  avertissements: Record<string, Avertissement[]>;
  /** Les personnes qui ont déclaré avoir 18 ans ou plus. Un « non » n'est jamais écrit. */
  majeurs: string[];
  /** Par personne, le compte GitHub qu'elle a relié elle-même. */
  github: Record<string, CompteGithub>;
  reglages: Reglages;
  commandes: CommandePerso[];
  annonces: AnnonceProgrammee[];
  jours: Record<string, Jour>;
  /** Par salon fermé, de quoi le rouvrir comme il était. */
  verrous: Record<string, Verrou[]>;
  /** Par personne, son échange ouvert avec l'équipe. */
  tickets: Record<string, string>;
  /** Les nouvelles de GitHub déjà connues. Absent tant que Rose n'a pas regardé. */
  nouvelles?: string[];
}

const MINUTE = 60_000;

export class Memoire {
  readonly #dossier: string;
  readonly #serveurs = new Map<string, Donnees>();
  readonly #aEcrire = new Set<string>();
  #minuteur?: NodeJS.Timeout;

  constructor(dossier: string) {
    this.#dossier = dossier;
    mkdirSync(dossier, { recursive: true });
  }

  lire(serveur: string): Donnees {
    let donnees = this.#serveurs.get(serveur);
    if (!donnees) {
      const lues = this.#charger(serveur);
      donnees = {
        roles: {},
        salons: {},
        avertissements: {},
        majeurs: [],
        github: {},
        commandes: [],
        annonces: [],
        jours: {},
        verrous: {},
        tickets: {},
        ...lues,
        reglages: lireReglages(lues.reglages),
      };
      this.#serveurs.set(serveur, donnees);
    }
    return donnees;
  }

  /** Applique un changement, puis l'écrit aussitôt sur le disque. */
  modifier(serveur: string, changer: (donnees: Donnees) => void): void {
    changer(this.lire(serveur));
    this.#ecrire(serveur);
  }

  /** Comme `modifier`, mais écrit au plus une fois par minute : pour ce qui change à chaque message. */
  compter(serveur: string, changer: (donnees: Donnees) => void): void {
    changer(this.lire(serveur));
    this.#aEcrire.add(serveur);
    this.#minuteur ??= setTimeout(() => this.vider(), MINUTE).unref();
  }

  /** Écrit ce qui attendait encore. À appeler avant de s'arrêter. */
  vider(): void {
    clearTimeout(this.#minuteur);
    this.#minuteur = undefined;
    for (const serveur of this.#aEcrire) this.#ecrire(serveur);
  }

  #ecrire(serveur: string): void {
    // Écrire à côté puis renommer : une coupure ne laisse jamais un fichier à moitié écrit.
    const fichier = this.#fichier(serveur);
    writeFileSync(`${fichier}.tmp`, JSON.stringify(this.lire(serveur), null, 2), { mode: 0o600 });
    renameSync(`${fichier}.tmp`, fichier);
    this.#aEcrire.delete(serveur);
  }

  #fichier(serveur: string): string {
    return join(this.#dossier, `${serveur}.json`);
  }

  #charger(serveur: string): Partial<Donnees> {
    let texte: string;
    try {
      texte = readFileSync(this.#fichier(serveur), 'utf8');
    } catch (erreur) {
      if ((erreur as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw erreur;
    }
    try {
      return JSON.parse(texte) as Partial<Donnees>;
    } catch {
      // Repartir de zéro effacerait les avertissements : mieux vaut s'arrêter et le dire.
      throw new Error(`Le fichier ${this.#fichier(serveur)} est illisible. Réparez-le ou déplacez-le.`);
    }
  }
}
