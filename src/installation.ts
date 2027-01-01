/** Comparer le plan d'Eldia au serveur, puis créer ce qui manque. Rien n'est modifié ni supprimé. */
import {
  ActionRowBuilder,
  type APIEmbed,
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleTriggerType,
  ButtonBuilder,
  ButtonStyle,
  type CategoryChannel,
  ChannelType,
  type Guild,
  type GuildBasedChannel,
  type Message,
  type OverwriteData,
  OverwriteType,
  PermissionFlagsBits as P,
  type Role,
} from 'discord.js';
import type { Memoire } from './memoire.ts';
import {
  CATEGORIES,
  type CategoriePlan,
  ELDIA,
  PERMISSIONS_ROSE,
  PROTECTIONS,
  type ProtectionPlan,
  REGLES,
  ROLES,
  type RolePlan,
  type SalonPlan,
} from './modele.ts';
import {
  cleSalon,
  donneDuPouvoir,
  estMasque,
  expliquer,
  role,
  salon,
  type SalonTexte,
  siAbsent,
  trouverRole,
  trouverSalon,
} from './serveur.ts';

/* ------------------------------------------------------------- Comparaison */

export interface Etat {
  roles: { plan: RolePlan; existant?: Role }[];
  categories: {
    plan: CategoriePlan;
    existant?: GuildBasedChannel;
    salons: { plan: SalonPlan; existant?: GuildBasedChannel }[];
  }[];
  /** Salons dont Rose ne voit pas le nom : un doublon y est possible. */
  masques: number;
  permissionsManquantes: boolean;
}

export function comparer(serveur: Guild, memoire: Memoire): Etat {
  const plans: readonly CategoriePlan[] = CATEGORIES;
  return {
    roles: ROLES.map((plan: RolePlan) => ({ plan, existant: trouverRole(serveur, memoire, plan) })),
    categories: plans.map((plan) => ({
      plan,
      existant: trouverSalon(serveur, memoire, plan),
      salons: plan.salons.map((s) => ({ plan: s, existant: trouverSalon(serveur, memoire, s) })),
    })),
    masques: serveur.channels.cache.filter((s) => s.type !== ChannelType.GuildCategory && estMasque(s)).size,
    permissionsManquantes: !serveur.members.me?.permissions.has([...PERMISSIONS_ROSE]),
  };
}

/* ------------------------------------------------------------------ Droits */

export interface Acteurs {
  tous: string;
  membre: string;
  moderation: string;
  responsable: string;
  rose: string;
}

const ECRIRE = [P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.CreatePrivateThreads];

/** Les droits d'une catégorie, ou d'un de ses salons. */
export function droits(categorie: CategoriePlan, salonPlan: SalonPlan | null, qui: Acteurs): OverwriteData[] {
  const tous = { allow: [] as bigint[], deny: [] as bigint[] };
  const membre = { allow: [] as bigint[], deny: [] as bigint[] };
  const equipe = { allow: [P.ViewChannel] as bigint[], deny: [] as bigint[] };

  if (categorie.visible === 'tous') tous.allow.push(P.ViewChannel, P.ReadMessageHistory);
  else tous.deny.push(P.ViewChannel);
  if (categorie.visible === 'membres') membre.allow.push(P.ViewChannel);

  if (salonPlan?.ecriture) {
    const repondre = salonPlan.ecriture === 'fils';
    tous.deny.push(...ECRIRE.filter((droit) => !repondre || droit !== P.SendMessagesInThreads));
    if (repondre) membre.allow.push(P.SendMessagesInThreads);
    equipe.allow.push(...ECRIRE);
  }

  const roles = [
    { id: qui.tous, ...tous },
    { id: qui.membre, ...membre },
    { id: qui.moderation, ...equipe },
    { id: qui.responsable, ...equipe },
  ];
  return [
    ...roles.filter((r) => r.allow.length || r.deny.length).map((r) => ({ ...r, type: OverwriteType.Role })),
    // Sans cette ligne, Rose perdrait l'accès aux salons qu'elle vient de fermer.
    {
      id: qui.rose,
      type: OverwriteType.Member,
      allow: [P.ViewChannel, P.ReadMessageHistory, P.EmbedLinks, P.AttachFiles, ...ECRIRE],
    },
  ];
}

/* ------------------------------------------------------------- Installation */

