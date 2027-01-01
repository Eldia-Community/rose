/** Rose : la connexion à Discord et l'aiguillage des événements. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ActivityType,
  ApplicationFlags,
  ApplicationFlagsBitField,
  type ChatInputCommandInteraction,
  Client,
  type ClientOptions,
  Events,
  GatewayIntentBits,
  type Guild,
  type Interaction,
  MessageFlags,
  Partials,
  REST,
  type RESTGetCurrentApplicationResult,
  type RESTOptions,
  type RESTPatchCurrentApplicationJSONBody,
  Routes,
} from 'discord.js';
import { accepterRegles, accueillir, choisirRoles } from './accueil.ts';
import type { Cerveau } from './cerveau.ts';
import * as communaute from './commandes/communaute.ts';
import * as modele from './commandes/modele.ts';
import * as moderation from './commandes/moderation.ts';
import { confirmerAge, ecouter, oublierAge } from './conversation.ts';
import { actualiserRegles } from './installation.ts';
import type { Memoire } from './memoire.ts';
import { expliquer, journaliser } from './serveur.ts';

/* --------------------------------------------------------------- Commandes */

const LOGO = fileURLToPath(new URL('../images/rose.png', import.meta.url));

type Executer = (interaction: ChatInputCommandInteraction<'cached'>, memoire: Memoire) => Promise<void>;

const COMMANDES = new Map<string, Executer>([
  ['modele', modele.executer],
  ['roles', communaute.executerRoles],
  ['projet', communaute.executerProjet],
  ['annonce', communaute.executerAnnonce],
  ...moderation.definitions.map((d) => [d.name, moderation.executer] as const),
]);

export const DEFINITIONS = [
  modele.definition,
  communaute.definitionAide,
  communaute.definitionRoles,
  communaute.definitionProjet,
  communaute.definitionAnnonce,
  communaute.definitionSignaler,
  ...moderation.definitions,
].map((definition) => definition.toJSON());

async function enregistrerCommandes(serveur: Guild): Promise<void> {
  await serveur.commands.set(DEFINITIONS);
  console.log(`Prête sur « ${serveur.name} ».`);
}

/* -------------------------------------------------------------- Aiguillage */

async function traiter(interaction: Interaction, memoire: Memoire, cerveau?: Cerveau): Promise<void> {
  // Ce bouton existe aussi en privé.
  if (interaction.isButton() && interaction.customId.startsWith('gemini:')) {
    const [, choix = '', personne = ''] = interaction.customId.split(':');
    return confirmerAge(interaction, memoire, cerveau, choix, personne);
  }
  if (!interaction.inCachedGuild()) return;
  if (interaction.isChatInputCommand()) {
    if (interaction.commandName === 'aide') return communaute.executerAide(interaction, !!cerveau);
    return COMMANDES.get(interaction.commandName)?.(interaction, memoire);
  }
  if (interaction.isMessageContextMenuCommand()) return communaute.ouvrirSignalement(interaction);

  if (!interaction.isMessageComponent() && !interaction.isModalSubmit()) return;
  const [sujet, action = '', suite = ''] = interaction.customId.split(':');
  if (interaction.isModalSubmit()) {
    if (sujet === 'annonce') return communaute.publierAnnonce(interaction, memoire, action);
    if (sujet === 'signaler') return communaute.envoyerSignalement(interaction, memoire, action, suite);
  } else if (interaction.isStringSelectMenu()) {
    if (sujet === 'roles') return choisirRoles(interaction, memoire, action);
  } else if (interaction.isButton()) {
    if (sujet === 'regles') return accepterRegles(interaction, memoire);
    if (sujet === 'modele') {
      return action === 'installer' ? modele.confirmer(interaction, memoire) : modele.annuler(interaction);
    }
    if (sujet === 'projet') return communaute.retirerProjet(interaction, memoire, action === 'retirer' ? suite : '');
  }
}

async function avouerErreur(interaction: Interaction, erreur: unknown): Promise<void> {
  console.error('Interaction :', erreur);
  if (!interaction.isRepliable()) return;
  const content = `Je n'ai pas réussi : ${expliquer(erreur)}.`;
  if (interaction.replied || (interaction.deferred && interaction.isMessageComponent())) {
    await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
  } else if (interaction.deferred) {
    await interaction.editReply({ content });
  } else {
    await interaction.reply({ content, flags: MessageFlags.Ephemeral });
  }
}

