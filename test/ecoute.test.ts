import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acquiesce, comprendre, sansParole } from '../src/ecoute.ts';
import { dire, PAROLES } from '../src/paroles.ts';

/** Le sujet reconnu, suivi de « … » quand le message dit aussi autre chose. */
const lu = (texte: string, adressee = false) => {
  const compris = comprendre(texte, adressee);
  return compris && `${compris.sujet}${compris.seul ? '' : '…'}`;
};

test('Rose sait quand on lui parle, et de quoi', () => {
  const cas: Record<string, string[]> = {
    salut: ['Rose', 'Rose ?', 'Salut Rose', 'Bonjour, Rose !', 'Mbote Rose', 'yo rose', 'Wesh Rose bien ou quoi'],
    cava: [
      'rose ça va', 'Rose, ça va ?', 'ça va Rose ?', 'ça va bien Rose ?', 'Salut Rose, ça va ?', 'Rose comment vas-tu ?', 'Rose et toi ?',
      't’es là Rose ?', 'vous êtes là rose ?', 'tu dors rose ?', 'rose how are you', 'Mbote Rose, sango nini ?',
    ],
    merci: ['Merci Rose !', 'merci beaucoup Rose', 'Rose merci'],
    aurevoir: ['bonne nuit Rose', 'Rose à demain', 'Merci Rose, bonne soirée'],
    compliment: ['bravo Rose !', 'Rose t’es trop forte', 'tu es drôle Rose'],
    amour: ['je t’aime Rose', 'Rose je t’adore'],
    reproche: ['Rose t’es nulle', 'Rose tu sers à rien'],
    chut: ['chut Rose', 'rose stop', 'Rose, tais-toi'],
    blague: ['rose raconte une blague', 'Rose fais-moi rire'],
    robot: ['Rose tu es un robot ?', 'Rose, qui t’a créée ?', 'Rose vous êtes une vraie personne ?'],
    ennui: ['Rose je m’ennuie'],
    aide: ['Rose, aide', 'rose aide', 'Rose, tu sais faire quoi ?'],
    regles: ['Rose, c’est quoi les règles ?', 'Rose c’est quoi les règles', "C'est quoi les règles, Rose ?", 'Rose où sont les règles ?', 'les règles Rose'],
    projets: ['Rose montre-moi les projets', 'Rose, les PROJETS svp', 'Merci Rose, et les projets ?', 'Rose, le GitHub d’Eldia'],
    github: ['Rose, relie mon GitHub', 'Rose comment lier mon compte GitHub ?', 'Rose, c’est quoi le GitHub de Bora ?', 'Rose, son profil GitHub ?', 'Rose, délie mon GitHub'],
    contribuer: ['Rose, comment contribuer à un projet ?'],
    idee: ["Rose, j'ai une idée"],
    roles: ['Rose, mes rôles ?'],
    qui: ['Rose, qui es-tu ?', 'Rose, qui êtes-vous ?'],
    'signaler…': ['Rose, quelqu’un m’insulte tous les jours', 'Rose, je veux signaler un message', 'Rose, comment signaler quelqu’un ?'],
    'aide…': ['Rose aide-moi à comprendre les closures'],
    'contribuer…': ['Rose, comment participer si je débute en React ?'],
    'inconnu…': [
      'Rose, quelle heure est-il à Goma ?', 'Rose explique-moi les hooks React', 'Rose pourquoi mon code plante', 'rose tu fais quoi',
      'Rose t’as vu le match hier', 'dis rose, tu connais One Piece ?', 'dis-moi Rose, pourquoi le ciel est bleu', 'Rose j’ai faim',
      'Rose est-ce que tu peux chanter', 'tu en penses quoi Rose', 'Je suis fatigué Rose', 'rose cherche moi un nom pour mon appli',
      'Rose, un signal dans Godot, ça marche comment ?', 'Rose comment signaler un bug', 'Rose, où signaler une petite erreur en PHP ?', 'Rose ça va pas, mon code plante', 'Rose on fait quoi ce soir', 'Rose ok',
    ],
  };
  for (const [attendu, textes] of Object.entries(cas)) for (const texte of textes) assert.equal(lu(texte), attendu, texte);
});

test('« rose » est aussi une couleur, une fleur, et un nom dont on parle', () => {
  for (const texte of [
    'rose pâle ou rose vif ?', 'rose pâle pour le projet, ça rend bien', 'le bouton rose ne marche pas, aide-moi', "j'ai mis le projet en rose",
    'rouge, bleu, rose', 'Une rose pour les règles', 'roses et projets', 'Roseline, aide-moi', 'rose-gold, les règles', 'bonjour rose pâle',
    'tu préfères bleu ou rose ?', 'tu peux mettre le fond rose ?', 'vous voulez quelle couleur, rose ?', 'rose et noir ça va bien',
    'rose pour le logo ?', 'la vie en rose', 'merci pour la rose', 'Rose est trop forte', 'Rose a répondu hier', 'Rose répond vite',
    'Rose marche plus', 'Rose ne répond pas', 'les projets avancent bien', 'salut tout le monde', 'aide', '',
  ]) {
    assert.equal(lu(texte), null, texte);
  }
});

test('mentionnée ou en privé, tout est pour elle', () => {
  assert.equal(lu('<@123>', true), 'salut');
  assert.equal(lu('<@123> les règles ?', true), 'regles');
  assert.equal(lu('<@123> bla bla', true), 'inconnu…');
  assert.equal(lu('ça va ?', true), 'cava');
});

test('« ok » n’attend pas de réponse, une commande d’un autre bot n’est pas pour elle', () => {
  for (const texte of ['ok', "d'accord !", 'mdr', 'hahaha', 'Ah ok', 'cool', 'je vois…']) assert.ok(acquiesce(texte), texte);
  for (const texte of ['oui', 'non', 'ok mais pourquoi', 'et toi ?', 'hein ?']) assert.ok(!acquiesce(texte), texte);
  for (const texte of ['!rank', 'm!play naza', '?help', 'https://tenor.com/x', '😂', '<:rose:123456789012345678>', '']) assert.ok(sansParole(texte), texte);
  for (const texte of ['a-t-il plu ?', '...bon', 'C++ ou Rust ?', '?', '5+5 ?', 'voir https://eldia.cd']) assert.ok(!sansParole(texte), texte);
});

test('les petites phrases vont au « tu » comme au « vous », sans émoji, et ne se répètent pas', () => {
  for (const [sujet, phrases] of Object.entries(PAROLES)) {
    // Entre guillemets, c'est quelqu'un d'autre qui parle.
    for (const phrase of phrases) assert.doesNotMatch(phrase.replace(/«[^»]*»/g, ''), /(?<!\p{L})(tu|te|toi|ton|ta|tes|vous|votre|vos)(?!\p{L})|\p{Extended_Pictographic}/iu, `${sujet} : ${phrase}`);
  }
  let avant = '';
  for (let i = 0; i < 30; i++) {
    const phrase = dire('blague');
    assert.notEqual(phrase, avant);
    avant = phrase;
  }
  assert.equal(dire('chut'), dire('chut'), 'une seule phrase possible');
});
