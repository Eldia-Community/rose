/**
 * Les petites phrases de Rose, pour causer un peu avec tout le monde, sans
 * Gemini. Écrites sans « tu » ni « vous », pour aller à toutes les discussions.
 */
import type { Causerie } from './ecoute.ts';
import { ELDIA } from './modele.ts';

export const PAROLES: Readonly<Record<Causerie, readonly string[]>> = {
  salut: ['Salut ! Quoi de neuf ?', 'Bonjour ! Tout va bien ?', 'Coucou ! Ça avance, les projets ?'],
  cava: [
    'Ça va bien, merci ! Et par ici, tout roule ?',
    'En forme : un bot ne dort jamais. Et de ce côté-là, tout va bien ?',
    'Toujours là, et de bonne humeur. Quoi de neuf par ici ?',
  ],
  merci: ['Avec plaisir !', 'De rien !', "C'est fait pour ça !"],
  aurevoir: ['À bientôt !', 'À plus tard ! Je garde les salons.', 'À la prochaine !'],
  compliment: ['Merci, ça fait plaisir !', "C'est gentil, merci !", 'Merci ! Je le répète à la communauté qui m’a codée.'],
  amour: [
    "C'est gentil ! Je reste un bot, mais un bot touché.",
    'Mon cœur est un processus Node.js, mais il a bien reçu le message.',
  ],
  reproche: [
    "Je fais de mon mieux, et je progresse. Qu'est-ce qui n'allait pas ?",
    `Aïe. Mon code est ouvert, et il se corrige : <${ELDIA.code}>`,
  ],
  chut: ["D'accord, je me tais. Mon nom suffit pour me rappeler."],
  blague: [
    'Pourquoi les développeurs confondent-ils Halloween et Noël ? Parce que OCT 31 = DEC 25.',
    'Il y a 10 sortes de gens : ceux qui comprennent le binaire, et les autres.',
    'Une requête SQL entre dans un bar, va voir deux tables et demande : « Je peux vous joindre ? »',
    '« Chez moi, ça marche. » Très bien : on livre le PC au client.',
    'Combien faut-il de développeurs pour changer une ampoule ? Aucun, c’est un problème de matériel.',
    'Il y avait un bug. Je l’ai corrigé. Il y a maintenant deux bugs.',
  ],
  robot: [`Je suis un bot, codé par la communauté Eldia. Tout mon code est ouvert : <${ELDIA.code}>`],
  ennui: ['Trois remèdes : tester le projet d’un autre membre, en présenter un avec `/projet`, ou me demander une blague.'],
};

const dernieres = new Map<Causerie, string>();

/** Une phrase au hasard, jamais deux fois la même de suite. */
export function dire(sujet: Causerie): string {
  const choix = PAROLES[sujet].filter((phrase, _, toutes) => toutes.length === 1 || phrase !== dernieres.get(sujet));
  const phrase = choix[Math.floor(Math.random() * choix.length)]!;
  dernieres.set(sujet, phrase);
  return phrase;
}