/* ------------------------------------------------------------------ Client */

export function creerRose(memoire: Memoire, cerveau?: Cerveau, options: Partial<ClientOptions> = {}): Client {
  const rose = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages,
    ],
    // Pour noter aussi le départ des membres que Rose n'a pas encore croisés, et recevoir les messages privés.
    partials: [Partials.GuildMember, Partials.Channel],
    // Si la question a été supprimée, Rose répond quand même.
    failIfNotExists: false,
    // Un texte écrit par quelqu'un ne doit jamais faire notifier @everyone par Rose.
    allowedMentions: { parse: [], repliedUser: false },
    presence: { activities: [{ type: ActivityType.Custom, name: 'Rose', state: 'Dites « Rose, aide »' }] },
    ...options,
  });

  // Une erreur dans un événement est notée, elle n'arrête pas Rose.
  const surveiller = (quoi: string, travail: Promise<unknown>) =>
    void travail.catch((erreur: unknown) => console.error(`${quoi} :`, erreur));

  rose.once(Events.ClientReady, (client) => {
    console.log(`${client.user.username} est connectée.`);
    if (!client.guilds.cache.size) {
      console.log(`Elle n'est encore sur aucun serveur. Lien pour l'inviter :\n${modele.lienInvitation(client)}`);
    }
    for (const serveur of client.guilds.cache.values()) {
      surveiller('Commandes', enregistrerCommandes(serveur));
      surveiller('Règles', actualiserRegles(serveur, memoire));
    }
    if (!client.user.avatar) surveiller('Photo de profil', client.user.setAvatar(LOGO));
  });
  rose.on(Events.GuildCreate, (serveur) => surveiller('Commandes', enregistrerCommandes(serveur)));

  rose.on(Events.GuildMemberAdd, (membre) => surveiller('Accueil', accueillir(membre, memoire)));
  rose.on(Events.GuildMemberRemove, (membre) => {
    if (membre.user.bot) return;
    oublierAge(membre.guild.id, memoire, membre.id);
    surveiller(
      'Départ',
      journaliser(membre.guild, memoire, { description: `${membre} (${membre.user.username}) a quitté le serveur.` }),
    );
  });
  rose.on(Events.MessageCreate, (message) => surveiller('Conversation', ecouter(message, memoire, cerveau)));
  rose.on(Events.InteractionCreate, (interaction) =>
    surveiller(
      'Réponse',
      traiter(interaction, memoire, cerveau).catch((erreur: unknown) => avouerErreur(interaction, erreur)),
    ),
  );
  rose.on(Events.Error, (erreur) => console.error('Connexion :', erreur));
  return rose;
}

/* ------------------------------------------------------------- Préparation */

const PRESENTATION =
  "J'accueille les nouveaux, je présente les projets et j'aide l'équipe d'Eldia à tenir le serveur. Dites « Rose, aide ».";

const INTENTS = [
  [ApplicationFlags.GatewayGuildMembers, ApplicationFlags.GatewayGuildMembersLimited],
  [ApplicationFlags.GatewayMessageContent, ApplicationFlags.GatewayMessageContentLimited],
] as const;

/**
 * Voir les arrivées et lire les messages demande deux autorisations, à cocher
 * d'habitude à la main sur le site de Discord. Rose les active elle-même, et
 * met sa présentation et son logo s'il n'y en a pas encore.
 */
export async function preparerApplication(jeton: string, options: Partial<RESTOptions> = {}): Promise<void> {
  const rest = new REST(options).setToken(jeton);
  const application = (await rest.get(Routes.currentApplication())) as RESTGetCurrentApplicationResult;
  const drapeaux = new ApplicationFlagsBitField(application.flags);
  const manquants = INTENTS.filter((formes) => !drapeaux.any([...formes])).map(([, limitee]) => limitee);
  if (manquants.length) {
    await rest.patch(Routes.currentApplication(), { body: { flags: drapeaux.add(...manquants).bitfield } });
    console.log('Les autorisations « membres » et « contenu des messages » sont activées.');
  }
  const fiche: RESTPatchCurrentApplicationJSONBody = {
    ...(application.description ? {} : { description: PRESENTATION }),
    ...(application.icon ? {} : { icon: `data:image/png;base64,${readFileSync(LOGO, 'base64')}` }),
  };
  if (Object.keys(fiche).length) await rest.patch(Routes.currentApplication(), { body: fiche });
}
