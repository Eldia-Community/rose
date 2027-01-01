/** Les commandes de la vie du serveur : /aide, /roles, /projet, /annonce et « Signaler à l'équipe ». */
import {
  ActionRowBuilder,
  ApplicationCommandType,
  type Attachment,
  ButtonBuilder,
  type ButtonInteraction,
  ButtonStyle,
  type ChatInputCommandInteraction,
  ContextMenuCommandBuilder,
  LabelBuilder,
  type Message,
  type MessageContextMenuCommandInteraction,
  MessageFlags,
  ModalBuilder,
  type ModalSubmitInteraction,
  PermissionFlagsBits as P,
  SlashCommandBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
} from 'discord.js';
import { menusRoles } from '../accueil.ts';
import { aide } from '../aide.ts';
import type { Memoire } from '../memoire.ts';
import { ELDIA } from '../modele.ts';
import { couper, role, salon, siAbsent } from '../serveur.ts';

const Ephemeral = MessageFlags.Ephemeral;

/* -------------------------------------------------------- /aide et /roles */

export const definitionAide = new SlashCommandBuilder().setName('aide').setDescription('Voir ce que Rose sait faire');

export async function executerAide(interaction: ChatInputCommandInteraction<'cached'>, libre: boolean): Promise<void> {
  await interaction.reply({ embeds: [aide(interaction.memberPermissions, libre)], flags: Ephemeral });
}

export const definitionRoles = new SlashCommandBuilder().setName('roles').setDescription('Choisir vos domaines et vos langages');

export async function executerRoles(
  interaction: ChatInputCommandInteraction<'cached'>,
  memoire: Memoire,
): Promise<void> {
  const menus = menusRoles(interaction.guild, memoire, interaction.member.roles.cache);
  await interaction.reply({
    content: menus.length ? 'Choisissez vos domaines et vos langages :' : "Il n'y a pas encore de rôle à choisir sur ce serveur.",
    components: menus,
    flags: Ephemeral,
  });
}

/* ---------------------------------------------------------------- /projet */

export const definitionProjet = new SlashCommandBuilder()
  .setName('projet')
  .setDescription('Présenter un projet à la communauté')
  .addStringOption((o) => o.setName('nom').setDescription('Le nom du projet').setRequired(true).setMaxLength(80))
  .addStringOption((o) =>
    o.setName('description').setDescription("À quoi il sert, et pour qui").setRequired(true).setMaxLength(600),
  )
  .addStringOption((o) => o.setName('lien').setDescription('Le site ou le dépôt').setMaxLength(300))
  .addStringOption((o) =>
    o.setName('technologies').setDescription('Par exemple : React, TypeScript, Supabase').setMaxLength(150),
  )
  .addAttachmentOption((o) => o.setName('capture').setDescription('Une image du projet'));

const IMAGES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const IMAGE_MAX = 10 * 1024 * 1024;

export async function executerProjet(
  interaction: ChatInputCommandInteraction<'cached'>,
  memoire: Memoire,
): Promise<void> {
  const { guild, member, options } = interaction;
  const realisations = salon(guild, memoire, 'realisations');
  const nom = options.getString('nom', true);
  const lien = options.getString('lien');
  const technologies = options.getString('technologies');
  const capture = options.getAttachment('capture');
  const adresse = lien ? lireAdresse(lien) : undefined;

  const souci =
    (!realisations && "Le salon des réalisations n'existe pas encore. Un responsable peut le créer avec `/modele installer`.") ||
    (adresse === null && "Ce lien n'est pas valable. Exemple : https://monprojet.cd") ||
    (capture && refuserImage(capture));
  if (souci || !realisations) {
    await interaction.reply({ content: souci || '', flags: Ephemeral });
    return;
  }

  await interaction.deferReply({ flags: Ephemeral });
  const fichier = capture && `capture.${IMAGES[typeDe(capture)]}`;
  const message = await realisations.send({
    embeds: [
      {
        color: ELDIA.couleur,
        author: { name: member.displayName, icon_url: member.displayAvatarURL() },
        title: nom,
        url: adresse ?? undefined,
        description: options.getString('description', true),
        fields: technologies ? [{ name: 'Technologies', value: technologies }] : [],
        image: fichier ? { url: `attachment://${fichier}` } : undefined,
      },
    ],
    // L'image est recopiée : l'adresse donnée par la commande expire.
    files: fichier ? [{ attachment: capture.url, name: fichier }] : [],
  });
  await message
    .startThread({ name: nom, autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek })
    .catch((erreur: unknown) => console.error('Fil du projet :', erreur));

  await interaction.editReply({
    content: [
      `Votre projet est publié : ${message.url}`,
      `Pour qu'il figure aussi sur la page GitHub d'Eldia, [ouvrez une issue](<${ELDIA.page}/.github/issues/new/choose>).`,
    ].join('\n'),
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`projet:retirer:${message.id}`)
          .setLabel('Une erreur ? Le retirer')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  });
}

