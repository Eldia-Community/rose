/**
 * Ce que Rose retient d'un serveur : les rôles et les salons du plan, le message
 * des règles, les avertissements, et qui a déclaré être majeur. Un fichier JSON
 * par serveur.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Avertissement {
  raison: string;
  par: string;
  date: string;
}

export interface Donnees {
  roles: Record<string, string>;
  salons: Record<string, string>;
  messageRegles?: string;
  avertissements: Record<string, Avertissement[]>;
  /** Les personnes qui ont déclaré avoir 18 ans ou plus. Un « non » n'est jamais écrit. */
  majeurs: string[];
}

export class Memoire {
  readonly #dossier: string;
  readonly #serveurs = new Map<string, Donnees>();

  constructor(dossier: string) {
    this.#dossier = dossier;
    mkdirSync(dossier, { recursive: true });
  }

  lire(serveur: string): Donnees {
    let donnees = this.#serveurs.get(serveur);
    if (!donnees) {
      donnees = { roles: {}, salons: {}, avertissements: {}, majeurs: [], ...this.#charger(serveur) };
      this.#serveurs.set(serveur, donnees);
    }
    return donnees;
  }

  /** Applique un changement, puis l'écrit aussitôt sur le disque. */
  modifier(serveur: string, changer: (donnees: Donnees) => void): void {
    const donnees = this.lire(serveur);
    changer(donnees);
    // Écrire à côté puis renommer : une coupure ne laisse jamais un fichier à moitié écrit.
    const fichier = this.#fichier(serveur);
    writeFileSync(`${fichier}.tmp`, JSON.stringify(donnees, null, 2), { mode: 0o600 });
    renameSync(`${fichier}.tmp`, fichier);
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
