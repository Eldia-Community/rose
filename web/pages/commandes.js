/** Les commandes que l'équipe écrit elle-même : /site, /horaires… */
import { barreEnregistrer, champ, zone } from '../formulaire.js';
import { compte, demander, el, remplir } from '../outils.js';

/** @typedef {{ nom: string, description: string, texte: string }} Commande */

/** @type {import('../rose.js').Page} */
export async function commandes() {
  const recu = await demander('GET', '/commandes');
  /** @type {Commande[]} */
  let connues = recu.commandes;
  let b = structuredClone(connues);
  const liste = el('div.commandes');
  const ajouter = el('button', { type: 'button' }, 'Ajouter une commande');

  const { barre, verifier, retenir } = barreEnregistrer({
    lire: () => b,
    annuler: () => {
      b = structuredClone(connues);
      dessiner();
    },
    enregistrer: async () => {
      const r = await demander('PUT', '/commandes', { commandes: b });
      connues = r.commandes;
      b = structuredClone(connues);
      dessiner();
      return r;
    },
  });

  /** @param {Commande} c */
  const fiche = (c) => {
    const nom = el('input', { type: 'text', maxlength: 32, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', value: c.nom, placeholder: 'site' });
    nom.addEventListener('input', () => {
      // Discord n'accepte ni espace ni majuscule dans le nom d'une commande.
      const propre = nom.value.toLowerCase().replace(/\s/g, '-').replace(/[^-_\p{L}\p{N}]/gu, '');
      if (propre !== nom.value) nom.value = propre;
      c.nom = propre;
      verifier();
    });
    const suivre = (/** @type {'description' | 'texte'} */ cle) => (/** @type {Event} */ e) => {
      c[cle] = /** @type {HTMLInputElement} */ (e.target).value;
      verifier();
    };
    const retirer = el('button.discret', { type: 'button' }, 'Retirer');
    const cadre = el(
      'fieldset',
      {},
      el('legend', {}, el('span', { 'aria-hidden': 'true' }, '/'), nom, retirer),
      champ('Description', el('input', { type: 'text', maxlength: 100, value: c.description, placeholder: 'Le site d’Eldia', oninput: suivre('description') })),
      champ('Réponse', zone({ rows: 3, maxlength: 2000, value: c.texte, oninput: suivre('texte') })),
    );
    nom.setAttribute('aria-label', 'Nom de la commande');
    retirer.addEventListener('click', () => {
      b = b.filter((autre) => autre !== c);
      dessiner();
      verifier();
      ajouter.focus();
    });
    return cadre;
  };

  const dessiner = () => {
    remplir(liste, b.length ? b.map(fiche) : el('p.vide', {}, 'Aucune commande pour le moment.'));
    ajouter.hidden = b.length >= recu.maximum;
  };
  ajouter.addEventListener('click', () => {
    b.push({ nom: '', description: '', texte: '' });
    dessiner();
    verifier();
    /** @type {HTMLElement | null} */ (liste.querySelector('fieldset:last-of-type input'))?.focus();
  });

  dessiner();
  retenir();
  return [
    el('h1', {}, 'Commandes'),
    el('p.chapo', {}, 'Une question revient souvent ? Écrivez la réponse une fois, et chacun l’obtient en tapant la commande dans Discord.'),
    liste,
    ajouter,
    el('p.note', {}, `${compte(recu.maximum, 'commande')} au plus. Ces noms sont déjà pris : ${recu.reservees.map((/** @type {string} */ n) => `/${n}`).join(', ')}.`),
    barre,
  ];
}
