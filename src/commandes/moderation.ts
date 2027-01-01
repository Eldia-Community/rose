/** Les commandes de l'équipe. Chaque action est notée dans le journal, avec sa raison. */
import {
  type ChatInputCommandInteraction,
  Constants,
  MessageFlags,
  type MessageType,
  PermissionFlagsBits as P,
  SlashCommandBuilder,
  type SlashCommandStringOption,
  type SlashCommandUserOption,
  type User,
} from 'discord.js';
import type { Memoire } from '../memoire.ts';
import { avertir, bannir, debannir, type Decision, expulser, mettreEnSourdine, Refus, retirerAvertissement } from '../sanctions.ts';
import { couper, journaliser } from '../serveur.ts';

type Interaction = ChatInputCommandInteraction<'cached'>;

const membre = (o: SlashCommandUserOption) => o.setName('membre').setDescription('La personne concernée').setRequired(true);
const raison = (o: SlashCommandStringOption) =>
  o
    .setName('raison')
    .setDescription('La raison, envoyée à la personne et notée dans le journal')
    .setRequired(true)
    .setMaxLength(400);

/* ------------------------------------------------------------- Définitions */

const DUREES = [
  { name: '10 minutes', value: 600 },
  { name: '1 heure', value: 3600 },
  { name: '6 heures', value: 6 * 3600 },
  { name: '1 jour', value: 24 * 3600 },
  { name: '1 semaine', value: 7 * 24 * 3600 },
  { name: 'Lever la sourdine', value: 0 },
];

export const definitions = [
  new SlashCommandBuilder()
    .setName('avertir')
    .setDescription('Donner un avertissement à un membre')
    .setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption(membre)
    .addStringOption(raison),
  new SlashCommandBuilder()
    .setName('avertissements')
    .setDescription("Voir les avertissements d'un membre")
    .setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption(membre)
    .addIntegerOption((o) => o.setName('retirer').setDescription("Le numéro d'un avertissement à retirer").setMinValue(1)),
  new SlashCommandBuilder()
    .setName('sourdine')
    .setDescription("Empêcher un membre d'écrire et de parler pendant un temps")
    .setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption(membre)
    .addIntegerOption((o) => o.setName('duree').setDescription('Combien de temps').setRequired(true).addChoices(DUREES))
    .addStringOption(raison),
  new SlashCommandBuilder()
    .setName('expulser')
    .setDescription('Faire sortir un membre du serveur. Il pourra revenir avec une invitation')
    .setDefaultMemberPermissions(P.KickMembers)
    .addUserOption(membre)
    .addStringOption(raison),
  new SlashCommandBuilder()
    .setName('bannir')
    .setDescription('Faire sortir une personne et l’empêcher de revenir')
    .setDefaultMemberPermissions(P.BanMembers)
    .addUserOption(membre)
    .addStringOption(raison)
    .addIntegerOption((o) =>
      o
        .setName('effacer')
        .setDescription('Supprimer aussi ses messages récents')
        .addChoices({ name: "Ceux d'aujourd'hui (24 h)", value: 24 * 3600 }, { name: 'Ceux de la semaine', value: 7 * 24 * 3600 }),
    ),
  new SlashCommandBuilder()
    .setName('debannir')
    .setDescription('Permettre à une personne bannie de revenir')
    .setDefaultMemberPermissions(P.BanMembers)
    .addUserOption((o) => membre(o).setDescription('La personne, ou son identifiant Discord'))
    .addStringOption((o) => raison(o).setDescription('La raison, notée dans le journal')),
  new SlashCommandBuilder()
    .setName('nettoyer')
    .setDescription('Supprimer les derniers messages de ce salon')
    .setDefaultMemberPermissions(P.ManageMessages)
    .addIntegerOption((o) =>
      o.setName('nombre').setDescription('Combien de messages').setRequired(true).setMinValue(1).setMaxValue(100),
    )
    .addUserOption((o) => o.setName('membre').setDescription('Seulement les messages de cette personne')),
];

/* --------------------------------------------------------------- Commandes */

export async function executer(interaction: Interaction, memoire: Memoire): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const reponse = await agir(interaction, memoire).catch((erreur: unknown) => {
    if (erreur instanceof Refus) return erreur.message;
    throw erreur;
  });
  await interaction.editReply(reponse);
}

const NON_PREVENU = ' Je n’ai pas pu lui écrire en privé.';

