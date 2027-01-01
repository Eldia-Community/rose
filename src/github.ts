/** Les dépôts publics d'Eldia, lus sur GitHub pour que la liste soit toujours à jour. */
import { ELDIA } from './modele.ts';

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
    const reponse = await fetch(
      `https://api.github.com/orgs/${ELDIA.organisation}/repos?type=public&sort=pushed&per_page=100`,
      {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'rose-bot' },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!reponse.ok) throw new Error(`GitHub a répondu ${reponse.status}`);
    garde = { depots: trier((await reponse.json()) as ReponseGithub[]), date: Date.now() };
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
