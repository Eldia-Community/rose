/** Les membres : chercher quelqu'un, lire ses avertissements, agir. */
import { choisir, champ, trouDuree, zone } from '../formulaire.js';
import { agir, compte, demander, el, jourEtHeure, leJour, nombre, remplir, simple } from '../outils.js';

/**
 * @typedef {{ id: string, nom: string, couleur: string | null, donnable: boolean }} Role
 * @typedef {{ id: string, nom: string, pseudo: string, avatar: string, bot: boolean, arrivee: string, creation: string,
 *   roles: string[], sourdine: string | null, avertissements: number, github: string | null, intouchable: boolean }} Membre
 * @typedef {{ acces: string | null, roles: Role[], membres: Membre[] }} Donnees
 */

const PAR_PAGE = 100;

/** @type {import('../rose.js').Page} */
export async function membres(moi) {
  /** @type {Donnees} */
  let donnees = await demander('GET', '/membres');
  let combien = PAR_PAGE;

  /** @type {Record<string, [string, (m: Membre) => boolean]>} */
  const filtres = {
    tous: ['Tout le monde', () => true],
    regles: ['N’ont pas accepté les règles', (m) => !m.bot && !!donnees.acces && !m.roles.includes(donnees.acces)],
    avertis: ['Ont un avertissement', (m) => m.avertissements > 0],
    muets: ['Ne peuvent pas écrire', (m) => !!m.sourdine],
    github: ['Ont relié leur GitHub', (m) => !!m.github],
    bots: ['Bots', (m) => m.bot],
  };
  const demande = location.hash.split('/')[2] ?? '';
  const filtre = el('select', { 'aria-label': 'Qui montrer' });
  const recherche = el('input', { type: 'search', placeholder: 'Chercher un nom', 'aria-label': 'Chercher un nom' });
  const ordre = el('select', { 'aria-label': 'Dans quel ordre' }, el('option', { value: 'recents' }, 'Derniers arrivés'), el('option', { value: 'nom' }, 'Par nom'));
  const liste = el('div');

  const proposer = () => {
    const choisi = filtre.value || (Object.hasOwn(filtres, demande) ? demande : 'tous');
    remplir(
      filtre,
      Object.entries(filtres).map(([cle, [nom, garde]]) => el('option', { value: cle, selected: cle === choisi }, `${nom} (${nombre(donnees.membres.filter(garde).length)})`)),
      moi.droits.bannir && el('option', { value: 'bannis', selected: choisi === 'bannis' }, 'Bannis'),
    );
  };

  const montrer = () => {
    const voulu = simple(recherche.value.trim().replace(/^@/, ''));
    const garde = filtres[filtre.value]?.[1] ?? (() => true);
    const trouves = donnees.membres
      .filter((m) => garde(m) && ([m.nom, m.pseudo, m.github ?? ''].some((nom) => simple(nom).includes(voulu)) || m.id === voulu))
      .sort((a, b) => (ordre.value === 'nom' ? a.nom.localeCompare(b.nom, 'fr') : b.arrivee.localeCompare(a.arrivee)));
    if (!trouves.length) return remplir(liste, el('p.vide', {}, voulu ? 'Personne ne porte ce nom ici.' : 'Personne.'));
    const roles = new Map(donnees.roles.map((r) => [r.id, r]));
    remplir(
      liste,
      el(
        'table.membres',
        {},
        el('thead', {}, el('tr', {}, ['Personne', 'Rôles', 'Arrivée'].map((t) => el('th', {}, t)))),
        el(
          'tbody',
          {},
          trouves.slice(0, combien).map((m) => {
            const siens = donnees.roles.filter((r) => m.roles.includes(r.id));
            return el(
              'tr',
              {},
              el(
                'td',
                {},
                el(
                  'div.personne',
                  {},
                  el('img', { src: m.avatar, alt: '', width: 36, height: 36, loading: 'lazy' }),
                  el(
                    'div',
                    {},
                    el('button.nom', { type: 'button', onclick: () => ouvrirFiche(m) }, m.nom),
                    el('span.note', {}, [simple(m.pseudo) !== simple(m.nom) && m.pseudo, m.github && `GitHub : ${m.github}`, m.bot && 'bot', m.sourdine && 'ne peut pas écrire', m.avertissements > 0 && compte(m.avertissements, 'avertissement')].filter(Boolean).join(' · ')),
                  ),
                ),
              ),
              el('td', {}, el('div.roles', {}, siens.slice(0, 3).map((r) => pastille(roles.get(r.id))), siens.length > 3 && el('span.note', {}, `+${siens.length - 3}`))),
              el('td.date', {}, leJour(m.arrivee)),
            );
          }),
        ),
      ),
      trouves.length > combien && el('button', { type: 'button', onclick: () => ((combien += PAR_PAGE), montrer()) }, `Montrer la suite (${nombre(trouves.length - combien)})`),
    );
  };

  const afficher = () => (filtre.value === 'bannis' ? void montrerBannis(liste) : montrer());
  const actualiser = async () => {
    donnees = await demander('GET', '/membres');
    proposer();
    afficher();
  };
  /** @param {Membre} m */
  const ouvrirFiche = (m) =>
    void fiche(moi, m, donnees.roles, {
      changer: () => (proposer(), afficher()),
      // Discord annonce le changement à Rose un instant après l'avoir fait.
      apres: () => setTimeout(() => void actualiser().catch(() => {}), 1000),
    });

  for (const controle of [filtre, ordre, recherche]) {
    controle.addEventListener('input', () => {
      combien = PAR_PAGE;
      recherche.disabled = ordre.disabled = filtre.value === 'bannis';
      afficher();
    });
  }
  proposer();
  afficher();
  return [el('h1', {}, 'Membres'), el('div.outils', {}, recherche, filtre, ordre), liste];
}