/** Le bouton est dans une réponse que seul l'auteur du projet voit. */
export async function retirerProjet(
  interaction: ButtonInteraction<'cached'>,
  memoire: Memoire,
  id: string,
): Promise<void> {
  await interaction.deferUpdate();
  const message = await salon(interaction.guild, memoire, 'realisations')
    ?.messages.fetch(id)
    .catch(siAbsent);
  // Un fil où d'autres ont déjà répondu reste en place.
  if (message?.thread && !message.thread.messageCount) await message.thread.delete();
  await message?.delete();
  await interaction.editReply({ content: 'Votre projet est retiré. Vous pouvez le publier à nouveau.', components: [] });
}

/** Accepte « monprojet.cd », refuse ce qui n'est pas une adresse web. */
export function lireAdresse(texte: string): string | null {
  const entier = /^[a-z][a-z0-9+.-]*:/i.test(texte.trim()) ? texte.trim() : `https://${texte.trim()}`;
  if (!URL.canParse(entier)) return null;
  const url = new URL(entier);
  return /^https?:$/.test(url.protocol) && url.hostname.includes('.') ? url.href : null;
}

function typeDe(capture: Attachment): string {
  return capture.contentType?.split(';')[0] ?? '';
}

function refuserImage(capture: Attachment): string | false {
  if (!IMAGES[typeDe(capture)]) return 'La capture doit être une image PNG, JPG, WebP ou GIF.';
  return capture.size > IMAGE_MAX && 'La capture est trop lourde : 10 Mo au plus.';
}

/* --------------------------------------------------------------- /annonce */

export const definitionAnnonce = new SlashCommandBuilder()
  .setName('annonce')
  .setDescription('Publier une annonce')
  .setDefaultMemberPermissions(P.ManageGuild)
  .addBooleanOption((o) => o.setName('notifier').setDescription('Envoyer une notification à tous les membres'));

export async function executerAnnonce(interaction: ChatInputCommandInteraction<'cached'>): Promise<void> {
  await interaction.showModal(
    new ModalBuilder()
      .setCustomId(`annonce:${interaction.options.getBoolean('notifier') ? 'notifier' : 'simple'}`)
      .setTitle('Nouvelle annonce')
      .addLabelComponents(
        new LabelBuilder()
          .setLabel('Titre')
          .setTextInputComponent(
            new TextInputBuilder().setCustomId('titre').setStyle(TextInputStyle.Short).setMaxLength(200),
          ),
        new LabelBuilder()
          .setLabel('Texte')
          .setDescription('Le gras, les listes et les liens de Discord marchent ici.')
          .setTextInputComponent(
            new TextInputBuilder().setCustomId('texte').setStyle(TextInputStyle.Paragraph).setMaxLength(4000),
          ),
      ),
  );
}

export async function publierAnnonce(
  interaction: ModalSubmitInteraction<'cached'>,
  memoire: Memoire,
  mode: string,
): Promise<void> {
  const { guild, member, fields } = interaction;
  await interaction.deferReply({ flags: Ephemeral });
  const annonces = salon(guild, memoire, 'annonces');
  if (!annonces) {
    await interaction.editReply("Le salon des annonces n'existe pas, ou je ne peux pas y écrire.");
    return;
  }
  const membre = mode === 'notifier' ? role(guild, memoire, 'membre') : undefined;
  const message = await annonces.send({
    content: membre?.toString(),
    allowedMentions: { roles: membre ? [membre.id] : [] },
    embeds: [
      {
        color: ELDIA.couleur,
        title: fields.getTextInputValue('titre'),
        description: fields.getTextInputValue('texte'),
        footer: { text: `Annonce de ${member.displayName}` },
      },
    ],
  });
  await interaction.editReply(`Votre annonce est publiée : ${message.url}`);
}

