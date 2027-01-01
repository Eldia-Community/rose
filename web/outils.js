/** Ce que toutes les pages utilisent : créer des éléments, parler à Rose, écrire les dates. */

/** @typedef {Node | string | number | false | null | undefined} Enfant */

/**
 * Crée un élément : el('p.doux', { id: 'x' }, 'Bonjour'). Un texte est toujours
 * posé tel quel : ce que quelqu'un a écrit sur Discord n'est jamais lu comme du HTML.
 * @param {string} nom
 * @param {Record<string, unknown>} [attributs]
 * @param {...(Enfant | Enfant[])} enfants
 * @returns {any}
 */
export function el(nom, attributs = {}, ...enfants) {
  const [balise, ...classes] = nom.split('.');
  const noeud = document.createElement(balise || 'div');
  if (classes.length) noeud.className = classes.join(' ');
  for (const [cle, valeur] of Object.entries(attributs)) {
    if (valeur === undefined || valeur === null || valeur === false) continue;
    if (typeof valeur === 'function') noeud.addEventListener(cle.slice(2), /** @type {EventListener} */ (valeur));
    else if (cle === 'value') /** @type {HTMLInputElement} */ (noeud).value = String(valeur);
    else noeud.setAttribute(cle, valeur === true ? '' : String(valeur));
  }
  noeud.append(...garder(enfants.flat()));
  return noeud;
}

/** @param {Enfant[]} enfants @returns {(Node | string)[]} */
const garder = (enfants) =>
  enfants.flatMap((e) => (e === undefined || e === null || e === false ? [] : typeof e === 'number' ? String(e) : e));

/** Remplace le contenu d'un élément. @param {Element} noeud @param {...(Enfant | Enfant[])} enfants */
export function remplir(noeud, ...enfants) {
  noeud.replaceChildren(...garder(enfants.flat()));
}

/** Une page sans menu : le portrait de Rose, et ce qu'elle dit. @param {...(Enfant | Enfant[])} contenu */
export function pageSeule(...contenu) {
  remplir(
    document.body,
    el('main.porte', {}, el('div.affiche', {}, el('img', { src: '/rose.svg', alt: '', width: 320, height: 320 })), el('div.entree', {}, ...contenu)),
  );
}

/* -------------------------------------------------------------- Parler à Rose */

/** Ce que Rose a refusé, avec sa phrase. */
export class Erreur extends Error {
  /** @param {string} message @param {number} statut @param {boolean} equipe */
  constructor(message, statut, equipe) {
    super(message);
    this.statut = statut;
    this.equipe = equipe;
  }
}

/** @type {(erreur: Erreur) => void} */
let quandFermee = () => {};
/** Que faire si la session est finie, ou si la personne a quitté l'équipe. @param {(erreur: Erreur) => void} faire */
export const surFermeture = (faire) => (quandFermee = faire);

let enCours = 0;

/**
 * @param {'GET' | 'POST' | 'PUT' | 'DELETE'} methode
 * @param {string} chemin
 * @param {unknown} [corps]
 * @returns {Promise<any>}
 */
export async function demander(methode, chemin, corps) {
  document.body.classList.toggle('attend', ++enCours > 0);
  try {
    const reponse = await fetch(`/api${chemin}`, {
      method: methode,
      ...(methode === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps ?? {}) }),
    }).catch(() => {
      throw new Erreur('Je ne réponds pas. Vérifiez votre connexion, puis réessayez.', 0, true);
    });
    const recu = await reponse.json().catch(() => ({}));
    if (reponse.ok) return recu;
    const erreur = new Erreur(recu.erreur ?? 'Une erreur est survenue. Réessayez.', reponse.status, recu.equipe !== false);
    if (erreur.statut === 401 || !erreur.equipe) quandFermee(erreur);
    throw erreur;
  } finally {
    document.body.classList.toggle('attend', --enCours > 0);
  }
}

/* ---------------------------------------------------------------- Dire */

const voix = el('div.voix', { role: 'status', 'aria-live': 'polite' });
/** @type {number | undefined} */
let silence;

export function taire() {
  remplir(voix);
}

/** Une phrase en bas de l'écran. @param {string} texte @param {{ erreur?: boolean, lien?: { texte: string, vers: string } }} [plus] */
export function dire(texte, { erreur = false, lien } = {}) {
  if (!voix.isConnected) document.body.append(voix);
  // Une fenêtre ouverte passe au-dessus de tout le reste : la phrase doit s'y trouver pour être vue.
  const fenetre = [...document.querySelectorAll('dialog[open]')].at(-1);
  (fenetre ?? document.body).append(voix);
  const phrase = el(
    erreur ? 'p.rate' : 'p',
    {},
    texte,
    lien && el('a', { href: lien.vers, target: '_blank', rel: 'noreferrer' }, lien.texte),
    el('button.croix', { type: 'button', 'aria-label': 'Fermer ce message', onclick: taire }, '×'),
  );
  // Un lecteur d'écran ne lit que ce qui change dans une zone déjà en place.
  setTimeout(() => remplir(voix, phrase), 50);
  clearTimeout(silence);
  silence = window.setTimeout(taire, erreur ? 12_000 : 6000);
}

/**
 * Lance une action depuis un bouton : il attend, puis Rose dit ce qui s'est passé.
 * @template T
 * @param {HTMLButtonElement | null} bouton
 * @param {() => Promise<T>} faire
 * @returns {Promise<T | undefined>} rien si l'action a échoué
 */
