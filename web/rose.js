/** Le tableau de bord de Rose : entrer, puis passer d'une page à l'autre. */
import { aEnregistrer, insister } from './formulaire.js';
import { demander, dire, el, Erreur, remplir, surFermeture, taire } from './outils.js';
import { annonces } from './pages/annonces.js';
import { apercu } from './pages/apercu.js';
import { bienvenue } from './pages/bienvenue.js';
import { commandes } from './pages/commandes.js';
import { journal } from './pages/journal.js';
import { membres } from './pages/membres.js';
import { protections } from './pages/protections.js';
import { reglages } from './pages/reglages.js';
import { salons } from './pages/salons.js';

/**
 * @typedef {object} Moi
 * @property {{ id: string, nom: string }} serveur
 * @property {{ id: string, nom: string, avatar: string }} membre
 * @property {Record<'moderer' | 'expulser' | 'bannir' | 'roles' | 'salons' | 'regler', boolean>} droits
 */

/**
 * Chaque page reçoit qui regarde, et rend ce qu'il faut afficher.
 * @typedef {(moi: Moi, recharger: () => Promise<void>) => Promise<Node[]>} Page
 */

/** @type {{ adresse: string, nom: string, page: Page, droit?: keyof Moi['droits'] }[][]} */
const PAGES = [
  [
    { adresse: 'apercu', nom: 'Aperçu', page: apercu },
    { adresse: 'membres', nom: 'Membres', page: membres },
    { adresse: 'journal', nom: 'Journal', page: journal },
  ],
  [
    { adresse: 'annonces', nom: 'Annonces', page: annonces, droit: 'regler' },
    { adresse: 'salons', nom: 'Salons', page: salons, droit: 'salons' },
    { adresse: 'commandes', nom: 'Commandes', page: commandes, droit: 'regler' },
  ],
  [
    { adresse: 'bienvenue', nom: 'Bienvenue', page: bienvenue, droit: 'regler' },
    { adresse: 'protections', nom: 'Protections', page: protections, droit: 'regler' },
    { adresse: 'reglages', nom: 'Réglages', page: reglages, droit: 'regler' },
  ],
];

/* ---------------------------------------------------------------- Entrer */

const REFUS = /** @type {Record<string, string>} */ ({
  equipe: 'Ce tableau de bord est réservé à l’équipe du serveur.',
  discord: 'Discord n’a pas confirmé qui vous êtes. Réessayez.',
});

/** @param {string} [raison] */
async function porte(raison) {
  document.title = 'Rose';
  // Un lien personnel ouvert dans cet onglet ne change que la fin de l'adresse.
  window.onhashchange = () => void entrer();
  const { discord } = await demander('GET', '/acces').catch(() => ({ discord: false }));
  remplir(
    document.body,
    el(
      'main.porte',
      {},
      el('div.affiche', {}, el('img', { src: '/rose.svg', alt: '', width: 320, height: 320 })),
      el(
        'div.entree',
        {},
        el('h1', {}, 'Bonjour, c’est Rose.'),
        el('p', {}, 'Ici, l’équipe règle comment je tiens le serveur.'),
        raison && el('p.alerte', { role: 'alert' }, raison),
        discord && el('a.bouton.fort', { href: '/connexion' }, 'Se connecter avec Discord'),
        el('p', {}, discord ? 'Ou tapez ' : 'Pour entrer, tapez ', el('code', {}, '/tableau'), ' dans Discord : je vous donne un lien à vous.'),
      ),
    ),
  );
}

async function entrer() {
  const [, quoi, valeur] = /^#(code|refus)=(.+)$/.exec(location.hash) ?? [];
  // Le lien personnel ne sert qu'une fois : il n'a rien à faire dans l'historique.
  if (quoi) history.replaceState(null, '', '/');
  if (quoi === 'refus') return porte(REFUS[valeur ?? ''] ?? REFUS.discord);
  try {
    if (quoi === 'code') await demander('POST', '/entrer', { code: valeur });
    ouvrir(await demander('GET', '/moi'));
  } catch (erreur) {
    if (!(erreur instanceof Erreur)) throw erreur;
    await porte(erreur.statut === 401 && quoi !== 'code' ? undefined : erreur.message);
  }
}