/* ------------------------------------------------------------- Signalement */

export const definitionSignaler = new ContextMenuCommandBuilder()
  .setName("Signaler à l'équipe")
  .setType(ApplicationCommandType.Message);

const UNE_HEURE = 60 * 60 * 1000;

/**
 * Le message tel qu'il était au moment du clic : son auteur peut le supprimer
 * ou le modifier pendant que la personne remplit le formulaire.
 */
const copies = new Map<string, { texte: string; auteur: string; date: number }>();

function copier(message: Message): { texte: string; auteur: string; date: number } {
  const joints = message.attachments.size;
  const texte = [couper(message.content, 2000), joints ? `(${joints} fichier${joints > 1 ? 's joints' : ' joint'})` : ''];
  return {
    texte: texte.filter(Boolean).join('\n') || '(message sans texte)',
    auteur: `${message.author} (${message.author.username})`,
    date: Date.now(),
  };
}

export async function ouvrirSignalement(interaction: MessageContextMenuCommandInteraction<'cached'>): Promise<void> {
  const { channelId, id } = interaction.targetMessage;
  for (const [cle, { date }] of copies) if (Date.now() - date > UNE_HEURE) copies.delete(cle);
  copies.set(`${interaction.user.id}:${id}`, copier(interaction.targetMessage));
  await interaction.showModal(
    new ModalBuilder()
      .setCustomId(`signaler:${channelId}:${id}`)
      .setTitle("Signaler à l'équipe")
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          "L'équipe verra ce message et votre nom. Elle ne partagera pas votre nom sans votre accord.",
        ),
      )
      .addLabelComponents(
        new LabelBuilder()
          .setLabel('Que se passe-t-il ?')
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId('raison')
              .setStyle(TextInputStyle.Paragraph)
              .setMaxLength(1000)
              .setRequired(false),
          ),
      ),
  );
}

export async function envoyerSignalement(
  interaction: ModalSubmitInteraction<'cached'>,
  memoire: Memoire,
  salonId: string,
  messageId: string,
): Promise<void> {
  const { guild, user } = interaction;
  await interaction.deferReply({ flags: Ephemeral });
  const moderation = salon(guild, memoire, 'moderation');
  if (!moderation) {
    await interaction.editReply("Je n'ai pas de salon privé pour prévenir l'équipe. Écrivez à un responsable en privé.");
    return;
  }

  let copie = copies.get(`${user.id}:${messageId}`);
  if (!copie) {
    const origine = guild.channels.cache.get(salonId);
    const message = origine?.isTextBased() ? await origine.messages.fetch(messageId).catch(() => null) : null;
    copie = message ? copier(message) : undefined;
  }
  const equipe = role(guild, memoire, 'moderation');
  const raison = interaction.fields.getTextInputValue('raison');
  await moderation.send({
    content: equipe?.toString(),
    allowedMentions: { roles: equipe ? [equipe.id] : [] },
    embeds: [
      {
        color: 0xc0392b,
        title: 'Signalement',
        description:
          copie?.texte ?? 'Je ne peux pas lire ce message : il est supprimé ou dans un salon fermé pour moi.',
        fields: [
          ...(raison ? [{ name: 'Explication', value: raison }] : []),
          ...(copie ? [{ name: 'Écrit par', value: copie.auteur, inline: true }] : []),
          { name: 'Signalé par', value: `${user} (nom à garder dans l'équipe)`, inline: true },
          { name: 'Message', value: `https://discord.com/channels/${guild.id}/${salonId}/${messageId}` },
        ],
        timestamp: new Date().toISOString(),
      },
    ],
  });
  await interaction.editReply("Merci, l'équipe est prévenue.");
}
