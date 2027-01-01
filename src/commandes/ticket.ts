/** /ticket : un échange privé entre une personne et l'équipe, dans un fil que les autres ne voient pas. */
import {
  ActionRowBuilder,
  ButtonBuilder,
  type ButtonInteraction,
  ButtonStyle,
  ChannelType,
  type ChatInputCommandInteraction,
  type Message,
  MessageFlags,
  PermissionFlagsBits as P,
  SlashCommandBuilder,
  ThreadAutoArchiveDuration,
} from 'discord.js';
import type { Memoire } from '../memoire.ts';
import { ELDIA } from '../modele.ts';
import { alerter, couper, journaliser, salon, siAbsent } from '../serveur.ts';

export const definition = new SlashCommandBuilder()
  .setName('ticket')
  .setDescription("Parler en privé avec l'équipe")
  .addStringOption((o) =>
    o.setName('sujet').setDescription("En une phrase, ce qui vous amène").setRequired(true).setMaxLength(400),
  );

export async function executer(interaction: ChatInputCommandInteraction<'cached'>, memoire: Memoire): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { guild: serveur, member: membre, options } = interaction;
  const sujet = options.getString('sujet', true);
  const lieu = salon(serveur, memoire, 'entraide');
  // Un fil privé vit dans un salon, et la personne doit voir ce salon.
  if (lieu?.type !== ChannelType.GuildText || !lieu.permissionsFor(membre).has([P.ViewChannel, P.SendMessagesInThreads])) {
    const regles = salon(serveur, memoire, 'regles');
    await interaction.editReply(
      `Acceptez d'abord le code de conduite${regles ? ` dans ${regles}` : ''}. Si c'est urgent, écrivez en privé à un responsable.`,
    );
    return;
  }

  const deja = memoire.lire(serveur.id).tickets[membre.id];
  const ouvert = deja ? await serveur.channels.fetch(deja).catch(siAbsent) : null;
  if (ouvert?.isThread() && !ouvert.archived) {
    await interaction.editReply(`Votre échange est déjà ouvert : ${ouvert}`);
    return;
  }

  const fil = await lieu.threads.create({
    name: couper(`Ticket de ${membre.displayName}`, 100),
    type: ChannelType.PrivateThread,
    invitable: false,
    autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    reason: `Ticket de ${membre.user.username}`,
  });
  memoire.modifier(serveur.id, (d) => (d.tickets[membre.id] = fil.id));
  await fil.members.add(membre.id);
  await fil.send({
    content: `${membre}, l'équipe est prévenue et vous répond ici. Elle seule voit cet échange.`,
    allowedMentions: { users: [membre.id] },
    embeds: [{ color: ELDIA.couleur, title: 'Votre demande', description: sujet }],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('ticket:clore').setLabel("Clore l'échange").setStyle(ButtonStyle.Secondary),
      ),
    ],
  });
  await alerter(serveur, memoire, {
    embeds: [
      {
        color: ELDIA.couleur,
        title: 'Nouveau ticket',
        description: sujet,
        fields: [
          { name: 'De', value: `${membre} (${membre.user.username})`, inline: true },
          { name: 'Répondre', value: `${fil}`, inline: true },
        ],
        timestamp: new Date().toISOString(),
      },
    ],
  });
  await interaction.editReply(`Votre échange avec l'équipe est ouvert : ${fil}`);
}

export async function clore(interaction: ButtonInteraction<'cached'>, memoire: Memoire): Promise<void> {
  const { guild: serveur, channel: fil, member: membre } = interaction;
  if (!fil?.isThread()) return;
  const personne = Object.entries(memoire.lire(serveur.id).tickets).find(([, id]) => id === fil.id)?.[0];
  if (membre.id !== personne && !interaction.memberPermissions.has(P.ManageThreads)) {
    await interaction.reply({
      content: "Seules la personne qui l'a ouvert et l'équipe peuvent clore cet échange.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await interaction.update({ components: [] });
  await fil.send(`Échange clos par ${membre}. Pour en ouvrir un autre : \`/ticket\`.`);
  if (personne) memoire.modifier(serveur.id, (d) => void delete d.tickets[personne]);
  await fil.edit({ locked: true, archived: true, reason: `Clos par ${membre.user.username}` });
  await journaliser(serveur, memoire, {
    title: 'Ticket clos',
    fields: [
      { name: 'Échange', value: `${fil}`, inline: true },
      { name: 'Par', value: `${membre}`, inline: true },
    ],
  });
}

/** Un échange avec l'équipe : Rose n'y cause pas, et rien n'en part chez Google. */
export function estTicket({ channel, client }: Message): boolean {
  return channel.type === ChannelType.PrivateThread && channel.ownerId === client.user.id;
}
