/** Rose : la connexion à Discord et l'aiguillage des événements. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ActivityType,
  ApplicationFlags,
  ApplicationFlagsBitField,
  Client,
  type ClientOptions,
  Events,
  GatewayIntentBits,
  type Guild,
  type Interaction,
  type Message,
  MessageFlags,
  Partials,
  REST,
  type RESTGetCurrentApplicationResult,
  type RESTOptions,
  type RESTPatchCurrentApplicationJSONBody,
  Routes,
} from 'discord.js';
import { accepterRegles, accueillir, choisirRoles } from './accueil.ts';
import { publierDues } from './annonces.ts';
import * as communaute from './commandes/communaute.ts';
import * as github from './commandes/github.ts';
import * as modele from './commandes/modele.ts';
import { clore } from './commandes/ticket.ts';
import { enregistrerCommandes, executerCommande, type Outils } from './commandes/toutes.ts';
import { confirmerAge, ecouter, oublierAge } from './conversation.ts';
import { corriger, garder, surveillerArrivee } from './garde.ts';
import { actualiserRegles } from './installation.ts';
import { suivreEquipe, suivreMessage } from './journal.ts';
import { delier } from './liaison.ts';
import { tousLesMembres } from './membres.ts';
import type { Memoire } from './memoire.ts';
import { publierNouvelles } from './nouvelles.ts';
import { expliquer, journaliser } from './serveur.ts';
import { compterUn } from './statistiques.ts';

const LOGO = fileURLToPath(new URL('../images/rose.png', import.meta.url));

/* -------------------------------------------------------------- Aiguillage */

async function traiter(interaction: Interaction, outils: Outils): Promise<void> {
  const { memoire, cerveau, tableau } = outils;
  // Ce bouton existe aussi en privé.
  if (interaction.isButton() && interaction.customId.startsWith('gemini:')) {
    const [, choix = '', personne = ''] = interaction.customId.split(':');
    return confirmerAge(interaction, memoire, cerveau, choix, personne);
  }
  if (!interaction.inCachedGuild()) return;
  if (interaction.isChatInputCommand()) return executerCommande(interaction, outils);
  if (interaction.isMessageContextMenuCommand()) return communaute.ouvrirSignalement(interaction);
  if (interaction.isUserContextMenuCommand()) return github.executer(interaction, memoire, tableau);

  if (!interaction.isMessageComponent() && !interaction.isModalSubmit()) return;
  const [sujet, action = '', suite = ''] = interaction.customId.split(':');
  if (interaction.isModalSubmit()) {
    if (sujet === 'annonce') return communaute.publierAnnonce(interaction, memoire, action);
    if (sujet === 'signaler') return communaute.envoyerSignalement(interaction, memoire, action, suite);
  } else if (interaction.isStringSelectMenu()) {
    if (sujet === 'roles') return choisirRoles(interaction, memoire, action);
  } else if (interaction.isButton()) {
    if (sujet === 'regles') return accepterRegles(interaction, memoire, tableau?.relie);
    if (sujet === 'modele') {
      return action === 'installer' ? modele.confirmer(interaction, memoire) : modele.annuler(interaction);
    }
    if (sujet === 'projet') return communaute.retirerProjet(interaction, memoire, action === 'retirer' ? suite : '');
    if (sujet === 'garde') return corriger(interaction, memoire, action, suite);
    if (sujet === 'ticket') return clore(interaction, memoire);
    if (sujet === 'github') return github.oublier(interaction, memoire, tableau);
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

async function recevoir(message: Message, { memoire, cerveau }: Outils): Promise<void> {
  if (message.inGuild() && !message.author.bot && !message.system) {
    const { channel } = message;
    compterUn(message.guild.id, memoire, 'messages', channel.isThread() ? (channel.parentId ?? channel.id) : channel.id);
  }
  // Un message que Rose vient de retirer n'attend pas de réponse.
  if (!(await garder(message, memoire))) await ecouter(message, memoire, cerveau);
}

/* ------------------------------------------------------------------ Client */

/** Les annonces programmées partent avec une demi-minute de retard au plus. */
const AGENDA = 30_000;
/** GitHub accepte 60 questions par heure, partagées avec la liste des projets. */
const NOUVELLES = 5 * 60_000;

export function creerRose(outils: Outils, options: Partial<ClientOptions> = {}): Client {
  const { memoire } = outils;
  const rose = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      // Le journal d'audit : ce que l'équipe fait sans passer par Rose.
      GatewayIntentBits.GuildModeration,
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
      surveiller('Commandes', preparer(serveur));
      surveiller('Règles', actualiserRegles(serveur, memoire));
    }
    const chaque = (delai: number, quoi: string, faire: (serveur: Guild, memoire: Memoire) => Promise<void>) =>
      setInterval(() => {
        if (client.isReady()) for (const serveur of client.guilds.cache.values()) surveiller(quoi, faire(serveur, memoire));
      }, delai).unref();
    chaque(AGENDA, 'Annonces', publierDues);
    chaque(NOUVELLES, 'Nouvelles', publierNouvelles);
    if (!client.user.avatar) surveiller('Photo de profil', client.user.setAvatar(LOGO));
  });
  const preparer = async (serveur: Guild) => {
    await enregistrerCommandes(serveur, memoire);
    await tousLesMembres(serveur);
    console.log(`Prête sur « ${serveur.name} ».`);
  };
  rose.on(Events.GuildCreate, (serveur) => surveiller('Commandes', preparer(serveur)));

  rose.on(Events.GuildMemberAdd, (membre) => {
    if (!membre.user.bot) compterUn(membre.guild.id, memoire, 'arrivees');
    surveiller('Accueil', accueillir(membre, memoire));
    surveiller('Arrivées', surveillerArrivee(membre, memoire));
  });
  rose.on(Events.GuildMemberRemove, (membre) => {
    if (membre.user.bot) return;
    compterUn(membre.guild.id, memoire, 'departs');
    oublierAge(membre.guild.id, memoire, membre.id);
    delier(memoire, { serveur: membre.guild.id, personne: membre.id });
    surveiller(
      'Départ',
      journaliser(membre.guild, memoire, { description: `${membre} (${membre.user.username}) a quitté le serveur.` }),
    );
  });
  rose.on(Events.MessageCreate, (message) => surveiller('Message', recevoir(message, outils)));
  rose.on(Events.MessageDelete, (message) => surveiller('Journal', suivreMessage(message, memoire)));
  rose.on(Events.MessageUpdate, (avant, apres) => surveiller('Journal', suivreMessage(avant, memoire, apres)));
  rose.on(Events.GuildAuditLogEntryCreate, (entree, serveur) =>
    surveiller('Journal', suivreEquipe(entree, serveur, memoire)),
  );
  rose.on(Events.InteractionCreate, (interaction) =>
    surveiller(
      'Réponse',
      traiter(interaction, outils).catch((erreur: unknown) => avouerErreur(interaction, erreur)),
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
