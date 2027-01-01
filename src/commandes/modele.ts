/** /modele : installer le plan d'Eldia sur le serveur, ou en tirer un lien modèle Discord. */
import {
  ActionRowBuilder,
  type APIEmbed,
  ButtonBuilder,
  type ButtonInteraction,
  ButtonStyle,
  type ChatInputCommandInteraction,
  type Client,
  type InteractionEditReplyOptions,
  MessageFlags,
  OAuth2Scopes,
  PermissionFlagsBits as P,
  SlashCommandBuilder,
} from 'discord.js';
import { comparer, type Etat, installer, type Rapport } from '../installation.ts';
import type { Memoire } from '../memoire.ts';
import { ELDIA, PERMISSIONS_ROSE, type Visible } from '../modele.ts';
import { journaliser, role, salon } from '../serveur.ts';

export const definition = new SlashCommandBuilder()
  .setName('modele')
  .setDescription("Le plan du serveur d'Eldia")
  .setDefaultMemberPermissions(P.ManageGuild)
  .addSubcommand((s) =>
    s.setName('installer').setDescription('Créer les rôles et les salons qui manquent, après un aperçu'),
  )
  .addSubcommand((s) =>
    s.setName('lien').setDescription('Obtenir un lien pour créer un serveur identique, ou mettre ce lien à jour'),
  );

export async function executer(interaction: ChatInputCommandInteraction<'cached'>, memoire: Memoire): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (interaction.options.getSubcommand() === 'lien') await interaction.editReply(await lienModele(interaction));
  else await interaction.editReply(apercu(comparer(interaction.guild, memoire), interaction.client));
}

/** Le lien qui fait venir Rose sur un serveur avec les bonnes permissions. */
export function lienInvitation(client: Client<true>): string {
  return client.generateInvite({
    scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands],
    permissions: [...PERMISSIONS_ROSE],
  });
}

/* ------------------------------------------------------------------ Aperçu */

const VISIBLE: Record<Visible, string> = {
  tous: 'visible par tous',
  membres: 'pour les membres',
  equipe: "pour l'équipe",
};

