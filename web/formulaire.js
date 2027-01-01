/** Les réglages : des phrases à trous, et la barre qui propose d'enregistrer. */
import { agir, duree, el, remplir } from './outils.js';

/* -------------------------------------------------- Rien ne se perd */

/** @type {{ barre: HTMLElement, compare: () => boolean } | null} */
let ouvert = null;

/** Vrai si la page a des changements que Rose ne connaît pas encore. */
export const aEnregistrer = () => !!ouvert?.barre.isConnected && ouvert.compare();

/** Quelqu'un veut quitter la page : la barre attire l'œil au lieu de tout perdre. */
export function insister() {
  const barre = ouvert?.barre;
  if (!barre) return;
  barre.classList.remove('insiste');
  void barre.offsetWidth;
  barre.classList.add('insiste');
  /** @type {HTMLButtonElement | null} */ (barre.querySelector('button:last-child'))?.focus();
}

window.addEventListener('beforeunload', (e) => {
  if (aEnregistrer()) e.preventDefault();
});

/**
 * La barre du bas. `lire` donne l'état actuel du formulaire : elle se montre
 * dès qu'il diffère de ce que Rose a enregistré.
 * @template T
 * @param {{ lire: () => T, enregistrer: () => Promise<unknown>, annuler: () => void }} options
 */
export function barreEnregistrer({ lire, enregistrer, annuler }) {
  let connu = JSON.stringify(lire());
  const compare = () => JSON.stringify(lire()) !== connu;
  const verifier = () => barre.classList.toggle('visible', compare());
  const envoyer = el('button.fort', { type: 'button' }, 'Enregistrer');
  envoyer.addEventListener('click', async () => {
    if (await agir(envoyer, enregistrer)) retenir();
  });
  const barre = el(
    'div.barre',
    { role: 'region', 'aria-label': 'Changements' },
    el('p', {}, 'Vos changements ne sont pas enregistrés.'),
    el(
      'div.boutons',
      {},
      el('button', { type: 'button', onclick: () => (annuler(), retenir()) }, 'Annuler'),
      envoyer,
    ),
  );
  const retenir = () => {
    connu = JSON.stringify(lire());
    verifier();
  };
  ouvert = { barre, compare };
  return { barre, verifier, retenir };
}

/* ---------------------------------------------------------- Les champs */

/**
 * Un réglage oui ou non.
 * @param {{ coche: boolean, change: (coche: boolean) => void }} options
 * @param {...(import('./outils.js').Enfant | import('./outils.js').Enfant[])} texte
 */
export function interrupteur({ coche, change }, ...texte) {
  const case_ = el('input', { type: 'checkbox', role: 'switch', checked: coche });
  case_.addEventListener('change', () => change(case_.checked));
  return el('label.interrupteur', {}, case_, el('span', {}, ...texte));
}

/**
 * Un nombre au milieu d'une phrase.
 * @param {{ valeur: number, min: number, max: number, nom: string, change: (n: number) => void }} options
 */
export function trou({ valeur, min, max, nom, change }) {
  const champ = el('input.trou', { type: 'number', inputmode: 'numeric', min, max, step: 1, value: valeur, 'aria-label': nom, required: true });
  const largeur = () => champ.style.setProperty('--signes', String(Math.max(2, champ.value.length)));
  largeur();
  champ.addEventListener('input', () => {
    largeur();
    if (champ.validity.valid) change(Number(champ.value));
  });
  // Un nombre impossible reprend le plus proche qui convient.
  champ.addEventListener('change', () => {
    const n = Math.round(Number(champ.value));
    champ.value = String(champ.value === '' || Number.isNaN(n) ? valeur : Math.min(max, Math.max(min, n)));
    largeur();
    change(Number(champ.value));
  });
  return champ;
}

/**
 * Une durée au milieu d'une phrase, à choisir dans une liste.
 * @param {{ valeur: number, choix: readonly number[], unite: number, nom: string, change: (n: number) => void }} options
 *   `unite` : le nombre de secondes que vaut 1 dans `valeur` et `choix`.
 */
export function trouDuree({ valeur, choix, unite, nom, change }) {
  // Une valeur choisie autrement reste proposée telle quelle.
  const tous = [...new Set([...choix, valeur])].sort((a, b) => a - b);
  const liste = el(
    'select.trou',
    { 'aria-label': nom },
    tous.map((n) => el('option', { value: n, selected: n === valeur }, duree(n * unite))),
  );
  liste.addEventListener('change', () => change(Number(liste.value)));
  return liste;
}

/**
 * Une phrase à trous, avec son interrupteur : « Si quelqu'un envoie [7] messages… ».
 * @param {{ actif: boolean, change: (actif: boolean) => void, note?: string }} options
 * @param {...(Node | string)} phrase
 */
export function regle({ actif, change, note }, ...phrase) {
  const champs = phrase.filter((p) => p instanceof HTMLElement);
  const nom = phrase.map((p) => (p instanceof HTMLSelectElement ? p.selectedOptions[0]?.text : p instanceof HTMLInputElement ? p.value : p)).join('');
  const ligne = el('div.regle');
  const appliquer = (/** @type {boolean} */ oui) => {
    ligne.classList.toggle('eteinte', !oui);
    for (const champ of champs) /** @type {HTMLInputElement} */ (champ).disabled = !oui;
  };
  const case_ = el('input', { type: 'checkbox', role: 'switch', checked: actif, 'aria-label': nom });
  case_.addEventListener('change', () => {
    appliquer(case_.checked);
    change(case_.checked);
  });
  ligne.append(case_, el('div', {}, el('p.phrase', {}, phrase), note && el('p.note', {}, note)));
  appliquer(actif);
  return ligne;
}

/** Un champ avec son étiquette. @param {string} nom @param {HTMLElement} champ @param {string} [aide] */
export function champ(nom, champ, aide) {
  champ.id ||= `champ-${++numero}`;
  const note = aide && el('p.note', { id: `${champ.id}-aide` }, aide);
  if (note) champ.setAttribute('aria-describedby', note.id);
  return el('div.champ', {}, el('label', { for: champ.id }, nom), champ, note);
}
let numero = 0;

/** Un texte long qui grandit avec ce qu'on écrit. @param {{ rows: number } & Record<string, unknown>} attributs */
export function zone(attributs) {
  const texte = el('textarea', attributs);
  texte.style.setProperty('--lignes', String(attributs.rows));
  return texte;
}

/** Une partie de page : le titre à gauche, les réglages à droite. @param {string} titre @param {string | null} texte @param {...(import('./outils.js').Enfant | import('./outils.js').Enfant[])} contenu */
export const partie = (titre, texte, ...contenu) =>
  el('section.partie', {}, el('div.intitule', {}, el('h2', {}, titre), texte && el('p.note', {}, texte)), el('div.contenu', {}, ...contenu));

/** Plusieurs boutons dont un seul est choisi. @param {{ nom: string, choix: { valeur: string, texte: string }[], valeur: string, change: (v: string) => void }} options */
export function choisir({ nom, choix, valeur, change }) {
  const groupe = `choix-${++numero}`;
  const cadre = el('div.choix', { role: 'radiogroup', 'aria-label': nom });
  remplir(
    cadre,
    choix.map((c) => {
      const radio = el('input', { type: 'radio', name: groupe, value: c.valeur, checked: c.valeur === valeur });
      radio.addEventListener('change', () => radio.checked && change(c.valeur));
      return el('label', {}, radio, el('span', {}, c.texte));
    }),
  );
  return cadre;
}
