/**
 * Les nouvelles du code ouvert d'Eldia : pull requests, issues, versions et
 * nouveaux projets, publiés dans le salon « contributions » si l'équipe l'active.
 */
import { type APIEmbed, escapeMarkdown, type Guild } from 'discord.js';
import type { Memoire } from './memoire.ts';
import { ELDIA } from './modele.ts';
import { couper, salon } from './serveur.ts';

/** Ce que GitHub raconte. Depuis fin 2025, il n'y met plus le titre des pull requests. */
export interface Evenement {
  id: string;
  type: string;
  actor: { login: string };
  repo: { name: string };
  created_at: string;
  payload: {
    action?: string;
    ref_type?: string;
    pull_request?: { number: number };
    issue?: { number: number; title: string; html_url: string };
    release?: { name: string | null; tag_name: string; html_url: string };
  };
}

export type Demander = (chemin: string) => Promise<unknown>;

/** Sans compte, GitHub accepte 60 questions par heure. */
export const demanderAGithub: Demander = async (chemin) => {
  const reponse = await fetch(`https://api.github.com${chemin}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'rose-bot' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!reponse.ok) throw new Error(`GitHub a répondu ${reponse.status}`);
  return reponse.json();
};

/** Au-delà, une nouvelle n'en est plus une : Rose était éteinte, ou GitHub en retard. */
const PERIME = 24 * 3600_000;

export async function publierNouvelles(serveur: Guild, memoire: Memoire, demander: Demander = demanderAGithub): Promise<void> {
  if (!memoire.lire(serveur.id).reglages.github.actif) return;
  const lieu = salon(serveur, memoire, 'contributions');
  if (!lieu) return;
  const evenements = (await demander(`/orgs/${ELDIA.organisation}/events?per_page=50`)) as Evenement[];
  const connues = memoire.lire(serveur.id).nouvelles;
  // Noté avant de publier : une nouvelle manquée vaut mieux qu'une nouvelle répétée.
  memoire.modifier(serveur.id, (d) => (d.nouvelles = evenements.map((e) => e.id)));
  // La première fois, Rose prend note sans tout raconter.
  if (!connues) return;

  const neuves = evenements
    .filter((e) => !connues.includes(e.id) && Date.now() - Date.parse(e.created_at) < PERIME)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const evenement of neuves.slice(-5)) {
    const recit = await raconter(evenement, demander);
    if (recit) await lieu.send({ embeds: [recit] });
  }
}

async function raconter({ type, actor, repo, payload }: Evenement, demander: Demander): Promise<APIEmbed | null> {
  // Les robots des dépôts parlent beaucoup.
  if (actor.login.endsWith('[bot]')) return null;
  const projet = repo.name.split('/').at(-1)!;
  const recit = (quoi: string, titre: string, url: string): APIEmbed => ({
    color: ELDIA.couleur,
    author: { name: couper(`${projet} · ${quoi}`, 256) },
    title: couper(escapeMarkdown(titre), 256),
    url,
    footer: { text: `Par ${actor.login}` },
  });

  const { action, pull_request, issue, release } = payload;
  if (type === 'PullRequestEvent' && pull_request && ['opened', 'closed', 'merged'].includes(action ?? '')) {
    const { title, html_url, merged } = (await demander(`/repos/${repo.name}/pulls/${pull_request.number}`)) as {
      title: string;
      html_url: string;
      merged: boolean;
    };
    if (action === 'opened') return recit('pull request à relire', title, html_url);
    return merged ? recit('pull request acceptée', title, html_url) : null;
  }
  if (type === 'IssuesEvent' && issue && action === 'opened') return recit('nouvelle issue', issue.title, issue.html_url);
  if (type === 'ReleaseEvent' && release && action === 'published') {
    return recit('nouvelle version', release.name || release.tag_name, release.html_url);
  }
  if (type === 'PublicEvent' || (type === 'CreateEvent' && payload.ref_type === 'repository')) {
    return recit('nouveau projet', projet, `https://github.com/${repo.name}`);
  }
  return null;
}
