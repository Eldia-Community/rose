/** L'arrivée d'un membre : bienvenue, code de conduite, choix des domaines et des langages. */
import {
  ActionRowBuilder,
  type ButtonInteraction,
  escapeMarkdown,
  type Guild,
  type GuildMember,
  GuildMemberFlags,
  MessageFlags,
  type Role,
  StringSelectMenuBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { Memoire } from './memoire.ts';
import { MENUS, ROLES, type RolePlan } from './modele.ts';
import { donneDuPouvoir, ecrireEnPrive, role, salon, trouverRole } from './serveur.ts';

export async function accueillir(membre: GuildMember, memoire: Memoire): Promise<void> {
  if (membre.user.bot) return;
  const arrivees = salon(membre.guild, memoire, 'arrivees');
  if (!arrivees) return;
  const regles = salon(membre.guild, memoire, 'regles');
  await arrivees.send({
    content: regles
      ? `Bienvenue ${membre} ! Lisez ${regles} et acceptez le code de conduite : les autres salons s'ouvriront.`
      : `Bienvenue ${membre} !`,
    allowedMentions: { users: [membre.id] },
  });
}

/* -------------------------------------------------------- Code de conduite */

export async function accepterRegles(interaction: ButtonInteraction<'cached'>, memoire: Memoire): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { guild, member } = interaction;
  const membre = role(guild, memoire, 'membre');
  if (!membre || donneDuPouvoir(membre)) {
    await interaction.editReply(
      membre
        ? `Le rôle ${membre} donne des droits de gestion, je ne le distribue pas. Prévenez un responsable.`
        : "Le rôle Membre n'existe plus. Prévenez un responsable.",
    );
    return;
  }

  const nouveau = !member.roles.cache.has(membre.id);
  if (nouveau) await member.roles.add(membre, 'Code de conduite accepté');
  const enPrive = nouveau && (await ecrireEnPrive(member, bienvenue(member, memoire)));
  const general = salon(guild, memoire, 'general');
  const menus = menusRoles(guild, memoire, member.roles.cache);
  // Les questions d'accueil de Discord laissent à la personne une liste de salons réduite.
  const reduite = member.flags.any([GuildMemberFlags.StartedOnboarding, GuildMemberFlags.CompletedOnboarding]);
  await interaction.editReply({
    content: [
      nouveau ? "C'est noté, bienvenue chez Eldia ! Les salons sont ouverts." : 'Vous avez déjà accepté le code de conduite.',
      reduite ? 'Il vous en manque dans la liste ? Cliquez sur le nom du serveur, puis sur « Montrer tous les salons ».' : '',
      general && nouveau ? `Présentez-vous dans ${general} si vous le voulez.` : '',
      enPrive ? 'Je vous ai aussi écrit en privé.' : '',
      menus.length ? 'Choisissez vos domaines et vos langages, vous pourrez les changer avec `/roles` :' : '',
    ]
      .filter(Boolean)
      .join('\n'),
    components: menus,
  });
}

/**
 * Le message privé de bienvenue. Discord interdit aux bots d'écrire à quelqu'un
 * sans son accord : il est annoncé au-dessus du bouton « J'accepte », et ne part
 * qu'après ce clic.
 */
function bienvenue({ guild, displayName }: GuildMember, memoire: Memoire): string {
  const lieu = (cle: 'general' | 'entraide', nom: string) => salon(guild, memoire, cle)?.toString() ?? nom;
  return [
    `Bienvenue chez ${escapeMarkdown(guild.name)}, ${escapeMarkdown(displayName)} ! C'est moi, Rose, le bot du serveur.`,
    '',
    'Pour bien commencer :',
    `- dites bonjour dans ${lieu('general', 'le salon général')} ;`,
    `- un blocage dans votre code ? Il y a du monde dans ${lieu('entraide', 'le salon entraide')} ;`,
    '- montrez ce que vous construisez avec `/projet`, dans un salon du serveur.',
    '',
    'Et pour causer, répondez-moi ici : pas besoin de dire mon nom.',
  ].join('\n');
}

/* ------------------------------------------------- Domaines et langages */

/** Les rôles d'un menu que Rose peut vraiment donner. */
function proposes(serveur: Guild, memoire: Memoire, menu: string): { plan: RolePlan; role: Role }[] {
  return ROLES.filter((plan: RolePlan) => plan.menu === menu).flatMap((plan: RolePlan) => {
    const trouve = trouverRole(serveur, memoire, plan);
    return trouve?.editable && !donneDuPouvoir(trouve) ? [{ plan, role: trouve }] : [];
  });
}

/** Un menu par famille de rôles, avec ceux que la personne porte déjà cochés. */
export function menusRoles(
  serveur: Guild,
  memoire: Memoire,
  portes: { has(id: string): boolean },
): ActionRowBuilder<StringSelectMenuBuilder>[] {
  return MENUS.flatMap(({ cle, titre }) => {
    const choix = proposes(serveur, memoire, cle);
    if (!choix.length) return [];
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`roles:${cle}`)
        .setPlaceholder(titre)
        .setMinValues(0)
        .setMaxValues(choix.length)
        .addOptions(
          choix.map(({ plan, role }) => ({
            label: plan.nom,
            value: plan.cle,
            default: portes.has(role.id),
            ...(plan.detail ? { description: plan.detail } : {}),
          })),
        ),
    );
  });
}

export async function choisirRoles(
  interaction: StringSelectMenuInteraction<'cached'>,
  memoire: Memoire,
  menu: string,
): Promise<void> {
  await interaction.deferUpdate();
  const { guild, member, values } = interaction;
  // Discord annonce un changement de rôle un peu après l'avoir fait : on tient le compte ici.
  const portes = new Set(member.roles.cache.keys());
  for (const { plan, role } of proposes(guild, memoire, menu)) {
    const voulu = values.includes(plan.cle);
    if (voulu === portes.has(role.id)) continue;
    if (voulu) {
      await member.roles.add(role, 'Choisi avec /roles');
      portes.add(role.id);
    } else {
      await member.roles.remove(role, 'Retiré avec /roles');
      portes.delete(role.id);
    }
  }
  const lignes = MENUS.flatMap(({ cle, titre }) => {
    const pris = proposes(guild, memoire, cle).filter(({ role }) => portes.has(role.id));
    return pris.length ? `${titre} : ${pris.map(({ role }) => role).join(', ')}.` : [];
  });
  await interaction.editReply({
    content: lignes.join('\n') || "Vous n'avez choisi aucun rôle.",
    components: menusRoles(guild, memoire, portes),
  });
}
