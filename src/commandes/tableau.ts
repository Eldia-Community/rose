/** /tableau : un lien personnel vers le tableau de bord, pour l'équipe. */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type ChatInputCommandInteraction,
  MessageFlags,
  PermissionFlagsBits as P,
  SlashCommandBuilder,
} from 'discord.js';
import type { Tableau } from '../web/tableau.ts';

export const definition = new SlashCommandBuilder()
  .setName('tableau')
  .setDescription('Ouvrir le tableau de bord de Rose')
  .setDefaultMemberPermissions(P.ModerateMembers);

export async function executer(interaction: ChatInputCommandInteraction<'cached'>, tableau?: Tableau): Promise<void> {
  if (!tableau?.ouvert) {
    await interaction.reply({ content: 'Le tableau de bord est éteint pour le moment.', flags: MessageFlags.Ephemeral });
    return;
  }
  const lien = tableau.lien({ serveur: interaction.guild.id, personne: interaction.user.id });
  const consigne = 'Ce lien est à vous : il marche une seule fois, pendant 5 minutes. Ne le partagez pas.';
  await interaction.reply({ ...avecLien(tableau, lien, 'Ouvrir le tableau de bord', consigne), flags: MessageFlags.Ephemeral });
}

/** Un texte, et un lien personnel vers les pages de Rose. */
export function avecLien(tableau: Tableau, lien: string, nom: string, texte: string) {
  // Discord refuse un bouton vers une adresse locale.
  if (tableau.local) {
    return { content: `${texte}\nIl ne s'ouvre que sur l'ordinateur qui me fait tourner.\n${lien}`, components: [] };
  }
  const bouton = new ButtonBuilder().setLabel(nom).setStyle(ButtonStyle.Link).setURL(lien);
  return { content: texte, components: [new ActionRowBuilder<ButtonBuilder>().addComponents(bouton)] };
}