export async function agir(bouton, faire) {
  if (bouton?.disabled) return undefined;
  if (bouton) bouton.disabled = true;
  try {
    const recu = /** @type {any} */ (await faire());
    if (recu?.message) dire(recu.message, recu.lien ? { lien: { texte: 'Voir dans Discord', vers: recu.lien } } : {});
    return recu;
  } catch (erreur) {
    if (!(erreur instanceof Erreur)) throw erreur;
    dire(erreur.message, { erreur: true });
    return undefined;
  } finally {
    if (bouton) bouton.disabled = false;
  }
}

/* -------------------------------------------------------- Nombres et dates */

const nombres = new Intl.NumberFormat('fr');
/** @param {number} n */
export const nombre = (n) => nombres.format(n);

/** « 1 message », « 3 messages ». @param {number} n @param {string} un @param {string} [plusieurs] */
export const compte = (n, un, plusieurs = `${un}s`) => `${nombre(n)}\u00a0${n > 1 ? plusieurs : un}`;

/** @param {string} texte */
export const majuscule = (texte) => texte.charAt(0).toUpperCase() + texte.slice(1);

/** @param {Intl.DateTimeFormatOptions} options */
const dates = (options) => {
  const forme = new Intl.DateTimeFormat('fr', options);
  // En français, le premier du mois s'écrit « 1er ».
  return (/** @type {string | number | Date} */ date) => forme.format(new Date(date)).replace(/(^| )1 (?=\p{L})/u, (_, avant) => `${avant}1er `);
};
export const leJour = dates({ day: 'numeric', month: 'long', year: 'numeric' });
export const jourCourt = dates({ day: 'numeric', month: 'short' });
export const jourEtHeure = dates({ weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
export const heure = dates({ hour: '2-digit', minute: '2-digit' });
/** « 2027-01-31 » est un jour, pas un instant : on le lit à midi pour ne jamais changer de date. */
export const midi = (/** @type {string} */ jour) => new Date(`${jour}T12:00:00`);
export const jourEntier = dates({ weekday: 'long', day: 'numeric', month: 'long' });

const relatif = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
/** « il y a 2 heures », « dans 3 jours ». @param {string | number | Date} date */
export function depuis(date) {
  const secondes = (new Date(date).getTime() - Date.now()) / 1000;
  for (const [taille, unite] of /** @type {const} */ ([
    [86_400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ])) {
    if (Math.abs(secondes) >= taille) return relatif.format(Math.trunc(secondes / taille), unite);
  }
  return 'à l’instant';
}

/** « 10 minutes », « 1 heure », « 2 jours ». @param {number} secondes */
export function duree(secondes) {
  for (const [taille, un] of /** @type {const} */ ([
    [86_400, 'jour'],
    [3600, 'heure'],
    [60, 'minute'],
  ])) {
    if (secondes >= taille && secondes % taille === 0) return compte(secondes / taille, un);
  }
  return compte(secondes, 'seconde');
}

/** Pour chercher sans se soucier des accents ni des majuscules. @param {string} texte */
export const simple = (texte) =>
  texte
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();

/* ------------------------------------------------- Le texte de Discord */

const MOTIFS = /(\*\*.+?\*\*|__.+?__|~~.+?~~|\*[^*\s][^*]*\*|`[^`]+`|https?:\/\/[^\s<>]+|<t:\d+(?::[a-zA-Z])?>|\{\w+\})/su;

/** Montre le gras, l'italique, les liens et les dates comme Discord. @param {string} texte @param {Record<string, string>} [valeurs] @returns {(Node | string)[]} */
export function mettreEnForme(texte, valeurs = {}) {
  return texte.split(MOTIFS).flatMap((m) => {
    if (!m) return [];
    const dedans = (/** @type {number} */ bords) => mettreEnForme(m.slice(bords, -bords), valeurs);
    if (/^\*\*.+\*\*$/s.test(m)) return el('strong', {}, dedans(2));
    if (/^__.+__$/s.test(m)) return el('u', {}, dedans(2));
    if (/^~~.+~~$/s.test(m)) return el('s', {}, dedans(2));
    if (/^\*[^*]+\*$/s.test(m)) return el('em', {}, dedans(1));
    if (/^`[^`]+`$/s.test(m)) return el('code', {}, m.slice(1, -1));
    if (/^https?:\/\//.test(m)) return el('a', { href: m, target: '_blank', rel: 'noreferrer' }, m);
    const date = /^<t:(\d+)/.exec(m);
    if (date) return el('time', {}, jourEtHeure(Number(date[1]) * 1000));
    const nom = /^\{(\w+)\}$/.exec(m)?.[1];
    if (nom && Object.hasOwn(valeurs, nom)) return el('span.mention', {}, valeurs[nom]);
    return m;
  });
}

/** Un message de Rose, à peu près comme Discord le montre. @param {Enfant[]} contenu @param {{ titre?: string, pied?: string }} [carte] */
export function bulle(contenu, carte) {
  return el(
    'div.bulle',
    {},
    el('img', { src: '/rose.svg', alt: '', width: 36, height: 36 }),
    el(
      'div',
      {},
      el('p.qui', {}, 'Rose'),
      carte
        ? el('div.carte', {}, el('strong', {}, carte.titre || 'Titre'), el('p.texte', {}, contenu), carte.pied && el('p.pied', {}, carte.pied))
        : el('p.texte', {}, contenu),
    ),
  );
}
