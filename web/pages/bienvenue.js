/** Ce que Rose dit aux nouveaux, dans le salon des arrivées puis en privé. */
import { barreEnregistrer, champ, interrupteur, partie, zone } from '../formulaire.js';
import { bulle, demander, el, mettreEnForme, remplir } from '../outils.js';

const MOTS = [
  ['membre', 'la personne'],
  ['serveur', 'le serveur'],
  ['regles', 'salon des règles'],
  ['general', 'salon général'],
  ['entraide', 'salon entraide'],
  ['realisations', 'salon réalisations'],
  ['annonces', 'salon annonces'],
];

/** @type {import('../rose.js').Page} */
export async function bienvenue(moi) {
  const { reglages, lieux } = await demander('GET', '/reglages');
  let connu = reglages.accueil;
  let b = structuredClone(connu);
  const contenu = el('div');
  const valeurs = {
    serveur: moi.serveur.nom,
    regles: '#règles',
    general: '#général',
    entraide: '#entraide',
    realisations: '#réalisations',
    annonces: '#annonces',
  };

  const { barre, verifier, retenir } = barreEnregistrer({
    lire: () => b,
    annuler: () => {
      b = structuredClone(connu);
      dessiner();
    },
    enregistrer: async () => {
      const r = await demander('PUT', '/reglages', { accueil: b });
      connu = r.reglages.accueil;
      b = structuredClone(connu);
      dessiner();
      return r;
    },
  });

  /** @param {'public' | 'prive'} actif @param {'message' | 'messagePrive'} cle @param {number} max */
  const message = (actif, cle, max) => {
    const texte = zone({ rows: cle === 'message' ? 4 : 11, maxlength: max, value: b[cle] });
    const vue = el('div.vue');
    const ensemble = el('div.cote-a-cote');
    const suivre = () => {
      b[cle] = texte.value;
      // Dans le salon, Rose mentionne la personne. En privé, elle l'appelle par son nom.
      remplir(vue, bulle(mettreEnForme(texte.value, { ...valeurs, membre: `${actif === 'public' ? '@' : ''}${moi.membre.nom}` })));
      verifier();
    };
    texte.addEventListener('input', suivre);
    const glisser = (/** @type {string} */ mot) => {
      texte.setRangeText(mot, texte.selectionStart, texte.selectionEnd, 'end');
      texte.focus();
      suivre();
    };
    const montrer = () => (ensemble.hidden = !b[actif]);
    remplir(
      ensemble,
      el(
        'div',
        {},
        champ('Message', texte, 'Laissez vide pour reprendre mon texte d’origine.'),
        el('div.glisser', {}, el('span.note', {}, 'Insérer :'), MOTS.map(([mot, nom]) => el('button.discret', { type: 'button', onclick: () => glisser(`{${mot}}`) }, nom))),
      ),
      vue,
    );
    const bouton = interrupteur({ coche: b[actif], change: (oui) => ((b[actif] = oui), montrer(), verifier()) }, actif === 'public' ? 'Souhaiter la bienvenue dans #arrivées' : 'Écrire en privé à la personne');
    suivre();
    montrer();
    return [bouton, ensemble];
  };

  function dessiner() {
    remplir(
      contenu,
      partie(
        'À l’arrivée',
        'Dès que quelqu’un rejoint le serveur.',
        !lieux.arrivees && el('p.alerte', {}, 'Le salon #arrivées n’existe pas encore. Vous pouvez le recréer depuis la page Salons.'),
        ...message('public', 'message', 1000),
      ),
      partie('Après « J’accepte »', 'Une fois le code de conduite accepté. Discord interdit aux bots d’écrire en privé avant.', ...message('prive', 'messagePrive', 1500)),
    );
  }

  dessiner();
  retenir();
  return [el('h1', {}, 'Bienvenue'), el('p.chapo', {}, 'Les premiers mots que les nouveaux lisent.'), contenu, barre];
}