export interface Rapport {
  roles: number;
  categories: number;
  salons: number;
  protections: number;
  /** Ce qui n'a pas marché, sans empêcher le reste. */
  remarques: string[];
  /** Ce qui a arrêté l'installation. La relancer reprend où elle en était. */
  arret?: string;
}

export async function installer(serveur: Guild, memoire: Memoire, par: string): Promise<Rapport> {
  const rapport: Rapport = { roles: 0, categories: 0, salons: 0, protections: 0, remarques: [] };
  const raison = `Plan Eldia, demandé par ${par}`;
  const etat = comparer(serveur, memoire);
  let etape = '';

  try {
    for (const { plan, existant } of etat.roles) {
      etape = `le rôle « ${plan.nom} »`;
      const resultat =
        existant ??
        (await serveur.roles.create({
          name: plan.nom,
          colors: { primaryColor: plan.couleur ?? 0 },
          hoist: plan.separe ?? false,
          // Toujours préciser : sans cela, Discord copie les droits de @everyone.
          permissions: [...(plan.permissions ?? [])],
          reason: raison,
        }));
      if (!existant) rapport.roles++;
      memoire.modifier(serveur.id, (d) => (d.roles[plan.cle] = resultat.id));
    }

    const qui: Acteurs = {
      tous: serveur.roles.everyone.id,
      membre: memoire.lire(serveur.id).roles.membre!,
      moderation: memoire.lire(serveur.id).roles.moderation!,
      responsable: memoire.lire(serveur.id).roles.responsable!,
      rose: serveur.client.user.id,
    };

    for (const { plan, existant, salons } of etat.categories) {
      etape = `la catégorie « ${plan.nom} »`;
      const categorie = (existant ??
        (await serveur.channels.create({
          name: plan.nom,
          type: ChannelType.GuildCategory,
          permissionOverwrites: droits(plan, null, qui),
          reason: raison,
        }))) as CategoryChannel;
      if (!existant) rapport.categories++;
      memoire.modifier(serveur.id, (d) => (d.salons[cleSalon(plan)] = categorie.id));

      for (const { plan: salonPlan, existant: dejaLa } of salons) {
        etape = `le salon « ${salonPlan.nom} »`;
        const resultat =
          dejaLa ??
          (await serveur.channels.create({
            name: salonPlan.nom,
            type: salonPlan.vocal ? ChannelType.GuildVoice : ChannelType.GuildText,
            topic: salonPlan.sujet,
            parent: categorie.id,
            permissionOverwrites: droits(plan, salonPlan, qui),
            reason: raison,
          }));
        if (!dejaLa) rapport.salons++;
        memoire.modifier(serveur.id, (d) => (d.salons[salonPlan.cle] = resultat.id));
      }
    }
  } catch (erreur) {
    rapport.arret = `Je me suis arrêtée sur ${etape} : ${expliquer(erreur)}.`;
    return rapport;
  }

  await proteger(serveur, memoire, rapport, raison);
  await publierRegles(serveur, memoire, rapport);
  rapport.remarques.push(...verifierRoles(serveur, memoire));
  return rapport;
}

/** Les rôles qui existaient avant Rose peuvent être trop puissants, ou placés au-dessus d'elle. */
function verifierRoles(serveur: Guild, memoire: Memoire): string[] {
  const remarques: string[] = [];
  for (const plan of ROLES as readonly RolePlan[]) {
    const distribue = plan.cle === 'membre' || plan.menu;
    const existant = trouverRole(serveur, memoire, plan);
    if (distribue && existant && donneDuPouvoir(existant)) {
      remarques.push(`${existant} existait déjà et donne des droits de gestion : je ne le distribuerai pas tant qu'il les a.`);
    }
  }
  const moi = serveur.members.me!;
  const dessus = serveur.roles.cache.filter((r) => r.comparePositionTo(moi.roles.highest) > 0).size;
  if (dessus) {
    remarques.push(
      `${dessus > 1 ? `${dessus} rôles sont placés` : 'Un rôle est placé'} au-dessus du mien. Dans les paramètres du serveur, page Rôles, faites glisser ${moi.roles.highest} tout en haut : sinon je ne peux ni donner ces rôles, ni modérer les personnes qui les portent.`,
    );
  }
  return remarques;
}

