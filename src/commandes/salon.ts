/** /salon : fermer, rouvrir ou ralentir le salon où l'on se trouve. */
import {
  ChannelType,
  type ChatInputCommandInteraction,
  MessageFlags,
  PermissionFlagsBits as P,
  SlashCommandBuilder,
} from 'discord.js';
import type { Memoire } from '../memoire.ts';
import { fermer, ralentir, rouvrir } from '../salons.ts';
import { Refus } from '../sanctions.ts';
import { duree } from '../serveur.ts';

export const ATTENTES = [0, 5, 10, 30, 60, 300, 900, 3600] as const;

export const definition = new SlashCommandBuilder()
  .setName('salon')
  .setDescription('Fermer, rouvrir ou ralentir ce salon')
  .setDefaultMemberPermissions(P.ManageChannels)
  .addSubcommand((s) =>
    s
      .setName('fermer')
      .setDescription("Laisser lire ce salon, mais seule l'équipe y écrit")
      .addStringOption((o) => o.setName('raison').setDescription('Affichée dans le salon').setMaxLength(400)),
  )
  .addSubcommand((s) => s.setName('rouvrir').setDescription('Laisser à nouveau les membres écrire ici'))
  .addSubcommand((s) =>
    s
      .setName('ralentir')
      .setDescription('Faire attendre chaque membre entre deux messages')
      .addIntegerOption((o) =>
        o
          .setName('attente')
          .setDescription('Combien de temps')
          .setRequired(true)
          .addChoices(ATTENTES.map((value) => ({ name: value ? duree(value) : 'Aucune attente', value }))),
      ),
  );

export async function executer(interaction: ChatInputCommandInteraction<'cached'>, memoire: Memoire): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { channel: lieu, member: auteur, options } = interaction;
  if (lieu?.type !== ChannelType.GuildText && lieu?.type !== ChannelType.GuildAnnouncement) {
    await interaction.editReply('Cette commande marche dans un salon de texte, pas dans un fil ni un salon vocal.');
    return;
  }
  try {
    switch (options.getSubcommand()) {
      case 'fermer':
        await fermer(lieu, memoire, auteur, options.getString('raison') ?? '');
        await interaction.editReply('Le salon est fermé. `/salon rouvrir` le remettra comme il était.');
        return;
      case 'rouvrir':
        await rouvrir(lieu, memoire, auteur);
        await interaction.editReply('Le salon est rouvert.');
        return;
      default: {
        const attente = options.getInteger('attente', true);
        await ralentir(lieu, memoire, auteur, attente);
        await interaction.editReply(
          attente ? `Chacun attend maintenant ${duree(attente)} entre deux messages.` : "Il n'y a plus d'attente entre deux messages.",
        );
      }
    }
  } catch (erreur) {
    if (!(erreur instanceof Refus)) throw erreur;
    await interaction.editReply(erreur.message);
  }
}
