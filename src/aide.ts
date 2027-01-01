/** Ce que Rose sait faire, selon les droits de la personne qui demande. */
import { type APIEmbed, PermissionFlagsBits as P, type PermissionsBitField } from 'discord.js';
import type { CommandePerso } from './memoire.ts';
import { ELDIA } from './modele.ts';
import { couper } from './serveur.ts';

export function aide(droits: Readonly<PermissionsBitField>, libre: boolean, perso: readonly CommandePerso[]): APIEmbed {
  const equipe = [
    droits.any([P.ModerateMembers, P.ManageGuild]) && ['`/tableau` : ouvrir mon tableau de bord, pour tout gérer et tout régler'],
    droits.has(P.ModerateMembers) && [
      '`/avertir` : donner un avertissement',
      '`/avertissements` : voir ceux d’un membre, ou en retirer un',
      '`/sourdine` : empêcher un membre d’écrire pendant un temps',
    ],
    droits.has(P.ManageMessages) && ['`/nettoyer` : supprimer les derniers messages d’un salon'],
    droits.has(P.ManageChannels) && ['`/salon` : fermer, rouvrir ou ralentir un salon'],
    droits.has(P.KickMembers) && ['`/expulser` : faire sortir un membre, qui pourra revenir'],
    droits.has(P.BanMembers) && ['`/bannir` et `/debannir`'],
    droits.has(P.ManageGuild) && [
      '`/annonce` : publier une annonce',
      '`/modele installer` : créer les rôles et les salons d’Eldia',
      '`/modele lien` : obtenir le lien modèle du serveur',
    ],
  ]
    .filter((lignes) => lignes !== false)
    .flat();

  return {
    color: ELDIA.couleur,
    title: 'Ce que je sais faire',
    fields: [
      {
        name: 'Pour tout le monde',
        value: [
          '`/projet` : présenter un projet aux autres',
          '`/roles` : choisir ses domaines et ses langages',
          '`/github` : relier son compte GitHub, ou voir celui d’un membre',
          "`/ticket` : parler en privé avec l'équipe",
          "**Signaler à l'équipe** : clic droit ou appui long sur un message, puis Applications",
          ...perso.map((c) => `\`/${c.nom}\` : ${c.description}`),
        ]
          .join('\n')
          .slice(0, 1024),
      },
      {
        name: 'Causer avec moi',
        value: [
          'Dites mon nom, ou écrivez-moi en privé : « Rose, ça va ? », « Rose, les projets », « Rose, comment contribuer ? », « Rose, une blague »',
          libre
            ? 'À partir de 18 ans, on peut parler de tout, et surtout de code. Je vous écoute encore 3 minutes après chaque réponse, sans que vous redisiez mon nom. Vos messages partent alors chez Google (Gemini), sans votre nom : n’y mettez rien de personnel.'
            : '',
        ]
          .filter(Boolean)
          .join('\n'),
      },
      ...(equipe.length ? [{ name: "Pour l'équipe", value: couper(equipe.join('\n'), 1024) }] : []),
    ],
  };
}