/** @param {Role | undefined} r */
function pastille(r) {
  const noeud = el('span.role', {}, r?.nom ?? '');
  if (r?.couleur) noeud.style.setProperty('--teinte', r.couleur);
  return noeud;
}

/* ------------------------------------------------------------------ Fiche */

const SOURDINES = [600, 3600, 6 * 3600, 86_400, 3 * 86_400, 7 * 86_400, 28 * 86_400];

/**
 * @param {import('../rose.js').Moi} moi
 * @param {Membre} m
 * @param {Role[]} roles
 * @param {{ changer: () => void, apres: () => void }} suite
 */
async function fiche({ droits }, m, roles, { changer, apres }) {
  const fenetre = el('dialog.tiroir', { 'aria-labelledby': 'fiche-nom' });
  const fermer = () => fenetre.close();
  fenetre.addEventListener('close', () => fenetre.remove());
  // Cliquer à côté ferme la fiche.
  fenetre.addEventListener('click', (/** @type {MouseEvent} */ e) => e.target === fenetre && fermer());
  const avertissements = el('section', {});
  const mesRoles = el('section', {});

  const montrerAvertissements = async () => {
    if (!droits.moderer || m.bot) return;
    const recu = await demander('GET', `/membres/${m.id}`);
    m.avertissements = recu.avertissements.length;
    remplir(
      avertissements,
      el('h3', {}, 'Avertissements'),
      recu.avertissements.length
        ? el(
            'ol.faits',
            {},
            recu.avertissements.map((/** @type {{ raison: string, par: string, date: string }} */ a, /** @type {number} */ i) => {
              const retirer = el('button.discret', { type: 'button', 'aria-label': `Retirer l’avertissement ${i + 1}` }, 'Retirer');
              retirer.addEventListener('click', async () => {
                if (await agir(retirer, () => demander('DELETE', `/membres/${m.id}/avertissements/${i + 1}`))) {
                  await montrerAvertissements();
                  changer();
                }
              });
              return el('li', {}, el('div', {}, el('p', {}, a.raison), el('p.note', {}, `Par ${a.par}, le ${leJour(a.date)}`)), retirer);
            }),
          )
        : el('p.note', {}, 'Aucun.'),
    );
  };

  const montrerRoles = () => {
    const siens = roles.filter((r) => m.roles.includes(r.id));
    const possibles = droits.roles ? roles.filter((r) => r.donnable && !m.roles.includes(r.id)) : [];
    /** @param {HTMLButtonElement | null} bouton @param {Role} r @param {boolean} donner */
    const changerRole = async (bouton, r, donner) => {
      if (!(await agir(bouton, () => demander('PUT', `/membres/${m.id}/roles/${r.id}`, { donner })))) return;
      m.roles = donner ? [...m.roles, r.id] : m.roles.filter((id) => id !== r.id);
      montrerRoles();
      changer();
    };
    const ajout = el('select', { 'aria-label': 'Donner un rôle' }, el('option', { value: '' }, 'Donner un rôle…'), possibles.map((r) => el('option', { value: r.id }, r.nom)));
    ajout.addEventListener('change', () => {
      const r = possibles.find((p) => p.id === ajout.value);
      if (r) void changerRole(null, r, true);
    });
    remplir(
      mesRoles,
      el('h3', {}, 'Rôles'),
      el(
        'div.roles',
        {},
        siens.map((r) => {
          const noeud = pastille(r);
          if (droits.roles && r.donnable) {
            const oter = el('button.croix', { type: 'button', 'aria-label': `Retirer le rôle ${r.nom}` }, '×');
            oter.addEventListener('click', () => void changerRole(oter, r, false));
            noeud.append(oter);
          }
          return noeud;
        }),
        !siens.length && el('p.note', {}, 'Aucun.'),
      ),
      possibles.length > 0 && ajout,
    );
  };

  remplir(
    fenetre,
    el(
      'div.dedans',
      {},
      el('button.fermer', { type: 'button', 'aria-label': 'Fermer', onclick: fermer }, '×'),
      el('div.personne.grande', {}, el('img', { src: m.avatar, alt: '', width: 64, height: 64 }), el('div', {}, el('h2', { id: 'fiche-nom' }, m.nom), el('p.note', {}, `@${m.pseudo}`))),
      el('p', {}, `Sur le serveur depuis le ${leJour(m.arrivee)}. Compte Discord créé le ${leJour(m.creation)}.`),
      m.github && el('p', {}, 'GitHub : ', el('a', { href: `https://github.com/${m.github}`, target: '_blank', rel: 'noreferrer' }, m.github)),
      m.sourdine && el('p.alerte', {}, `Ne peut pas écrire jusqu’au ${jourEtHeure(m.sourdine)}.`),
      mesRoles,
      avertissements,
      m.intouchable ? null : agirSur(droits, m, () => (fermer(), apres())),
    ),
  );
  montrerRoles();
  document.body.append(fenetre);
  fenetre.showModal();
  await montrerAvertissements().catch(() => {});
}