function apercu(etat: Etat, client: Client<true>): InteractionEditReplyOptions {
  if (etat.permissionsManquantes) {
    return {
      content: `Il me manque des permissions sur ce serveur. Ouvrez [ce lien](<${lienInvitation(client)}>), choisissez le serveur et validez sans rien décocher, puis relancez la commande.`,
    };
  }

  const ligne = (nom: string, existe: boolean) => (existe ? `- ${nom} (déjà là)` : `- **${nom}**`);
  const aCreer =
    etat.roles.filter((r) => !r.existant).length +
    etat.categories.reduce((n, c) => n + (c.existant ? 0 : 1) + c.salons.filter((s) => !s.existant).length, 0);

  const embed: APIEmbed = {
    color: ELDIA.couleur,
    title: "Le plan du serveur d'Eldia",
    description: [
      aCreer
        ? 'Je vais créer ce qui est **en gras**. Je ne modifie et ne supprime rien de ce qui existe déjà.'
        : 'Tous les rôles et les salons du plan sont là. « Installer » remettra à jour le message des règles et les protections anti-spam.',
      etat.masques
        ? `\nCe serveur a ${etat.masques} salon${etat.masques > 1 ? 's' : ''} que je ne vois pas. Si l'un d'eux sert déjà à la même chose, vous aurez un doublon.`
        : '',
    ]
      .filter(Boolean)
      .join('\n'),
    fields: [
      { name: 'Rôles', value: etat.roles.map(({ plan, existant }) => ligne(plan.nom, !!existant)).join('\n') },
      ...etat.categories.map(({ plan, salons }) => ({
        name: `${plan.nom}, ${VISIBLE[plan.visible]}`,
        value: salons.map((s) => ligne(s.plan.vocal ? `${s.plan.nom} (vocal)` : `#${s.plan.nom}`, !!s.existant)).join('\n'),
        inline: true,
      })),
    ],
  };

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('modele:installer').setLabel('Installer').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('modele:annuler').setLabel('Annuler').setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

/* ------------------------------------------------------------ Installation */

const enCours = new Set<string>();

export async function annuler(interaction: ButtonInteraction<'cached'>): Promise<void> {
  await interaction.update({ content: "Rien n'a été changé.", embeds: [], components: [] });
}

export async function confirmer(interaction: ButtonInteraction<'cached'>, memoire: Memoire): Promise<void> {
  const { guild, user } = interaction;
  // Les droits ont pu changer depuis l'aperçu.
  if (!interaction.memberPermissions.has(P.ManageGuild)) {
    await interaction.update({ content: 'Il faut la permission « Gérer le serveur ».', embeds: [], components: [] });
    return;
  }
  if (enCours.has(guild.id)) {
    await interaction.reply({ content: 'Une installation est déjà en cours.', flags: MessageFlags.Ephemeral });
    return;
  }

  enCours.add(guild.id);
  try {
    await interaction.update({ content: 'Installation en cours, une minute au plus…', embeds: [], components: [] });
    const rapport = await installer(guild, memoire, user.username);
    await interaction.editReply({ content: bilan(rapport, interaction, memoire) });
    await journaliser(guild, memoire, {
      title: 'Plan installé',
      description: `Par ${user}. ${resume(rapport)}`,
    });
  } finally {
    enCours.delete(guild.id);
  }
}

function resume({ roles, categories, salons, protections }: Rapport): string {
  const faits = [
    roles && `${roles} rôle${roles > 1 ? 's' : ''}`,
    categories && `${categories} catégorie${categories > 1 ? 's' : ''}`,
    salons && `${salons} ${salons > 1 ? 'salons' : 'salon'}`,
    protections && `${protections} protection${protections > 1 ? 's' : ''} anti-spam`,
  ].filter(Boolean);
  return faits.length ? `Créé : ${faits.join(', ')}.` : 'Il ne manquait rien.';
}

function bilan(rapport: Rapport, interaction: ButtonInteraction<'cached'>, memoire: Memoire): string {
  const { guild } = interaction;
  const lignes = [resume(rapport)];
  if (rapport.arret) {
    lignes.push(rapport.arret, 'Corrigez ce point puis relancez `/modele installer` : je reprendrai là où je me suis arrêtée.');
    return lignes.join('\n');
  }
  lignes.push(...rapport.remarques);
  if (rapport.roles || rapport.salons) {
    const nomme = (cle: 'responsable' | 'moderation' | 'membre', nom: string) => role(guild, memoire, cle)?.toString() ?? nom;
    lignes.push(
      '',
      'Il vous reste à :',
      `1. donner ${nomme('responsable', 'Admin')} ou ${nomme('moderation', 'Modérateur')} aux personnes de l'équipe ;`,
      `2. demander aux membres déjà présents d'ouvrir ${salon(guild, memoire, 'regles') ?? 'le salon des règles'} et de cliquer sur « J'accepte ». Ils recevront ${nomme('membre', 'Membre')} et verront les nouveaux salons.`,
    );
  }
  return lignes.join('\n');
}

/* ------------------------------------------------------------- Lien modèle */

async function lienModele({ guild }: ChatInputCommandInteraction<'cached'>): Promise<string> {
  // Discord n'accepte qu'un modèle par serveur : s'il existe, on le met à jour.
  const existant = (await guild.fetchTemplates()).first();
  const modele = existant
    ? await existant.sync()
    : await guild.createTemplate(ELDIA.nom, 'Les rôles, les salons et les droits du serveur Eldia.');
  return [
    `${existant ? 'Le modèle est à jour' : 'Le modèle est prêt'} : ${modele.url}`,
    'Ce lien crée un nouveau serveur avec les mêmes rôles, salons et droits, sans les membres ni les messages.',
    'Toute personne qui l’a voit aussi le nom des salons privés.',
  ].join('\n');
}
