/** Relier son compte GitHub : la page du lien donné par /github, puis le retour de GitHub. */
import { agir, demander, el, Erreur, pageSeule } from './outils.js';

const ECHECS = /** @type {Record<string, string>} */ ({
  annule: 'Vous avez refusé sur GitHub, et je respecte ce choix.',
  navigateur: 'Je n’ai pas reconnu votre navigateur. Gardez le même du début à la fin, et finissez en moins de 10 minutes.',
  parti: 'Vous n’êtes plus sur le serveur.',
  github: 'GitHub ne m’a pas confirmé qui vous êtes.',
});

/** @param {string} raison @param {Node} [suite] */
function echouer(raison, suite) {
  document.title = 'Rien n’a été relié · Rose';
  pageSeule(el('h1', {}, 'Rien n’a été relié'), el('p', { role: 'alert' }, raison), suite);
}

/** @param {string} nom */
function feliciter(nom) {
  document.title = 'C’est relié · Rose';
  pageSeule(
    el('h1', {}, 'C’est relié'),
    el('p', {}, 'Votre compte GitHub ', el('strong', {}, nom), ' est relié à votre compte Discord. Je n’ai plus aucun accès à GitHub en votre nom.'),
    el('p', {}, 'Vous pouvez fermer cette page et revenir dans Discord.'),
  );
}

/** Avant d'aller sur GitHub, dire à qui est ce lien : il a pu être envoyé par quelqu'un d'autre. @param {string} code */
async function proposer(code) {
  document.title = 'Relier votre GitHub · Rose';
  const { nom, avatar, serveur } = await demander('POST', '/github', { code });
  const partir = el('button.fort', { type: 'button' }, 'Continuer avec GitHub');
  partir.addEventListener('click', async () => {
    const depart = await agir(partir, () => demander('POST', '/github/partir', { code }));
    if (depart) location.assign(depart.adresse);
  });
  pageSeule(
    el('h1', {}, 'Relier votre GitHub'),
    el('div.personne', {}, el('img', { src: avatar, alt: '', width: 56, height: 56 }), el('div', {}, el('strong', {}, nom), el('span.note', {}, `Votre compte Discord, sur ${serveur}`))),
    el('p', {}, 'Ce n’est pas vous ? Fermez cette page : ce lien est à quelqu’un d’autre.'),
    el('p', {}, 'Les membres du serveur sauront que ce compte GitHub est le vôtre. Je lis seulement votre profil public : je ne peux rien modifier, et je rends l’accès aussitôt.'),
    partir,
  );
}

/** @param {'github' | 'relie' | 'echec'} quoi @param {string} valeur */
export async function liaison(quoi, valeur) {
  if (quoi === 'relie') return feliciter(valeur);
  if (quoi === 'echec') {
    return echouer(ECHECS[valeur] ?? 'Une erreur est survenue.', el('p', {}, 'Pour recommencer, tapez ', el('code', {}, '/github'), ' dans Discord.'));
  }
  try {
    await proposer(valeur);
  } catch (erreur) {
    if (!(erreur instanceof Erreur)) throw erreur;
    echouer(erreur.message);
  }
}