/** @param {import('../rose.js').Moi['droits']} droits @param {Membre} m @param {() => void} fini */
function agirSur(droits, m, fini) {
  /** @type {{ valeur: string, texte: string, bouton: string, grave?: boolean }[]} */
  const choix = [
    droits.moderer && !m.bot && { valeur: 'avertir', texte: 'Avertir', bouton: `Avertir ${m.nom}` },
    droits.moderer && !m.bot && !m.sourdine && { valeur: 'sourdine', texte: 'Couper la parole', bouton: `Couper la parole à ${m.nom}` },
    droits.moderer && m.sourdine && { valeur: 'parole', texte: 'Rendre la parole', bouton: `Rendre la parole à ${m.nom}` },
    droits.expulser && { valeur: 'expulser', texte: 'Expulser', bouton: `Expulser ${m.nom}`, grave: true },
    droits.bannir && { valeur: 'bannir', texte: 'Bannir', bouton: `Bannir ${m.nom}`, grave: true },
  ].filter((c) => typeof c === 'object' && c !== null);
  if (!choix.length) return null;

  let duree = 3600;
  let effacer = 0;
  let quoi = choix[0];
  const raison = zone({ rows: 2, maxlength: 400, required: true });
  const plus = el('div');
  const note = el('p.note');
  const envoyer = el('button', { type: 'submit' });
  const suivre = () => {
    if (!quoi) return;
    remplir(envoyer, quoi.bouton);
    envoyer.className = quoi.grave ? 'grave' : 'fort';
    remplir(
      plus,
      quoi.valeur === 'sourdine' && el('p.phrase', {}, 'Pendant ', trouDuree({ valeur: duree, choix: SOURDINES, unite: 1, nom: 'Durée', change: (n) => (duree = n) }), '.'),
      quoi.valeur === 'bannir' &&
        champ(
          'Effacer aussi ses messages',
          el(
            'select',
            { onchange: (/** @type {Event} */ e) => (effacer = Number(/** @type {HTMLSelectElement} */ (e.target).value)) },
            [[0, 'Non, les garder'], [3600, 'De la dernière heure'], [86_400, 'Des dernières 24 heures'], [604_800, 'Des 7 derniers jours']].map(([n, t]) => el('option', { value: n, selected: n === effacer }, t)),
          ),
        ),
    );
    remplir(
      note,
      quoi.valeur === 'parole' ? 'La raison est notée dans le journal.' : 'Je lui envoie la raison en privé, et je la note dans le journal.',
      quoi.valeur === 'expulser' && ' Cette personne pourra revenir avec une invitation.',
    );
  };
  const formulaire = el(
    'form.agir',
    {},
    el('h3', {}, 'Agir'),
    choix.length > 1 && choisir({ nom: 'Que faire', choix, valeur: quoi?.valeur ?? '', change: (v) => ((quoi = choix.find((c) => c.valeur === v) ?? quoi), suivre()) }),
    plus,
    champ('Raison', raison),
    note,
    envoyer,
  );
  formulaire.addEventListener('submit', (/** @type {Event} */ e) => {
    e.preventDefault();
    const action = quoi?.valeur === 'parole' ? 'sourdine' : quoi?.valeur;
    void agir(envoyer, async () => {
      const recu = await demander('POST', `/membres/${m.id}/${action}`, { raison: raison.value, duree: quoi?.valeur === 'parole' ? 0 : duree, effacer });
      fini();
      return recu;
    });
  });
  suivre();
  return formulaire;
}

