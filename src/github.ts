/** Ce que Rose lit sur GitHub : les dépôts publics d'Eldia, et le profil public d'un membre. */
import { ELDIA } from './modele.ts';

export type Demander = (chemin: string) => Promise<unknown>;

/** Sans compte, GitHub accepte 60 questions par heure. */
export const demanderAGithub: Demander = async (chemin) => {
  const reponse = await fetch(`https://api.github.com${chemin}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'rose-bot' },
    signal: AbortSignal.timeout(5000),
  });
  if (!reponse.ok) throw new Error(`GitHub a répondu ${reponse.status}`);
  return reponse.json();
};

/* ------------------------------------------------------- Les projets */

export interface Depot {
  nom: string;
  adresse: string;
  description: string | null;
  langage: string | null;
}

interface ReponseGithub {
  name: string;
  html_url: string;
  description: string | null;
  language: string | null;
  archived: boolean;
  fork: boolean;
}

const DIX_MINUTES = 10 * 60 * 1000;
let garde: { depots: Depot[]; date: number } | undefined;

/** Renvoie la dernière liste connue si GitHub ne répond pas, ou une liste vide. */
export async function depotsPublics(): Promise<Depot[]> {
  if (garde && Date.now() - garde.date < DIX_MINUTES) return garde.depots;
  try {
    const recus = await demanderAGithub(`/orgs/${ELDIA.organisation}/repos?type=public&sort=pushed&per_page=100`);
    garde = { depots: trier(recus as ReponseGithub[]), date: Date.now() };
  } catch (erreur) {
    console.error('Liste des projets :', erreur);
  }
  return garde?.depots ?? [];
}

const UNE_HEURE = 60 * 60 * 1000;
let fiches: { texte: string; date: number } | undefined;

/** Les fiches des projets, telles que la communauté les tient à jour. Vide si GitHub ne répond pas. */
export async function realisations(): Promise<string> {
  if (fiches && Date.now() - fiches.date < UNE_HEURE) return fiches.texte;
  try {
    const reponse = await fetch(
      `https://raw.githubusercontent.com/${ELDIA.organisation}/.github/main/REALISATIONS.md`,
      { signal: AbortSignal.timeout(5000) },
    );
    if (!reponse.ok) throw new Error(`GitHub a répondu ${reponse.status}`);
    fiches = { texte: (await reponse.text()).slice(0, 15_000), date: Date.now() };
  } catch (erreur) {
    console.error('Fiches des projets :', erreur);
  }
  return fiches?.texte ?? '';
}

export function trier(depots: ReponseGithub[]): Depot[] {
  return depots
    .filter((d) => !d.archived && !d.fork && !d.name.startsWith('.'))
    .map((d) => ({ nom: d.name, adresse: d.html_url, description: d.description, langage: d.language }));
}

/* ------------------------------------------------ Le profil d'un membre */

export interface Profil {
  id: number;
  login: string;
  name: string | null;
  bio: string | null;
  public_repos: number;
  followers: number;
}

const profils = new Map<number, { profil: Profil; date: number }>();

/** Garde dix minutes ce que GitHub vient de dire d'un compte, et rien d'autre que son profil public. */
export function retenirProfil({ id, login, name, bio, public_repos, followers }: Profil): Profil {
  const profil = { id, login, name, bio, public_repos, followers };
  profils.set(id, { profil, date: Date.now() });
  return profil;
}

/** Cherché par son identifiant, pour le retrouver même s'il a changé de nom. Null si GitHub ne répond pas. */
export async function lireProfil(compte: number): Promise<Profil | null> {
  const connu = profils.get(compte);
  if (connu && Date.now() - connu.date < DIX_MINUTES) return connu.profil;
  try {
    return retenirProfil((await demanderAGithub(`/user/${compte}`)) as Profil);
  } catch (erreur) {
    console.error('Profil GitHub :', erreur);
    return connu?.profil ?? null;
  }
}

export const pageDe = (login: string) => `https://github.com/${login}`;
export const avatarDe = (compte: number) => `https://avatars.githubusercontent.com/u/${compte}`;
