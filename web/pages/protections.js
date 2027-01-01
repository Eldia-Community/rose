/** Ce que Rose fait seule quand quelque chose ne va pas. Chaque règle est une phrase à trous. */
import { barreEnregistrer, partie, regle, trou, trouDuree } from '../formulaire.js';
import { demander, el, remplir } from '../outils.js';

const MINUTES = [1, 5, 10, 30, 60, 6 * 60, 24 * 60, 3 * 24 * 60, 7 * 24 * 60];
const PAUSES = [5, 15, 30, 60, 3 * 60, 12 * 60, 24 * 60];
const HEURES = [1, 6, 12, 24, 3 * 24, 7 * 24, 28 * 24];

/** @type {import('../rose.js').Page} */
export async function protections() {
  const recu = await demander('GET', '/reglages');
  /** @type {any} */
  let connu = { reglages: recu.reglages, filtres: recu.filtres };
  let b = structuredClone(connu);
  const sections = ['rafale', 'copies', 'raid', 'comptes', 'sourdine', 'expulsion'];
  const contenu = el('div');

  const { barre, verifier, retenir } = barreEnregistrer({
    lire: () => [sections.map((cle) => b.reglages[cle]), b.filtres],
    annuler: () => {
      b = structuredClone(connu);
      dessiner();
    },
    enregistrer: async () => {
      const change = (/** @type {any} */ avant, /** @type {any} */ apres) => JSON.stringify(avant) !== JSON.stringify(apres);
      const nouvelles = sections.filter((cle) => change(connu.reglages[cle], b.reglages[cle]));
      let message = '';
      // Ce qui est passé reste acquis, même si la suite échoue.
      if (nouvelles.length) {
        const r = await demander('PUT', '/reglages', Object.fromEntries(nouvelles.map((cle) => [cle, b.reglages[cle]])));
        connu.reglages = r.reglages;
        message = r.message;
      }
      if (change(connu.filtres, b.filtres)) {
        const r = await demander('PUT', '/filtres', b.filtres);
        connu.filtres = r.filtres;
        message = r.message;
      }
      b = structuredClone(connu);
      dessiner();
      return { message };
    },
  });

  function dessiner() {
    const r = b.reglages;
    const nb = (/** @type {string} */ cle, /** @type {string} */ quoi, /** @type {number} */ min, /** @type {number} */ max, /** @type {string} */ nom) =>
      trou({ valeur: r[cle][quoi], min, max, nom, change: (n) => ((r[cle][quoi] = n), verifier()) });
    const temps = (/** @type {string} */ cle, /** @type {string} */ quoi, /** @type {number[]} */ choix, /** @type {number} */ unite) =>
      trouDuree({ valeur: r[cle][quoi], choix, unite, nom: 'Durée', change: (n) => ((r[cle][quoi] = n), verifier()) });
    const actif = (/** @type {string} */ cle) => ({ actif: r[cle].actif, change: (/** @type {boolean} */ oui) => ((r[cle].actif = oui), verifier()) });
    const filtre = (/** @type {'spam' | 'mentions' | 'invitations'} */ cle) => ({ actif: b.filtres[cle], change: (/** @type {boolean} */ oui) => ((b.filtres[cle] = oui), verifier()) });

    remplir(
      contenu,
      partie(
        'Spam',
        'J’efface aussi les messages en trop. L’équipe peut tout annuler.',
        regle(actif('rafale'), 'Si quelqu’un envoie ', nb('rafale', 'messages', 4, 30, 'Nombre de messages'), ' messages en ', nb('rafale', 'secondes', 2, 60, 'Nombre de secondes'), ' secondes, je lui coupe la parole pendant ', temps('rafale', 'minutes', MINUTES, 60), '.'),
        regle(
          { ...actif('copies'), note: 'C’est souvent un compte piraté. J’appelle l’équipe.' },
          'Si le même message apparaît dans ',
          nb('copies', 'salons', 2, 10, 'Nombre de salons'),
          ' salons en une minute, je coupe la parole à son auteur pendant ',
          temps('copies', 'minutes', MINUTES, 60),
          '.',
        ),
      ),
      partie(
        'Arrivées',
        null,
        regle(
          { ...actif('raid'), note: 'J’appelle l’équipe, qui peut rouvrir les invitations quand elle veut.' },
          'Si ',
          nb('raid', 'arrivees', 4, 100, 'Nombre d’arrivées'),
          ' personnes arrivent en ',
          nb('raid', 'secondes', 10, 600, 'Nombre de secondes'),
          ' secondes, je mets les invitations en pause pendant ',
          temps('raid', 'minutes', PAUSES, 60),
          '.',
        ),
        regle(actif('comptes'), 'Si un nouveau membre a un compte Discord de moins de ', nb('comptes', 'jours', 1, 90, 'Nombre de jours'), ' jours, je l’écris dans le journal.'),
      ),
      partie(
        'Avertissements',
        'Ce que je fais quand quelqu’un les accumule.',
        regle(actif('sourdine'), 'Au bout de ', nb('sourdine', 'avertissements', 2, 20, 'Nombre d’avertissements'), ' avertissements, je coupe la parole pendant ', temps('sourdine', 'heures', HEURES, 3600), '.'),
        regle(actif('expulsion'), 'Au bout de ', nb('expulsion', 'avertissements', 2, 20, 'Nombre d’avertissements'), ' avertissements, j’expulse la personne du serveur.'),
      ),
      partie(
        'Filtres',
        'Discord bloque ces messages avant que quelqu’un les voie, même quand je suis éteinte.',
        ...autresFiltres(recu.autres),
        regle(filtre('invitations'), 'Bloquer les invitations vers d’autres serveurs.'),
        regle(filtre('mentions'), 'Bloquer les messages qui mentionnent trop de monde.'),
        regle(filtre('spam'), 'Bloquer ce que Discord reconnaît comme du spam.'),
        motsInterdits(b.filtres.mots, (mots) => ((b.filtres.mots = mots), verifier())),
      ),
    );
  }

  dessiner();
  retenir();
  return [
    el('h1', {}, 'Protections'),
    el('p.chapo', {}, 'Ce que je fais seule, jour et nuit. L’équipe n’est jamais concernée.'),
    contenu,
    barre,
  ];
}

