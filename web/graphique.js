/** Les messages jour par jour : une barre par jour, le détail au survol, et le tableau des chiffres. */
import { compte, el, jourCourt, jourEntier, leJour, midi, nombre, remplir } from './outils.js';

/** @typedef {{ jour: string, messages: number, arrivees: number, departs: number }} Jour */

const HAUT = 12;
const BAS = 26;
const GAUCHE = 36;
const HAUTEUR = 220;

/** @param {string} nom @param {Record<string, string | number>} attributs @param {string} [texte] */
function svg(nom, attributs, texte) {
  const noeud = document.createElementNS('http://www.w3.org/2000/svg', nom);
  for (const [cle, valeur] of Object.entries(attributs)) noeud.setAttribute(cle, String(valeur));
  if (texte) noeud.textContent = texte;
  return noeud;
}

/** Des repères ronds : 0, 20, 40, 60. @param {number} max */
function reperes(max) {
  const brut = Math.max(max, 4) / 4;
  const dix = 10 ** Math.floor(Math.log10(brut));
  const pas = Math.max(1, [1, 2, 5, 10].map((n) => n * dix).find((n) => n >= brut) ?? dix * 10);
  return Array.from({ length: Math.ceil(Math.max(max, 4) / pas) + 1 }, (_, i) => i * pas);
}

/** @param {Jour[]} jours @param {string | null} debut le premier jour que Rose a compté */
export function graphique(jours, debut) {
  const connus = jours.filter(({ jour }) => debut && jour >= debut);
  const total = connus.reduce((n, j) => n + j.messages, 0);
  const dessin = svg('svg', { height: HAUTEUR, 'aria-hidden': 'true' });
  const info = el('div.info', { hidden: true });
  const cadre = el(
    'div.graphique',
    {
      tabindex: 0,
      role: 'img',
      'aria-label': `Messages par jour : ${nombre(total)} en ${compte(connus.length, 'jour')}. Le tableau des chiffres est juste après.`,
    },
    dessin,
    info,
  );

  let actif = -1;
  let largeur = 0;
  /** @type {Element[]} */
  let barres = [];
  const pas = () => (largeur - GAUCHE) / jours.length;

  const dessiner = () => {
    largeur = cadre.clientWidth;
    if (!largeur) return;
    const graduations = reperes(Math.max(...jours.map((j) => j.messages)));
    const sommet = graduations.at(-1) ?? 1;
    const y = (/** @type {number} */ n) => HAUTEUR - BAS - (n / sommet) * (HAUTEUR - BAS - HAUT);
    const epaisseur = Math.min(24, Math.max(2, pas() * 0.68));
    barres = jours.map(({ messages }, i) => {
      const x = GAUCHE + pas() * (i + 0.5) - epaisseur / 2;
      const haut = y(messages);
      const rond = Math.min(4, epaisseur / 2, HAUTEUR - BAS - haut);
      return svg('path', {
        class: 'colonne',
        d: messages
          ? `M${x},${HAUTEUR - BAS}V${haut + rond}q0,${-rond} ${rond},${-rond}h${epaisseur - 2 * rond}q${rond},0 ${rond},${rond}V${HAUTEUR - BAS}z`
          : '',
      });
    });
    dessin.setAttribute('width', String(largeur));
    dessin.replaceChildren(
      ...graduations.flatMap((n) => [
        svg('line', { class: n ? 'filet' : 'base', x1: GAUCHE, x2: largeur, y1: Math.round(y(n)) + 0.5, y2: Math.round(y(n)) + 0.5 }),
        svg('text', { x: GAUCHE - 8, y: y(n) + 4, 'text-anchor': 'end' }, nombre(n)),
      ]),
      ...barres,
      // Une date par semaine, ou toutes les deux semaines si la place manque, en partant d'aujourd'hui.
      ...jours.flatMap(({ jour }, i) => {
        const avant = jours.length - 1 - i;
        if (avant % (largeur < 560 ? 14 : 7)) return [];
        return svg(
          'text',
          { x: avant ? GAUCHE + pas() * (i + 0.5) : largeur, y: HAUTEUR - 6, 'text-anchor': avant ? 'middle' : 'end' },
          avant ? jourCourt(midi(jour)) : 'aujourd’hui',
        );
      }),
    );
    montrer(actif);
  };

  /** @param {number} i */
  const montrer = (i) => {
    barres[actif]?.classList.remove('actif');
    actif = i;
    const jour = jours[i];
    info.hidden = !jour;
    if (!jour) return;
    barres[i]?.classList.add('actif');
    const compteLe = !!debut && jour.jour >= debut;
    remplir(
      info,
      el('p', {}, jourEntier(midi(jour.jour))),
      compteLe
        ? [el('p', {}, el('strong', {}, compte(jour.messages, 'message'))), el('p', {}, `${compte(jour.arrivees, 'arrivée')}, ${compte(jour.departs, 'départ')}`)]
        : el('p', {}, 'Je ne comptais pas encore.'),
    );
    // À côté de la barre, jamais dessus.
    const droite = GAUCHE + pas() * (i + 1) + 4;
    info.style.left = `${droite + info.offsetWidth <= largeur ? droite : Math.max(0, GAUCHE + pas() * i - 4 - info.offsetWidth)}px`;
  };

  cadre.addEventListener('pointermove', (/** @type {PointerEvent} */ e) => {
    const i = Math.floor((e.clientX - cadre.getBoundingClientRect().left - GAUCHE) / pas());
    if (i !== actif) montrer(Math.min(jours.length - 1, Math.max(0, i)));
  });
  cadre.addEventListener('pointerleave', () => montrer(-1));
  cadre.addEventListener('blur', () => montrer(-1));
  cadre.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    const vers = { ArrowLeft: actif < 0 ? jours.length - 1 : actif - 1, ArrowRight: actif + 1, Home: 0, End: jours.length - 1, Escape: -1 }[e.key];
    if (vers === undefined) return;
    e.preventDefault();
    montrer(vers < 0 && e.key !== 'Escape' ? 0 : Math.min(jours.length - 1, vers));
  });
  new ResizeObserver(dessiner).observe(cadre);

  return el(
    'div',
    {},
    cadre,
    debut && debut > (jours[0]?.jour ?? '') && el('p.note', {}, `Je compte les messages depuis le ${leJour(midi(debut))}.`),
    el(
      'details',
      {},
      el('summary', {}, 'Voir les chiffres'),
      el(
        'div.defile',
        {},
        el(
          'table',
          {},
          el('thead', {}, el('tr', {}, el('th', {}, 'Jour'), ['Messages', 'Arrivées', 'Départs'].map((t) => el('th.chiffre', {}, t)))),
          el(
            'tbody',
            {},
            [...connus].reverse().map((j) => el('tr', {}, el('td', {}, jourEntier(midi(j.jour))), [j.messages, j.arrivees, j.departs].map((n) => el('td.chiffre', {}, nombre(n))))),
          ),
        ),
      ),
    ),
  );
}
