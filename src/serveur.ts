/** Retrouver sur un serveur les rôles et les salons du plan, et écrire dans le journal. */
import {
  type APIEmbed,
  type BaseMessageOptions,
  ChannelFlags,
  ChannelType,
  DiscordAPIError,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  type NewsChannel,
  PermissionFlagsBits as P,
  type Role,
  type TextChannel,
  type User,
} from 'discord.js';
import type { Memoire } from './memoire.ts';
import {
  CATEGORIES,
  type CategoriePlan,
  type CleRole,
  type CleSalon,
  ELDIA,
  ROLES,
  type RolePlan,
  type SalonPlan,
} from './modele.ts';

export type SalonTexte = TextChannel | NewsChannel;

const SALONS_EQUIPE: readonly string[] = CATEGORIES.filter((c: CategoriePlan) => c.visible === 'equipe').flatMap(
  (c: CategoriePlan) => c.salons.map((s) => s.cle),
);

/** « 📢・Annonces » et « annonces » désignent le même salon. */
export function normaliser(nom: string): string {
  return nom
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Depuis novembre 2026, Discord cache le nom des salons que le bot ne voit pas. */
export function estMasque(salon: GuildBasedChannel): boolean {
  return !salon.isThread() && salon.flags.has(ChannelFlags.ChannelObfuscated);
}

/** Cherche d'abord l'identifiant retenu, pour suivre un rôle renommé, puis le nom. */
export function trouverRole(serveur: Guild, memoire: Memoire, plan: RolePlan): Role | undefined {
  const retenu = memoire.lire(serveur.id).roles[plan.cle];
  return (
    (retenu ? serveur.roles.cache.get(retenu) : undefined) ??
    serveur.roles.cache.find((role) => !role.managed && normaliser(role.name) === normaliser(plan.nom))
  );
}

/** Un salon que ni les visiteurs ni les membres ne voient. */
export function estReserve(serveur: Guild, memoire: Memoire, salon: GuildBasedChannel): boolean {
  const membre = role(serveur, memoire, 'membre');
  return [serveur.roles.everyone, membre].every((r) => !r || !salon.permissionsFor(r).has(P.ViewChannel));
}

export function trouverSalon(
  serveur: Guild,
  memoire: Memoire,
  plan: SalonPlan | CategoriePlan,
): GuildBasedChannel | undefined {
  const types: ChannelType[] =
    'salons' in plan
      ? [ChannelType.GuildCategory]
      : plan.vocal
        ? [ChannelType.GuildVoice]
        : [ChannelType.GuildText, ChannelType.GuildAnnouncement];
  // Une catégorie et un salon peuvent porter la même clé.
  const retenu = memoire.lire(serveur.id).salons[cleSalon(plan)];
  const connu = retenu ? serveur.channels.cache.get(retenu) : undefined;
  if (connu && types.includes(connu.type)) return connu;
  return serveur.channels.cache.find(
    (salon) =>
      types.includes(salon.type) &&
      !estMasque(salon) &&
      normaliser(salon.name) === normaliser(plan.nom) &&
      // Un « journal » public ne convient pas : Rose y afficherait les sanctions.
      (!SALONS_EQUIPE.includes(plan.cle) || 'salons' in plan || estReserve(serveur, memoire, salon)),
  );
}

export function cleSalon(plan: SalonPlan | CategoriePlan): string {
  return 'salons' in plan ? `categorie:${plan.cle}` : plan.cle;
}

const POUVOIRS = [
  P.Administrator,
  P.ManageGuild,
  P.ManageRoles,
  P.ManageChannels,
  P.ManageWebhooks,
  P.ManageMessages,
  P.ManageThreads,
  P.ManageNicknames,
  P.ManageGuildExpressions,
  P.ManageEvents,
  P.KickMembers,
  P.BanMembers,
  P.ModerateMembers,
  P.MuteMembers,
  P.DeafenMembers,
  P.MoveMembers,
  P.MentionEveryone,
  P.ViewAuditLog,
];

/**
 * Un rôle « Design » ou « Membre » a pu exister avant Rose, avec des droits de
 * gestion. Le laisser en libre-service donnerait ces droits à n'importe qui.
 */
export function donneDuPouvoir(role: Role): boolean {
  return role.permissions.any(POUVOIRS);
}

export function role(serveur: Guild, memoire: Memoire, cle: CleRole): Role | undefined {
  const plan = ROLES.find((r) => r.cle === cle);
  return plan && trouverRole(serveur, memoire, plan);
}

/** Le salon du plan, s'il existe, si Rose peut y écrire et s'il est resté privé quand il doit l'être. */
export function salon(serveur: Guild, memoire: Memoire, cle: CleSalon): SalonTexte | undefined {
  const plans: readonly SalonPlan[] = CATEGORIES.flatMap((c: CategoriePlan) => c.salons);
  const plan = plans.find((s) => s.cle === cle);
  const trouve = plan && trouverSalon(serveur, memoire, plan);
  if (trouve?.type !== ChannelType.GuildText && trouve?.type !== ChannelType.GuildAnnouncement) return undefined;
  if (SALONS_EQUIPE.includes(cle) && !estReserve(serveur, memoire, trouve)) return undefined;
  const moi = serveur.members.me;
  return moi && trouve.permissionsFor(moi).has([P.ViewChannel, P.SendMessages, P.EmbedLinks]) ? trouve : undefined;
}

/** Note une action dans le salon « journal ». Ne fait rien s'il n'existe pas. */
export async function journaliser(serveur: Guild, memoire: Memoire, entree: APIEmbed): Promise<void> {
  const journal = salon(serveur, memoire, 'journal');
  if (!journal) return;
  try {
    await journal.send({ embeds: [{ color: ELDIA.couleur, timestamp: new Date().toISOString(), ...entree }] });
  } catch (erreur) {
    // L'action est déjà faite : un journal en panne ne doit pas la faire passer pour ratée.
    console.error('Journal :', erreur);
  }
}

/** Prévient l'équipe dans son salon, avec une notification. Renvoie false si ce salon n'existe pas. */
export async function alerter(
  serveur: Guild,
  memoire: Memoire,
  message: Pick<BaseMessageOptions, 'embeds' | 'components'>,
): Promise<boolean> {
  const moderation = salon(serveur, memoire, 'moderation');
  if (!moderation) return false;
  const equipe = role(serveur, memoire, 'moderation');
  await moderation.send({
    ...message,
    content: equipe?.toString(),
    allowedMentions: { roles: equipe ? [equipe.id] : [] },
  });
  return true;
}

/** Pour un `.catch` : ce qui a été supprimé vaut null. Une panne, elle, reste une erreur. */
export function siAbsent(erreur: unknown): null {
  // 10003 : salon inconnu. 10007 : membre inconnu. 10008 : message inconnu. 10013 : compte inconnu. 10026 : bannissement inconnu.
  if (erreur instanceof DiscordAPIError && [10003, 10007, 10008, 10013, 10026].includes(Number(erreur.code))) return null;
  throw erreur;
}

/** Renvoie false si la personne n'accepte pas les messages privés. */
export async function ecrireEnPrive(personne: GuildMember | User, texte: string): Promise<boolean> {
  return personne.send(texte).then(
    () => true,
    () => false,
  );
}

/** Coupe un texte trop long pour Discord. */
export function couper(texte: string, longueur: number): string {
  return texte.length <= longueur ? texte : `${texte.slice(0, longueur - 1)}…`;
}

/** « 1 heure », « 10 minutes », « 2 jours ». */
export function duree(secondes: number): string {
  for (const [taille, nom] of [
    [86400, 'jour'],
    [3600, 'heure'],
    [60, 'minute'],
  ] as const) {
    if (secondes >= taille && secondes % taille === 0) return compte(secondes / taille, nom);
  }
  return compte(secondes, 'seconde');
}

/** « 1 message », « 3 messages ». */
export const compte = (nombre: number, nom: string) => `${nombre} ${nom}${nombre > 1 ? 's' : ''}`;

/** Dit en clair pourquoi Discord a refusé. */
export function expliquer(erreur: unknown): string {
  if (erreur instanceof DiscordAPIError) {
    switch (erreur.code) {
      case 50013:
        return "il me manque une permission, ou mon rôle est placé trop bas dans la liste des rôles";
      case 50001:
        return "je n'ai pas accès à ce salon";
      case 60003:
        return 'ce serveur exige la double authentification : la personne qui possède le bot doit l’activer sur son compte Discord';
      case 30005:
        return 'le serveur a atteint le nombre maximum de rôles';
      case 30013:
        return 'le serveur a atteint le nombre maximum de salons';
      default:
        return `Discord a répondu « ${erreur.message} » (code ${erreur.code})`;
    }
  }
  return erreur instanceof Error ? erreur.message : String(erreur);
}