/** Ceux que l'équipe a créés dans Discord : sans cette phrase, « Bloquer les invitations » éteint tromperait. @param {string[]} noms */
function autresFiltres(noms) {
  if (!noms.length) return [];
  const liste = new Intl.ListFormat('fr').format(noms.map((nom) => `«\u00a0${nom}\u00a0»`));
  return [el('p.note', {}, noms.length > 1 ? `Le serveur a déjà d’autres filtres actifs : ${liste}. Ils se règlent dans Discord.` : `Le serveur a déjà un autre filtre actif : ${liste}. Il se règle dans Discord.`)];
}

/** @param {string[]} depart @param {(mots: string[]) => void} change */
function motsInterdits(depart, change) {
  let mots = [...depart];
  const liste = el('ul.mots', { 'aria-label': 'Mots interdits' });
  const champ = el('input', { id: 'mot', type: 'text', maxlength: 60, autocomplete: 'off', placeholder: 'casino' });
  const montrer = () =>
    remplir(
      liste,
      mots.map((mot) =>
        el(
          'li',
          {},
          mot,
          el('button.croix', { type: 'button', 'aria-label': `Retirer ${mot}`, onclick: () => ((mots = mots.filter((m) => m !== mot)), montrer(), change(mots)) }, '×'),
        ),
      ),
    );
  const ajouter = () => {
    // On peut en coller plusieurs d'un coup.
    const nouveaux = champ.value.split(/[,;\n]/).map((/** @type {string} */ m) => m.trim().toLowerCase().replace(/\s+/g, ' ')).filter((/** @type {string} */ m) => m.replaceAll('*', ''));
    if (!nouveaux.length) return;
    mots = [...new Set([...mots, ...nouveaux])];
    champ.value = '';
    montrer();
    change(mots);
  };
  champ.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    ajouter();
  });
  montrer();
  return el(
    'div.interdits',
    {},
    el('label', { for: 'mot' }, 'Mots interdits'),
    el('div.ajout', {}, champ, el('button', { type: 'button', onclick: ajouter }, 'Ajouter')),
    el('p.note', {}, 'Avec une étoile, le début suffit : ', el('code', {}, 'casin*'), ' bloque aussi « casino » et « casinos ».'),
    liste,
  );
}
