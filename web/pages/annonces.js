/** Écrire une annonce, la voir comme dans Discord, et l'envoyer maintenant ou plus tard. */
import { champ, choisir, interrupteur, zone } from '../formulaire.js';
import { agir, bulle, demander, el, jourEtHeure, majuscule, mettreEnForme, remplir } from '../outils.js';

/** L'heure d'un champ de date, telle que le navigateur la veut. @param {Date} date */
const pourChamp = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** Ce qui est commencé reste là si on va voir une autre page. */
const vide = { titre: '', texte: '', notifier: false };
let brouillon = { ...vide };

/** @type {import('../rose.js').Page} */
export async function annonces(moi, recharger) {
  const { salons, defaut, programmees } = await demander('GET', '/annonces');
  let plusTard = false;
  let chaqueSemaine = false;

  const titre = el('input', { type: 'text', maxlength: 200, required: true, value: brouillon.titre });
  const texte = zone({ rows: 7, maxlength: 4000, required: true, value: brouillon.texte });
  const lieu = el('select', {}, salons.map((/** @type {{ id: string, nom: string }} */ s) => el('option', { value: s.id, selected: s.id === defaut }, `#${s.nom}`)));
  const demain = new Date();
  demain.setDate(demain.getDate() + 1);
  demain.setHours(18, 0, 0, 0);
  const quand = el('input', { type: 'datetime-local', min: pourChamp(new Date()), value: pourChamp(demain), required: true });
  const date = el('div.plus-tard', {}, champ('Date et heure', quand, 'À l’heure de votre appareil.'), interrupteur({ coche: false, change: (oui) => (chaqueSemaine = oui) }, 'Recommencer chaque semaine'));
  const envoyer = el('button.fort', { type: 'submit' });
  const vue = el('div.vue');

  const suivre = () => {
    brouillon.titre = titre.value;
    brouillon.texte = texte.value;
    date.hidden = !plusTard;
    quand.disabled = !plusTard;
    remplir(envoyer, plusTard ? 'Programmer' : brouillon.notifier ? 'Publier et notifier les membres' : 'Publier');
    remplir(vue, bulle(mettreEnForme(texte.value || 'Votre texte.'), { titre: titre.value, pied: `Annonce de ${moi.membre.nom}` }));
  };
  titre.addEventListener('input', suivre);
  texte.addEventListener('input', suivre);

  const formulaire = el(
    'form',
    {},
    champ('Titre', titre),
    champ('Texte', texte, 'Comme dans Discord : **gras**, *italique*, liens.'),
    champ('Salon', lieu),
    interrupteur({ coche: brouillon.notifier, change: (oui) => ((brouillon.notifier = oui), suivre()) }, 'Notifier tous les membres'),
    choisir({
      nom: 'Quand',
      choix: [
        { valeur: 'non', texte: 'Maintenant' },
        { valeur: 'oui', texte: 'Plus tard' },
      ],
      valeur: 'non',
      change: (v) => ((plusTard = v === 'oui'), suivre()),
    }),
    date,
    envoyer,
  );
  formulaire.addEventListener('submit', async (/** @type {Event} */ e) => {
    e.preventDefault();
    const corps = {
      ...brouillon,
      salon: lieu.value,
      ...(plusTard ? { quand: new Date(quand.value).toISOString(), chaqueSemaine } : {}),
    };
    if (!(await agir(envoyer, () => demander('POST', '/annonces', corps)))) return;
    brouillon = { ...vide };
    await recharger();
  });
  suivre();

  if (!salons.length) return [el('h1', {}, 'Annonces'), el('p.alerte', {}, 'Je ne peux écrire dans aucun salon. Vérifiez mes permissions dans Discord.')];
  return [
    el('h1', {}, 'Annonces'),
    programmees.length > 0 && el('section', {}, el('h2', {}, 'Programmées'), el('ul.faits', {}, programmees.map(ligne(recharger)))),
    el('section', {}, el('h2', {}, 'Nouvelle annonce'), el('div.cote-a-cote', {}, formulaire, vue)),
  ].filter((n) => n instanceof Node);
}

/** @param {() => Promise<void>} recharger */
const ligne = (recharger) => (/** @type {{ id: string, titre: string, lieu: string, par: string, quand: string, chaqueSemaine: boolean, notifier: boolean }} */ a) => {
  const annuler = el('button', { type: 'button', 'aria-label': `Annuler « ${a.titre} »` }, 'Annuler');
  annuler.addEventListener('click', async () => {
    if (await agir(annuler, () => demander('DELETE', `/annonces/${a.id}`))) await recharger();
  });
  return el(
    'li',
    {},
    el(
      'div',
      {},
      el('p', {}, el('strong', {}, a.titre)),
      el('p.note', {}, `${majuscule(jourEtHeure(a.quand))}${a.chaqueSemaine ? ', puis chaque semaine' : ''}, dans #${a.lieu}. Par ${a.par}${a.notifier ? ', avec une notification' : ''}.`),
    ),
    annuler,
  );
};
