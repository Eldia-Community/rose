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
import { type CleSalon, MENUS, ROLES, type RolePlan } from './modele.ts';
import { completer } from './reglages.ts';
import { couper, donneDuPouvoir, ecrireEnPrive, role, salon, trouverRole } from './serveur.ts';

export async function accueillir(membre: GuildMember, memoire: Memoire): Promise<void> {
  const { guild: serveur, user } = membre;
  const { accueil } = memoire.lire(serveur.id).reglages;
  if (user.bot || !accueil.public) return;
  const arrivees = salon(serveur, memoire, 'arrivees');
  if (!arrivees) return;
  await arrivees.send({
    content: couper(completer(accueil.message, lieux(serveur, memoire, `${membre}`)), 2000),
    allowedMentions: { users: [membre.id] },
  });
}

/** Ce que l'équipe peut glisser dans les messages d'accueil : {membre}, {serveur} et quelques salons. */
function lieux(serveur: Guild, memoire: Memoire, membre: string): Record<string, string> {
  const lieu = (cle: CleSalon, nom: string) => salon(serveur, memoire, cle)?.toString() ?? nom;
  return {
    membre,
    serveur: escapeMarkdown(serveur.name),
    regles: lieu('regles', 'les règles'),
    general: lieu('general', 'le salon général'),
    entraide: lieu('entraide', 'le salon entraide'),
    realisations: lieu('realisations', 'le salon réalisations'),
    annonces: lieu('annonces', 'le salon annonces'),
  };
}

/* -------------------------------------------------------- Code de conduite */

/** `github` : chacun peut relier son compte, et Rose le dit aux nouveaux. */
export async function accepterRegles(interaction: ButtonInteraction<'cached'>, memoire: Memoire, github = false): Promise<void> {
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
  const enPrive = nouveau && (await bienvenue(member, memoire));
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
      github && nouveau ? 'Vous avez un compte GitHub ? Reliez-le avec `/github`.' : '',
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
async function bienvenue(membre: GuildMember, memoire: Memoire): Promise<boolean> {
  const { guild: serveur, displayName } = membre;
  const { accueil } = memoire.lire(serveur.id).reglages;
  if (!accueil.prive) return false;
  const texte = completer(accueil.messagePrive, lieux(serveur, memoire, escapeMarkdown(displayName)));
  return ecrireEnPrive(membre, couper(texte, 2000));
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