/* ----------------------------------------------------------- Les pages */

/** @param {Moi} moi */
function ouvrir(moi) {
  const permises = PAGES.map((groupe) => groupe.filter(({ droit }) => !droit || moi.droits[droit])).filter((g) => g.length);
  const toutes = permises.flat();
  const liens = new Map(toutes.map(({ adresse, nom }) => [adresse, el('a', { href: `#/${adresse}` }, nom)]));
  const contenu = el('main', { id: 'page', tabindex: '-1' });
  const sortir = el('button', { type: 'button' }, 'Se déconnecter');
  sortir.addEventListener('click', async () => {
    if (aEnregistrer()) return insister();
    surFermeture(() => {});
    await demander('POST', '/sortir').catch(() => {});
    location.replace('/');
  });

  remplir(
    document.body,
    el('a.sauter', { href: '#page', onclick: (/** @type {Event} */ e) => (e.preventDefault(), contenu.focus()) }, 'Aller au contenu'),
    el(
      'header.rail',
      {},
      el('a.marque', { href: '#/apercu' }, el('img', { src: '/rose.svg', alt: '', width: 56, height: 56 }), el('span', {}, el('strong', {}, 'Rose'), el('span', {}, moi.serveur.nom))),
      el('nav', { 'aria-label': 'Pages' }, permises.map((groupe) => el('ul', {}, groupe.map(({ adresse }) => el('li', {}, liens.get(adresse)))))),
      el('div.moi', {}, el('img', { src: moi.membre.avatar, alt: '', width: 32, height: 32 }), el('span', {}, moi.membre.nom), sortir),
    ),
    contenu,
  );

  let demande = 0;
  let ici = '';
  const montrer = async ({ garder = false } = {}) => {
    const numero = ++demande;
    const adresse = location.hash.replace(/^#\/?/, '').split('/')[0] || 'apercu';
    const choisie = toutes.find((p) => p.adresse === adresse) ?? toutes[0];
    if (!choisie) return;
    ici = location.hash;
    for (const [cle, lien] of liens) {
      if (cle === choisie.adresse) {
        lien.setAttribute('aria-current', 'page');
        lien.scrollIntoView({ block: 'nearest', inline: 'center' });
      } else lien.removeAttribute('aria-current');
    }
    document.title = `${choisie.nom} · Rose`;
    if (!garder) {
      taire();
      // Le bouton « retour » d'un téléphone quitte aussi la fiche ouverte.
      for (const fenetre of document.querySelectorAll('dialog')) fenetre.close();
    }
    try {
      const noeuds = await choisie.page(moi, () => montrer({ garder: true }));
      // Quelqu'un a déjà cliqué ailleurs.
      if (numero !== demande) return;
      const hauteur = scrollY;
      remplir(contenu, noeuds);
      scrollTo(0, garder ? hauteur : 0);
      if (!garder) contenu.focus({ preventScroll: true });
    } catch (erreur) {
      if (numero !== demande || !contenu.isConnected) return;
      if (!(erreur instanceof Erreur)) console.error(erreur);
      remplir(
        contenu,
        el('h1', {}, choisie.nom),
        el('p.alerte', { role: 'alert' }, erreur instanceof Erreur ? erreur.message : 'Cette page ne s’affiche pas. Réessayez.'),
        el('button', { type: 'button', onclick: () => montrer() }, 'Réessayer'),
      );
    }
  };
  window.onhashchange = () => {
    if (location.hash === ici) return;
    if (location.hash.startsWith('#code=')) return void entrer();
    if (aEnregistrer()) {
      history.replaceState(null, '', ici || '#/apercu');
      return insister();
    }
    void montrer();
  };
  void montrer();
}

surFermeture((erreur) => {
  // Un onglet resté ouvert trop longtemps, ou un rôle retiré : retour à la porte, avec la raison.
  void porte(erreur.message);
});

window.addEventListener('unhandledrejection', () => dire('Une erreur est survenue. Rechargez la page.', { erreur: true }));
void entrer();