async function agir(interaction: Interaction, memoire: Memoire): Promise<string> {
  const { commandName, guild, options } = interaction;
  if (commandName === 'nettoyer') return nettoyer(interaction, memoire);

  const personne = options.getUser('membre', true);
  if (commandName === 'avertissements') return avertissements(interaction, memoire, personne);

  const decision: Decision = { memoire, auteur: interaction.member, motif: options.getString('raison', true) };
  const cible = options.getMember('membre');
  if (!cible && !['bannir', 'debannir'].includes(commandName)) return `${personne} n'est pas sur le serveur.`;

  switch (commandName) {
    case 'avertir': {
      const { total, prevenu, suite } = await avertir(cible!, decision);
      return [
        `${personne} a maintenant ${total} avertissement${total > 1 ? 's' : ''}.`,
        prevenu ? '' : NON_PREVENU,
        suite === 'sourdine' ? ' Comme prévu dans les réglages, je lui ai coupé la parole.' : '',
        suite === 'expulsion' ? " Comme prévu dans les réglages, je l'ai fait sortir du serveur." : '',
      ].join('');
    }
    case 'sourdine': {
      const { fin, prevenu } = await mettreEnSourdine(cible!, options.getInteger('duree', true), decision);
      if (!fin) return `${personne} peut de nouveau écrire.`;
      return `${personne} ne peut plus écrire jusqu'au <t:${fin}:f>.${prevenu ? '' : NON_PREVENU}`;
    }
    case 'expulser': {
      const { prevenu } = await expulser(cible!, decision);
      return `${personne} n'est plus sur le serveur.${prevenu ? '' : NON_PREVENU}`;
    }
    case 'bannir': {
      const { prevenu } = await bannir(guild, personne, cible, options.getInteger('effacer') ?? 0, decision);
      return `${personne} ne peut plus revenir.${prevenu === false ? NON_PREVENU : ''}`;
    }
    case 'debannir':
      await debannir(guild, personne, decision);
      return `${personne} peut revenir avec une invitation.`;
    default:
      throw new Error(`commande inconnue : ${commandName}`);
  }
}

function avertissements({ guild, options }: Interaction, memoire: Memoire, personne: User): string {
  const numero = options.getInteger('retirer');
  if (numero) {
    return retirerAvertissement(guild, memoire, personne.id, numero)
      ? `L'avertissement n° ${numero} de ${personne} est retiré.`
      : `${personne} n'a pas d'avertissement n° ${numero}.`;
  }
  const liste = memoire.lire(guild.id).avertissements[personne.id] ?? [];
  if (!liste.length) return `${personne} n'a aucun avertissement.`;
  const lignes = liste.map(
    (a, i) => `${i + 1}. <t:${Math.floor(Date.parse(a.date) / 1000)}:d>, par <@${a.par}> : ${couper(a.raison, 120)}`,
  );
  return couper(`Avertissements de ${personne} :\n${lignes.join('\n')}`, 2000);
}

async function nettoyer(interaction: Interaction, memoire: Memoire): Promise<string> {
  const { channel, options } = interaction;
  if (!channel) return 'Je ne vois pas ce salon.';
  const nombre = options.getInteger('nombre', true);
  const personne = options.getUser('membre');
  const derniers = await channel.messages.fetch({ limit: 100 });
  // Les messages épinglés et celui du code de conduite restent toujours en place.
  const regles = memoire.lire(interaction.guild.id).messageRegles;
  // Un seul message que Discord protège, comme le premier d'un fil, ferait échouer tout le lot.
  const permis: readonly MessageType[] = Constants.DeletableMessageTypes;
  const choisis = [
    ...derniers
      .filter((m) => permis.includes(m.type) && !m.pinned && m.id !== regles && (!personne || m.author.id === personne.id))
      .values(),
  ].slice(0, nombre);
  if (!choisis.length) return "Il n'y a rien à supprimer.";

  // Discord refuse de supprimer en lot les messages de plus de 14 jours.
  const supprimes = (await channel.bulkDelete(choisis, true)).size;
  if (supprimes) {
    await journaliser(interaction.guild, memoire, {
      title: 'Nettoyage',
      description: `${interaction.user} a supprimé ${supprimes} message${supprimes > 1 ? 's' : ''}${personne ? ` de ${personne}` : ''} dans ${channel}.`,
    });
  }
  const restes = choisis.length - supprimes;
  return [
    `${supprimes} message${supprimes > 1 ? 's supprimés' : ' supprimé'}.`,
    restes ? `${restes > 1 ? `${restes} autres ont` : 'Un autre a'} plus de 14 jours : Discord ne me laisse pas les supprimer.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
