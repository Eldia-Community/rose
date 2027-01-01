/** Les habitudes de Rose : où elle cause, et ce qu'elle raconte à l'équipe. */
import { barreEnregistrer, choisir, interrupteur, partie, regle } from '../formulaire.js';
import { demander, el, Erreur, remplir } from '../outils.js';

/** @type {import('../rose.js').Page} */
export async function reglages() {
  const recu = await demander('GET', '/reglages');
  const { salons, lieux } = recu;
  const garder = (/** @type {any} */ { causer, journal, github }) => ({ causer, journal, github });
  let connu = garder(recu.reglages);
  let b = structuredClone(connu);
  let partout = !b.causer.salons.length;
  const contenu = el('div');

  const { barre, verifier, retenir } = barreEnregistrer({
    lire: () => [b, partout],
    annuler: () => {
      b = structuredClone(connu);
      partout = !b.causer.salons.length;
      dessiner();
    },
    enregistrer: async () => {
      if (b.causer.actif && !partout && !b.causer.salons.length) throw new Erreur('Choisissez au moins un salon où causer.', 400, true);
      const r = await demander('PUT', '/reglages', { ...b, causer: { ...b.causer, salons: partout ? [] : b.causer.salons } });
      connu = garder(r.reglages);
      b = structuredClone(connu);
      partout = !b.causer.salons.length;
      dessiner();
      return r;
    },
  });

  function dessiner() {
    const choix = el(
      'div.cases',
      { role: 'group', 'aria-label': 'Salons où Rose cause' },
      salons.map((/** @type {{ id: string, nom: string }} */ s) => {
        const coche = el('input', { type: 'checkbox', checked: b.causer.salons.includes(s.id) });
        coche.addEventListener('change', () => {
          b.causer.salons = salons.map((/** @type {{ id: string }} */ x) => x.id).filter((/** @type {string} */ id) => (id === s.id ? coche.checked : b.causer.salons.includes(id)));
          verifier();
        });
        return el('label', {}, coche, `#${s.nom}`);
      }),
    );
    const ou = el(
      'div',
      {},
      choisir({
        nom: 'Où causer',
        choix: [
          { valeur: 'partout', texte: 'Dans tous les salons' },
          { valeur: 'certains', texte: 'Seulement dans certains' },
        ],
        valeur: partout ? 'partout' : 'certains',
        change: (v) => ((partout = v === 'partout'), (choix.hidden = partout), verifier()),
      }),
      choix,
    );
    choix.hidden = partout;
    ou.hidden = !b.causer.actif;
    remplir(
      contenu,
      partie(
        'Conversation',
        'Je réponds quand on dit mon nom, quand on me mentionne ou quand on me répond.',
        interrupteur({ coche: b.causer.actif, change: (oui) => ((b.causer.actif = oui), (ou.hidden = !oui), verifier()) }, 'Causer avec les membres'),
        ou,
      ),
      partie(
        'Nouvelles de GitHub',
        null,
        !lieux.contributions && el('p.alerte', {}, 'Le salon #contributions n’existe pas encore. Vous pouvez le recréer depuis la page Salons.'),
        regle(
          { actif: b.github.actif, change: (oui) => ((b.github.actif = oui), verifier()), note: 'Seulement les nouveautés : je ne raconte pas le passé.' },
          'Annoncer dans #contributions les nouveaux projets, les idées, les pull requests et les versions d’Eldia.',
        ),
      ),
      partie(
        'Journal',
        'Je note toujours mes propres actions, et celles faites avec mes commandes.',
        regle({ actif: b.journal.equipe, change: (oui) => ((b.journal.equipe = oui), verifier()) }, 'Noter aussi ce que l’équipe fait sans passer par moi : expulsions, rôles, salons.'),
        regle(
          { actif: b.journal.messages, change: (oui) => ((b.journal.messages = oui), verifier()), note: 'Prévenez les membres : ce qu’ils effacent reste alors lisible par l’équipe.' },
          'Noter les messages supprimés ou modifiés.',
        ),
      ),
    );
  }

  dessiner();
  retenir();
  return [el('h1', {}, 'Réglages'), contenu, barre];
}
