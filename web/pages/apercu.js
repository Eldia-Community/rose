/** Ce qu'il faut savoir en arrivant : ce qui attend l'équipe, puis la vie du serveur. */
import { graphique } from '../graphique.js';
import { compte, demander, depuis, el, heure, jourEtHeure, nombre } from '../outils.js';
import { lignes } from './journal.js';

/** @type {import('../rose.js').Page} */
export async function apercu(moi) {
  const [vu, journal] = await Promise.all([demander('GET', '/apercu'), demander('GET', '/journal')]);
  const { jours, debut, membres, tickets, prochaine, alertes, rose } = vu;

  const aVoir = [
    ...tickets.map((/** @type {{ nom: string, lien: string, depuis: string }} */ t) =>
      el('li', {}, el('p', {}, el('strong', {}, t.nom), ` a ouvert un ticket ${depuis(t.depuis)}.`), el('a', { href: t.lien, target: '_blank', rel: 'noreferrer' }, 'Répondre')),
    ),
    ...alertes.map((/** @type {string} */ texte) => el('li', {}, el('p', {}, texte))),
  ];

  const somme = (/** @type {'messages' | 'arrivees' | 'departs'} */ quoi, /** @type {number} */ de, /** @type {number} */ a) =>
    jours.slice(de, a).reduce((/** @type {number} */ n, /** @type {any} */ j) => n + j[quoi], 0);
  const semaine = somme('messages', -7, jours.length);
  // Comparer n'a de sens que si Rose a compté les deux semaines en entier.
  const ecart = debut && debut <= jours.at(-14).jour ? semaine - somme('messages', -14, -7) : null;
  const fort = (/** @type {number} */ n, /** @type {string} */ quoi) => el('strong', {}, compte(n, quoi));

  return [
    el('h1', {}, aVoir.length ? `Bonjour ${moi.membre.nom}, ${aVoir.length > 1 ? `${nombre(aVoir.length)} choses vous attendent` : 'une chose vous attend'}.` : `Bonjour ${moi.membre.nom}, tout va bien.`),
    aVoir.length > 0 && el('ul.avoir', {}, aVoir),
    el(
      'p.recit',
      {},
      fort(membres.humains, 'personne'),
      ` et ${compte(membres.bots, 'bot')} sur le serveur. Ces 7 derniers jours : `,
      fort(semaine, 'message'),
      ecart === null ? '' : ecart === 0 ? ', autant que les 7 jours d’avant' : ` (${nombre(Math.abs(ecart))} de ${ecart > 0 ? 'plus' : 'moins'} que les 7 jours d’avant)`,
      ', ',
      fort(somme('arrivees', -7, jours.length), 'arrivée'),
      ' et ',
      fort(somme('departs', -7, jours.length), 'départ'),
      '.',
      membres.attendent > 0 && [' ', el('a', { href: '#/membres/regles' }, membres.attendent > 1 ? `${nombre(membres.attendent)} personnes n’ont pas encore accepté les règles` : 'Une personne n’a pas encore accepté les règles'), '.'],
    ),
    el('section', {}, el('h2', {}, 'Messages par jour'), graphique(jours, debut)),
    el(
      'section',
      {},
      el('div.entete', {}, el('h2', {}, 'Derniers événements'), journal.lignes.length > 0 && el('a', { href: '#/journal' }, 'Tout le journal')),
      journal.lignes.length ? lignes(journal.lignes.slice(0, 5)) : el('p.note', {}, 'Rien pour le moment.'),
    ),
    el(
      'p.note',
      {},
      `Je suis en ligne depuis ${new Date(rose.depuis).toDateString() === new Date().toDateString() ? heure(rose.depuis) : `le ${jourEtHeure(rose.depuis)}`}. `,
      rose.causer ? 'On peut causer avec moi sur le serveur.' : 'La conversation est éteinte.',
      prochaine && ` Prochaine annonce : ${jourEtHeure(prochaine)}.`,
    ),
  ].filter((n) => n instanceof Node);
}
