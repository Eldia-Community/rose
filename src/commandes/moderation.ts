/** Les commandes de l'équipe. Chaque action est notée dans le journal, avec sa raison. */
import {
  type ChatInputCommandInteraction,
  Constants,
  type GuildMember,
  MessageFlags,
  type MessageType,
  PermissionFlagsBits as P,
  SlashCommandBuilder,
  type SlashCommandStringOption,
  type SlashCommandUserOption,
  type User,
} from 'discord.js';
import type { Memoire } from '../memoire.ts';
import { couper, ecrireEnPrive, journaliser, siAbsent } from '../serveur.ts';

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

/* ------------------------------------------------------------------ Outils */

/** Dit pourquoi cette personne ne peut pas être visée, ou null si elle peut l'être. */
export function refuser(auteur: GuildMember, cible: GuildMember): string | null {
  if (cible.id === auteur.id) return 'Vous ne pouvez pas vous viser vous-même.';
  if (cible.id === cible.client.user.id) return 'Je ne peux pas agir contre moi-même.';
  if (cible.id === cible.guild.ownerId) return 'Cette personne possède le serveur, on ne peut pas la viser.';
  const proprietaire = auteur.id === auteur.guild.ownerId;
  if (!proprietaire && cible.roles.highest.comparePositionTo(auteur.roles.highest) >= 0) {
    return `${cible} a un rôle égal ou supérieur au vôtre.`;
  }
  return null;
}

const TROP_HAUT =
  'Je ne peux pas agir sur cette personne : elle est administratrice, ou son rôle est au-dessus du mien. Montez « Rose » dans la liste des rôles du serveur.';

const NON_PREVENU = ' Je n’ai pas pu lui écrire en privé.';

function noter(interaction: Interaction, memoire: Memoire, titre: string, cible: User, motif: string): Promise<void> {
  return journaliser(interaction.guild, memoire, {
    title: titre,
    fields: [
      { name: 'Personne', value: `${cible} (${cible.username})`, inline: true },
      { name: 'Par', value: `${interaction.user}`, inline: true },
      { name: 'Raison', value: motif },
    ],
  });
}

/** Le motif du journal d'audit de Discord, qui s'arrête à 512 caractères. */
const audit = (interaction: Interaction, motif: string) => couper(`${interaction.user.username} : ${motif}`, 512);

/* --------------------------------------------------------------- Commandes */

export async function executer(interaction: Interaction, memoire: Memoire): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await interaction.editReply(await agir(interaction, memoire));
}

async function agir(interaction: Interaction, memoire: Memoire): Promise<string> {
  const { commandName, guild, options } = interaction;
  if (commandName === 'nettoyer') return nettoyer(interaction, memoire);

  const personne = options.getUser('membre', true);
  if (commandName === 'avertissements') return avertissements(interaction, memoire, personne);

  const motif = options.getString('raison', true);
  if (commandName === 'debannir') {
    // Sans « force », discord.js garderait une ancienne liste en mémoire.
    const banni = await guild.bans.fetch({ user: personne.id, force: true }).catch(siAbsent);
    if (!banni) return `${personne} n'est pas dans la liste des personnes bannies.`;
    await guild.bans.remove(personne.id, audit(interaction, motif));
    await noter(interaction, memoire, 'Bannissement levé', personne, motif);
    return `${personne} peut revenir avec une invitation.`;
  }

  const cible = options.getMember('membre');
  if (!cible && commandName !== 'bannir') return `${personne} n'est pas sur le serveur.`;
  const refus = cible && refuser(interaction.member, cible);
  if (refus) return refus;

  switch (commandName) {
    case 'avertir': {
      memoire.modifier(guild.id, (d) =>
        (d.avertissements[personne.id] ??= []).push({ raison: motif, par: interaction.user.id, date: new Date().toISOString() }),
      );
      const total = memoire.lire(guild.id).avertissements[personne.id]!.length;
      const prevenu = await ecrireEnPrive(personne, `Vous avez reçu un avertissement sur ${guild.name}.\nRaison : ${motif}`);
      await noter(interaction, memoire, `Avertissement n° ${total}`, personne, motif);
      return `${personne} a maintenant ${total} avertissement${total > 1 ? 's' : ''}.${prevenu ? '' : NON_PREVENU}`;
    }

    case 'sourdine': {
      if (!cible!.moderatable) return TROP_HAUT;
      const secondes = options.getInteger('duree', true);
      await cible!.timeout(secondes ? secondes * 1000 : null, audit(interaction, motif));
      if (!secondes) {
        await noter(interaction, memoire, 'Sourdine levée', personne, motif);
        return `${personne} peut de nouveau écrire.`;
      }
      const fin = `<t:${Math.floor(Date.now() / 1000) + secondes}:f>`;
      const prevenu = await ecrireEnPrive(personne, `Vous ne pouvez plus écrire sur ${guild.name} jusqu'au ${fin}.\nRaison : ${motif}`);
      await noter(interaction, memoire, `Sourdine jusqu'au ${fin}`, personne, motif);
      return `${personne} ne peut plus écrire jusqu'au ${fin}.${prevenu ? '' : NON_PREVENU}`;
    }

    case 'expulser': {
      if (!cible!.kickable) return TROP_HAUT;
      // Après l'expulsion, Rose ne partage plus de serveur avec cette personne : on prévient avant.
      const prevenu = await ecrireEnPrive(personne, `L'équipe vous a fait sortir du serveur ${guild.name}. Vous pourrez revenir avec une invitation.\nRaison : ${motif}`);
      await cible!.kick(audit(interaction, motif));
      await noter(interaction, memoire, 'Expulsion', personne, motif);
      return `${personne} n'est plus sur le serveur.${prevenu ? '' : NON_PREVENU}`;
    }

    case 'bannir': {
      if (cible && !cible.bannable) return TROP_HAUT;
      const prevenu = cible && (await ecrireEnPrive(personne, `L'équipe vous a fait sortir du serveur ${guild.name} et vous ne pourrez plus y revenir.\nRaison : ${motif}`));
      await guild.bans.create(personne.id, {
        reason: audit(interaction, motif),
        deleteMessageSeconds: options.getInteger('effacer') ?? 0,
      });
      await noter(interaction, memoire, 'Bannissement', personne, motif);
      return `${personne} ne peut plus revenir.${prevenu === false ? NON_PREVENU : ''}`;
    }

    default:
      throw new Error(`commande inconnue : ${commandName}`);
  }
}

function avertissements({ guild, options }: Interaction, memoire: Memoire, personne: User): string {
  const numero = options.getInteger('retirer');
  const liste = memoire.lire(guild.id).avertissements[personne.id] ?? [];
  if (numero) {
    if (!liste[numero - 1]) return `${personne} n'a pas d'avertissement n° ${numero}.`;
    memoire.modifier(guild.id, (d) => void d.avertissements[personne.id]!.splice(numero - 1, 1));
    return `L'avertissement n° ${numero} de ${personne} est retiré.`;
  }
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
