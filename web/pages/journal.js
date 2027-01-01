/** Le salon « journal », plus facile à relire et à fouiller. */
import { compte, demander, el, heure, jourEntier, mettreEnForme, remplir, simple } from '../outils.js';

/** @typedef {{ id: string, date: string, titre: string, texte: string, champs: { nom: string, valeur: string }[] }} Ligne */

/** @type {import('../rose.js').Page} */
export async function journal() {
  const { existe, visible, lien, lignes: toutes } = await demander('GET', '/journal');
  if (!visible) {
    const pourquoi = existe ? 'Vous ne voyez pas le salon « journal » dans Discord.' : 'Il n’y a pas de salon « journal », ou je ne peux pas y écrire. Vous pouvez le recréer depuis la page Salons.';
    return [el('h1', {}, 'Journal'), el('p', {}, pourquoi)];
  }
  const liste = el('div');
  const combien = el('p.note', { role: 'status' });
  const recherche = el('input', { type: 'search', placeholder: 'Un nom, une action…', 'aria-label': 'Chercher dans le journal' });
  const montrer = () => {
    const voulu = simple(recherche.value.trim());
    const gardees = toutes.filter((/** @type {Ligne} */ l) => simple(JSON.stringify([l.titre, l.texte, l.champs.map((c) => c.valeur)])).includes(voulu));
    remplir(combien, voulu ? compte(gardees.length, 'résultat') : '');
    remplir(liste, gardees.length ? lignes(gardees) : el('p.vide', {}, voulu ? 'Aucune ligne ne correspond.' : 'Rien pour le moment.'));
  };
  recherche.addEventListener('input', montrer);
  montrer();
  return [
    el('div.entete', {}, el('h1', {}, 'Journal'), el('a', { href: lien, target: '_blank', rel: 'noreferrer' }, 'Ouvrir dans Discord')),
    el('div.outils', {}, recherche, combien),
    liste,
    toutes.length >= 90 && el('p.note', {}, 'Les lignes plus anciennes sont dans Discord.'),
  ].filter((n) => n instanceof Node);
}

/** Les lignes, rangées par jour. @param {Ligne[]} toutes */
export function lignes(toutes) {
  const jours = Map.groupBy(toutes, (l) => jourEntier(l.date));
  return el(
    'div.journal',
    {},
    [...jours].map(([jour, du]) =>
      el(
        'section',
        {},
        el('h3', {}, jour),
        el(
          'ol',
          {},
          du.map((l) =>
            el(
              'li',
              {},
              el('time', { datetime: l.date }, heure(l.date)),
              el(
                'div',
                {},
                l.titre && el('p.titre', {}, mettreEnForme(l.titre)),
                l.texte && el('p.texte', {}, mettreEnForme(l.texte)),
                l.champs.length > 0 && el('dl', {}, l.champs.map((c) => el('div', {}, el('dt', {}, c.nom), el('dd', {}, mettreEnForme(c.valeur))))),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
