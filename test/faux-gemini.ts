/** Un faux Gemini et un faux GitHub, pour faire causer Rose sans sortir de l'ordinateur. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, type TestContext } from 'node:test';
import { Cerveau } from '../src/cerveau.ts';
import { type Essai, FauxDiscord, installerPlan, type Json, jusqua, lancer } from './faux-discord.ts';

/** Une réponse de Gemini, précédée de sa réflexion. */
export const dit = (texte: string): [number, Json] => [200, { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'je réfléchis', thought: true }, { text: texte }] } }] }];

/** Les deux refus de Google : la limite de la minute, et celle du jour. */
const quota = (limite: string): [number, Json] => [
  429,
  { error: { code: 429, details: [{ violations: [{ quotaId: `GenerateRequests${limite}PerProjectPerModel-FreeTier` }] }] } },
];
export const TROP_VITE = quota('PerMinute');
export const QUOTA_DU_JOUR = quota('PerDay');

/** Remis à neuf avant chaque essai. */
const auDepart = () => ({
  /** Ce que Rose a envoyé à Gemini. */
  recus: [] as { modele: string; corps: Json; cle: string }[],
  /** Ce que Gemini répond. */
  repondre: (_modele: string): [number, Json] => dit('Voici.'),
  /** GitHub est joignable. */
  github: true,
});
export const google = auDepart();

const gemini = createServer(async (requete, reponse) => {
  let brut = '';
  for await (const morceau of requete) brut += morceau;
  const modele = /models\/(.+):generateContent/.exec(requete.url!)![1]!;
  google.recus.push({ modele, corps: JSON.parse(brut), cle: String(requete.headers['x-goog-api-key']) });
  const [statut, corps] = google.repondre(modele);
  reponse.writeHead(statut, { 'content-type': 'application/json' }).end(JSON.stringify(corps));
});

const vraiFetch = globalThis.fetch;
before(async () => {
  // Aucun test ne sort de l'ordinateur : GitHub est simulé, le reste est refusé.
  globalThis.fetch = (async (adresse: string | URL | Request, options?: RequestInit) => {
    const url = String(adresse instanceof Request ? adresse.url : adresse);
    if (url.startsWith('http://127.0.0.1')) return vraiFetch(adresse, options);
    if (!google.github) throw new Error('GitHub est injoignable');
    if (url.startsWith('https://api.github.com/')) {
      const depot = { html_url: 'https://github.com/Eldia-Community/roque', description: 'Chess.com sous Linux', language: 'Rust', archived: false, fork: false };
      return Response.json([{ ...depot, name: 'roque' }, { ...depot, name: '.github' }, { ...depot, name: 'vieux', archived: true }, { ...depot, name: 'XERA1', description: null, language: null }]);
    }
    if (url.startsWith('https://raw.githubusercontent.com/')) return new Response('### ParentEcole\nRelie l’école et les parents.');
    throw new Error(`sortie interdite : ${url}`);
  }) as typeof fetch;
  await new Promise<void>((pret) => gemini.listen(0, '127.0.0.1', pret));
});
after(() => {
  globalThis.fetch = vraiFetch;
  gemini.closeAllConnections();
  gemini.close();
});
beforeEach(() => void Object.assign(google, auDepart()));

/** Laisse à Rose le temps de réagir, ou de ne rien faire. */
export const attendre = (duree = 120) => new Promise((suite) => setTimeout(suite, duree));

export const cerveau = () => new Cerveau('cle-de-test', `http://127.0.0.1:${(gemini.address() as AddressInfo).port}`);

/** Ce que Rose a répondu à ce message. */
export const reponseA = (faux: FauxDiscord, question: Json) =>
  jusqua(() => faux.dans('général').find((m) => m.author.bot && m.message_reference?.message_id === question.id), `la réponse à « ${question.content} »`);

/** Avance l'heure, pour ne pas attendre vraiment les pauses de Rose. */
export function horloge(t: TestContext): (duree: number) => void {
  const vraie = Date.now;
  let avance = 0;
  t.mock.method(Date, 'now', () => vraie() + avance);
  return (duree) => void (avance += duree);
}

/** Une discussion avec Rose sur un serveur où le plan est installé. */
export async function discuter(avecIa: boolean, suite: (faux: FauxDiscord, parler: (texte: string, plus?: Json) => Promise<Json>, essai: Essai) => Promise<void>) {
  const faux = new FauxDiscord();
  const essai = await lancer(faux, avecIa ? cerveau() : undefined);
  try {
    await installerPlan(faux);
    let n = 0;
    // Une nouvelle personne à chaque message : Rose laisse 3 secondes entre deux questions de la même.
    const parler = async (texte: string, plus: Json = {}) => {
      const personne = faux.ajouterMembre(`personne${n++}`, [faux.role('Membre').id]).user.id;
      if (avecIa) essai.memoire.modifier(faux.guilde, (d) => void d.majeurs.push(personne));
      return reponseA(faux, faux.ecrire(personne, 'général', texte, plus));
    };
    await suite(faux, parler, essai);
  } finally {
    await essai.fermer();
  }
}