/* ----------------------------------------------------------------- Bannis */

/** @param {HTMLElement} liste */
async function montrerBannis(liste) {
  remplir(liste, el('p.note', {}, 'Je regarde…'));
  const bannis = await agir(null, () => demander('GET', '/bannis'));
  if (!bannis) return remplir(liste, el('p.vide', {}, 'Je n’ai pas pu lire la liste.'));
  if (!bannis.length) return remplir(liste, el('p.vide', {}, 'Personne n’est banni.'));
  remplir(
    liste,
    el(
      'ul.faits',
      {},
      bannis.map((/** @type {{ id: string, pseudo: string, avatar: string, raison: string | null }} */ b) => {
        const gracier = el('button', { type: 'button' }, 'Permettre de revenir');
        const ligne = el(
          'li',
          {},
          el('div.personne', {}, el('img', { src: b.avatar, alt: '', width: 36, height: 36, loading: 'lazy' }), el('div', {}, el('p', {}, b.pseudo), el('p.note', {}, b.raison ?? 'Sans raison notée'))),
          gracier,
        );
        gracier.addEventListener('click', async () => {
          if (await agir(gracier, () => demander('POST', `/bannis/${b.id}/gracier`, { raison: 'Décidé depuis le tableau de bord' }))) ligne.remove();
        });
        return ligne;
      }),
    ),
  );
}