/** Discord n'accepte qu'une règle de chaque type : on garde celle qui existe. */
async function proteger(serveur: Guild, memoire: Memoire, rapport: Rapport, raison: string): Promise<void> {
  try {
    const presentes = await serveur.autoModerationRules.fetch();
    const alertes = salon(serveur, memoire, 'moderation');
    const exemptes = [role(serveur, memoire, 'responsable'), role(serveur, memoire, 'moderation')].filter(
      (r) => r !== undefined,
    );
    for (const plan of PROTECTIONS) {
      if (presentes.some((regle) => regle.triggerType === plan.type)) continue;
      await serveur.autoModerationRules.create({
        name: plan.nom,
        eventType: AutoModerationRuleEventType.MessageSend,
        triggerType: plan.type,
        triggerMetadata: declencheur(plan),
        actions: [
          { type: AutoModerationActionType.BlockMessage, metadata: { customMessage: plan.message } },
          ...(alertes ? [{ type: AutoModerationActionType.SendAlertMessage, metadata: { channel: alertes } }] : []),
        ],
        enabled: true,
        exemptRoles: exemptes,
        reason: raison,
      });
      rapport.protections++;
    }
  } catch (erreur) {
    rapport.remarques.push(`Les protections anti-spam ne sont pas toutes en place : ${expliquer(erreur)}.`);
  }
}

function declencheur(plan: ProtectionPlan) {
  return plan.type === AutoModerationRuleTriggerType.MentionSpam
    ? { mentionTotalLimit: plan.mentions, mentionRaidProtectionEnabled: true }
    : undefined;
}

/** Publie le message des règles, ou met à jour celui que Rose a déjà publié. */
async function publierRegles(serveur: Guild, memoire: Memoire, rapport: Rapport): Promise<void> {
  const regles = salon(serveur, memoire, 'regles');
  if (!regles) {
    rapport.remarques.push("Je ne peux pas écrire dans le salon des règles : le bouton « J'accepte » n'est pas publié.");
    return;
  }
  try {
    if (await actualiserRegles(serveur, memoire)) return;
    const { id } = await regles.send({ embeds: [texteRegles()], components: [boutonRegles()] });
    memoire.modifier(serveur.id, (d) => (d.messageRegles = id));
  } catch (erreur) {
    rapport.remarques.push(`Le message des règles n'est pas publié : ${expliquer(erreur)}.`);
  }
}

/** Remet à jour le message des règles si son texte a changé. Renvoie false s'il n'est pas publié. */
export async function actualiserRegles(serveur: Guild, memoire: Memoire): Promise<boolean> {
  const regles = salon(serveur, memoire, 'regles');
  const publie = regles && (await reglesPubliees(regles, memoire));
  if (!publie) return false;
  if (memoire.lire(serveur.id).messageRegles !== publie.id) {
    memoire.modifier(serveur.id, (d) => (d.messageRegles = publie.id));
  }
  const texte = texteRegles();
  if (resumer(publie.embeds[0]?.data) !== resumer(texte)) {
    await publie.edit({ embeds: [texte], components: [boutonRegles()] });
  }
  return true;
}

/** Sur une machine neuve, Rose a perdu sa mémoire : elle reconnaît son message à son bouton. */
async function reglesPubliees(regles: SalonTexte, memoire: Memoire): Promise<Message<true> | undefined> {
  const retenu = memoire.lire(regles.guild.id).messageRegles;
  const connu = retenu ? await regles.messages.fetch(retenu).catch(siAbsent) : null;
  if (connu) return connu;
  const recents = await regles.messages.fetch({ limit: 100 });
  return recents.find((m) => m.author.id === m.client.user.id && m.resolveComponent(ACCEPTER) !== null);
}

const ACCEPTER = 'regles:accepter';

const boutonRegles = () =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ACCEPTER).setLabel("J'accepte").setStyle(ButtonStyle.Success),
  );

const texteRegles = (): APIEmbed => ({
  color: ELDIA.couleur,
  title: REGLES.titre,
  url: ELDIA.conduite,
  description: REGLES.intro,
  fields: [
    ...REGLES.parties.map(({ titre, lignes }) => ({
      name: titre,
      value: lignes.length > 1 ? lignes.map((ligne) => `- ${ligne}`).join('\n') : lignes.join('\n'),
    })),
    {
      name: 'Pour entrer',
      value: "Cliquez sur **J'accepte** : les autres salons s'ouvrent, et je vous envoie un message de bienvenue en privé.",
    },
  ],
});

/** Discord renvoie le message avec des champs en plus : seul le texte compte. */
const resumer = (embed?: APIEmbed) =>
  JSON.stringify([embed?.title, embed?.url, embed?.description, embed?.fields?.map(({ name, value }) => [name, value])]);
