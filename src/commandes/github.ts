/** /github et « Profil GitHub » : relier son compte, le délier, ou voir celui d'un membre. */
import {
  ActionRowBuilder,
  type APIEmbed,
  ApplicationCommandType,
  ButtonBuilder,
  type ButtonInteraction,
  ButtonStyle,
  type ChatInputCommandInteraction,
  ContextMenuCommandBuilder,
  escapeMarkdown,
  type GuildMember,
  type InteractionEditReplyOptions,
  MessageFlags,
  SlashCommandBuilder,
  type UserContextMenuCommandInteraction,
} from 'discord.js';
import { avatarDe, lireProfil, pageDe } from '../github.ts';
import { delier, relier } from '../liaison.ts';
import type { Memoire } from '../memoire.ts';
import { ELDIA } from '../modele.ts';
import { compte, couper, siAbsent } from '../serveur.ts';
import type { Tableau } from '../web/tableau.ts';
import { avecLien } from './tableau.ts';

export const definition = new SlashCommandBuilder()
  .setName('github')
  .setDescription("Relier votre compte GitHub, ou voir celui d'un membre")
  .addUserOption((o) => o.setName('membre').setDescription('La personne dont vous voulez voir le GitHub'));

/** Clic droit ou appui long sur une personne, puis Applications. */
export const definitionMenu = new ContextMenuCommandBuilder().setName('Profil GitHub').setType(ApplicationCommandType.User);

export async function executer(
  interaction: ChatInputCommandInteraction<'cached'> | UserContextMenuCommandInteraction<'cached'>,
  memoire: Memoire,
  tableau?: Tableau,
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { guild, user } = interaction;
  const choisie = interaction.isChatInputCommand() ? interaction.options.getUser('membre') : interaction.targetUser;
  const membre = await guild.members.fetch((choisie ?? user).id).catch(siAbsent);
  const carte = membre && (await carteDe(membre, memoire));
  if (!membre) await interaction.editReply("Cette personne n'est plus sur le serveur.");
  else if (carte) await interaction.editReply(membre.id === user.id ? leSien(carte) : { embeds: [carte] });
  else if (membre.id === user.id) await interaction.editReply(proposer(interaction, memoire, tableau));
  else await interaction.editReply(`${escapeMarkdown(membre.displayName)} n'a pas relié de compte GitHub.`);
}

/** Le bouton « Délier », sous la carte que seule la personne voit. */
export async function oublier(interaction: ButtonInteraction<'cached'>, memoire: Memoire, tableau?: Tableau): Promise<void> {
  await interaction.deferUpdate();
  delier(memoire, { serveur: interaction.guild.id, personne: interaction.user.id });
  await interaction.editReply({ embeds: [], ...proposer(interaction, memoire, tableau, "C'est délié : j'ai oublié votre compte GitHub.") });
}

const leSien = (carte: APIEmbed, content = ''): InteractionEditReplyOptions => ({
  content,
  embeds: [carte],
  components: [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('github:delier').setLabel('Délier mon compte').setStyle(ButtonStyle.Secondary),
    ),
  ],
});

const POURQUOI = [
  "Reliez votre compte GitHub : les membres du serveur sauront que c'est le vôtre, et pourront voir votre profil.",
  "Je lis seulement ce profil public. Je ne peux rien modifier sur GitHub, et je rends l'accès aussitôt.",
].join('\n');

/** Un lien à soi vers GitHub. La réponse se met à jour dès que le compte est relié. */
function proposer(
  interaction: ChatInputCommandInteraction<'cached'> | UserContextMenuCommandInteraction<'cached'> | ButtonInteraction<'cached'>,
  memoire: Memoire,
  tableau: Tableau | undefined,
  avant = POURQUOI,
): InteractionEditReplyOptions {
  const { guild, member, user } = interaction;
  const lien = tableau?.lienGithub({
    serveur: guild.id,
    personne: user.id,
    prevenir: async () => {
      const carte = await carteDe(member, memoire);
      if (carte) await interaction.editReply(leSien(carte, "C'est fait, votre compte GitHub est relié."));
    },
  });
  if (!tableau || !lien) return { content: `${avant === POURQUOI ? '' : `${avant}\n`}On ne peut pas relier de compte GitHub pour le moment.`, components: [] };
  return avecLien(tableau, lien, 'Relier mon GitHub', `${avant}\n-# Ce lien est à vous, ne le partagez pas. Il marche pendant 10 minutes.`);
}

/** Le profil public tel qu'il est en ce moment, ou au moins son adresse si GitHub ne répond pas. */
async function carteDe(membre: GuildMember, memoire: Memoire): Promise<APIEmbed | null> {
  const { id, guild } = membre;
  const connu = memoire.lire(guild.id).github[id];
  if (!connu) return null;
  const profil = await lireProfil(connu.id);
  const login = profil?.login ?? connu.nom;
  // Un compte qui a changé de nom laisse l'ancien libre : quelqu'un d'autre peut le prendre.
  if (login !== connu.nom) relier(memoire, { serveur: guild.id, personne: id }, { id: connu.id, nom: login });
  const nom = escapeMarkdown(login);
  const carte: APIEmbed = {
    color: ELDIA.couleur,
    author: { name: membre.displayName, icon_url: membre.displayAvatarURL() },
    title: nom,
    url: pageDe(login),
    thumbnail: { url: avatarDe(connu.id) },
  };
  if (!profil) return carte;
  const { name, bio, public_repos: depots, followers } = profil;
  return {
    ...carte,
    title: name ? couper(`${escapeMarkdown(name)} (${nom})`, 256) : nom,
    description: escapeMarkdown(bio ?? ''),
    footer: { text: `${compte(depots, 'dépôt')} public${depots > 1 ? 's' : ''} · ${compte(followers, 'abonné')}` },
  };
}
