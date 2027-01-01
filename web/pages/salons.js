/** Fermer, rouvrir ou ralentir un salon, et recréer ce qui manque au plan. */
import { agir, compte, demander, duree, el, nombre } from '../outils.js';

/** @typedef {{ id: string, nom: string, vocal: boolean, reglable: boolean, ferme: boolean, attente: number, messages: number }} Salon */

/** @type {import('../rose.js').Page} */
export async function salons(moi, recharger) {
  /** @type {{ categories: { nom: string, salons: Salon[] }[], attentes: number[], manque: string[] }} */
  const { categories, attentes, manque } = await demander('GET', '/salons');

  const recreer = el('button', { type: 'button' }, 'Recréer ce qui manque');
  recreer.addEventListener('click', async () => {
    if (await agir(recreer, () => demander('POST', '/plan'))) await recharger();
  });

  return [
    el('h1', {}, 'Salons'),
    el('p.chapo', {}, 'Un salon fermé reste lisible, mais seule l’équipe y écrit. Quand vous le rouvrez, chacun retrouve ses droits.'),
    manque.length > 0 &&
      el(
        'div.alerte',
        {},
        el('p', {}, `Il manque ${compte(manque.length, 'élément')} du plan d’Eldia : ${manque.join(', ')}.`),
        moi.droits.regler && recreer,
      ),
    el(
      'table.salons',
      {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Salon'), el('th.chiffre', {}, 'Messages en 7 jours'), el('th', {}, 'Entre deux messages'), el('th', {}, el('span.cache', {}, 'Ouvert ou fermé')))),
      categories.map(({ nom, salons }) =>
        el('tbody', {}, el('tr', {}, el('th.categorie', { colspan: 4, scope: 'colgroup' }, nom)), salons.map((s) => ligne(s, attentes, recharger))),
      ),
    ),
  ].filter((n) => n instanceof Node);
}

/** @param {Salon} s @param {number[]} attentes @param {() => Promise<void>} recharger */
function ligne(s, attentes, recharger) {
  const bouton = el('button', { type: 'button', 'aria-label': `${s.ferme ? 'Rouvrir' : 'Fermer'} #${s.nom}` }, s.ferme ? 'Rouvrir' : 'Fermer');
  bouton.addEventListener('click', async () => {
    // Discord annonce le changement à Rose un instant après l'avoir fait.
    if (await agir(bouton, () => demander('POST', `/salons/${s.id}/${s.ferme ? 'rouvrir' : 'fermer'}`))) setTimeout(() => void recharger(), 500);
  });
  const attente = el(
    'select',
    { 'aria-label': `Attente dans #${s.nom}` },
    [...new Set([...attentes, s.attente])].sort((a, b) => a - b).map((n) => el('option', { value: n, selected: n === s.attente }, n ? `${duree(n)} d’attente` : 'Sans attente')),
  );
  attente.addEventListener('change', async () => {
    const voulue = Number(attente.value);
    attente.disabled = true;
    const fait = await agir(null, () => demander('POST', `/salons/${s.id}/ralentir`, { attente: voulue }));
    attente.disabled = false;
    if (fait) s.attente = voulue;
    else attente.value = String(s.attente);
  });
  return el(
    'tr',
    {},
    el('td.nom', {}, s.vocal ? el('span.note', {}, 'vocal ') : '#', s.nom, s.ferme && el('span.etat', {}, 'fermé')),
    el('td.chiffre', {}, s.vocal ? '' : nombre(s.messages)),
    el('td', {}, s.reglable && attente),
    el('td', {}, s.reglable && bouton),
  );
}
