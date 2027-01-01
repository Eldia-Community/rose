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
  await interaction.reply(
    tableau.local
      ? // Discord refuse un bouton vers une adresse locale.
        { content: `${consigne}\nIl ne s'ouvre que sur l'ordinateur qui me fait tourner.\n${lien}`, flags: MessageFlags.Ephemeral }
      : {
          content: consigne,
          components: [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder().setLabel('Ouvrir le tableau de bord').setStyle(ButtonStyle.Link).setURL(lien),
            ),
          ],
          flags: MessageFlags.Ephemeral,
        },
  );
}
