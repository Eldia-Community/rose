/**
 * Ce que le tableau de bord peut lire et faire. Les droits de la personne sont
 * relus sur Discord à chaque demande : retirer un rôle ferme l'accès aussitôt.
 */
import {
  type APIEmbed,
  ChannelType,
  type Client,
  DiscordAPIError,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  PermissionFlagsBits as P,
  type Role,
} from 'discord.js';
import type { Identite } from '../acces.ts';
import { annoncer, salonOuvert } from '../annonces.ts';
import type { Cerveau } from '../cerveau.ts';
import { MAXIMUM, verifier as verifierCommandes } from '../commandes/perso.ts';
import { ATTENTES } from '../commandes/salon.ts';
import { enregistrerCommandes, NOMS } from '../commandes/toutes.ts';
import { appliquerFiltres, type Filtres, lireFiltres } from '../filtres.ts';
import { actualiserRegles, comparer, installer } from '../installation.ts';
import { tousLesMembres } from '../membres.ts';
import type { AnnonceProgrammee, Memoire } from '../memoire.ts';
import { publierNouvelles } from '../nouvelles.ts';
import { lireReglages } from '../reglages.ts';
import { fermer, ralentir, rouvrir } from '../salons.ts';
import {
  avertir,
  bannir,
  debannir,
  type Decision,
  expulser,
  mettreEnSourdine,
  Refus,
  retirerAvertissement,
} from '../sanctions.ts';
import { compte, couper, duree, estMasque, expliquer, journaliser, role, salon, siAbsent } from '../serveur.ts';
import { derniersJours, premierJour } from '../statistiques.ts';

export interface Reponse {
  statut?: number;
  corps: unknown;
}

interface Outils {
  rose: Client<true>;
  memoire: Memoire;
  cerveau?: Cerveau | undefined;
}

interface Contexte extends Outils {
  serveur: Guild;
  membre: GuildMember;
  params: Record<string, string>;
  corps: Champs;
}

/* ------------------------------------------------------------------ Droits */

const DROITS = {
  moderer: P.ModerateMembers,
  expulser: P.KickMembers,
  bannir: P.BanMembers,
  roles: P.ManageRoles,
  salons: P.ManageChannels,
  regler: P.ManageGuild,
} as const;
type Droit = keyof typeof DROITS;

export const estEquipe = (membre: GuildMember) => membre.permissions.any([DROITS.moderer, DROITS.regler]);

/** Un salon que la personne ne voit pas dans Discord n'apparaît pas ici non plus. */
const voit = (membre: GuildMember, lieu: GuildBasedChannel, ...droits: bigint[]) =>
  lieu.permissionsFor(membre).has([P.ViewChannel, ...droits]);

/* ------------------------------------------------- Ce qu'envoie la page */

/** Les champs reçus, lus un par un : rien n'est cru sur parole. */
class Champs {
  readonly #recus: Record<string, unknown>;
  constructor(recus: unknown) {
    this.#recus = typeof recus === 'object' && recus !== null ? (recus as Record<string, unknown>) : {};
  }
  brut(nom: string): unknown {
    return Object.hasOwn(this.#recus, nom) ? this.#recus[nom] : undefined;
  }
  texte(nom: string, max: number, quoi: string): string {
    const valeur = this.brut(nom);
    const texte = typeof valeur === 'string' ? valeur.trim() : '';
    if (!texte) throw new Refus(`Il manque ${quoi}.`);
    if (texte.length > max) throw new Refus(`C'est trop long : ${max} caractères au plus pour ${quoi}.`);
    return texte;
  }
  facultatif(nom: string, max: number): string {
    const valeur = this.brut(nom);
    return typeof valeur === 'string' ? valeur.trim().slice(0, max) : '';
  }
  oui(nom: string): boolean {
    return this.brut(nom) === true;
  }
  entier(nom: string, min: number, max: number): number {
    const valeur = this.brut(nom);
    if (!Number.isInteger(valeur) || (valeur as number) < min || (valeur as number) > max) throw new Refus('Ce nombre ne convient pas.');
    return valeur as number;
  }
  get tout(): Readonly<Record<string, unknown>> {
    return this.#recus;
  }
}

/* ------------------------------------------------------------------ Lecture */

function moi({ serveur, membre, rose }: Contexte) {
  return {
    serveur: { id: serveur.id, nom: serveur.name, icone: serveur.iconURL({ size: 64 }) },
    membre: { id: membre.id, nom: membre.displayName, avatar: membre.displayAvatarURL({ size: 64 }) },
    droits: Object.fromEntries(Object.entries(DROITS).map(([nom, droit]) => [nom, membre.permissions.has(droit)])),
    rose: { nom: rose.user.username, avatar: rose.user.displayAvatarURL({ size: 128 }) },
  };
}

async function apercu({ serveur, membre, memoire, rose, cerveau }: Contexte) {
  const membres = await tousLesMembres(serveur);
  const humains = membres.filter((m) => !m.user.bot);
  const accepte = role(serveur, memoire, 'membre');
  const { tickets, annonces } = memoire.lire(serveur.id);
  const attendent = accepte ? humains.filter((m) => !m.roles.cache.has(accepte.id)).size : 0;
  const ouverts = Object.entries(tickets).flatMap(([personne, id]) => {
    const fil = serveur.channels.cache.get(id);
    return fil?.isThread() && !fil.archived
      ? [{ nom: serveur.members.cache.get(personne)?.displayName ?? 'Une personne partie', lien: fil.url, depuis: fil.createdAt }]
      : [];
  });
  return {
    jours: derniersJours(serveur.id, memoire, 30),
    debut: premierJour(serveur.id, memoire),
    membres: { humains: humains.size, bots: membres.size - humains.size, attendent },
    tickets: membre.permissions.has(DROITS.moderer) ? ouverts : [],
    prochaine: annonces.map((a) => a.quand).sort()[0] ?? null,
    alertes: alertes(serveur, memoire),
    rose: { depuis: rose.readyAt, causer: !!cerveau && memoire.lire(serveur.id).reglages.causer.actif },
  };
}

const REMONTER = 'Dans Discord, page Rôles, faites glisser Rose plus haut.';

/** Ce qui empêche Rose de bien travailler. */
function alertes(serveur: Guild, memoire: Memoire): string[] {
  const { roles, categories, permissionsManquantes } = comparer(serveur, memoire);
  const rang = serveur.members.me!.roles.highest;
  // Les rôles des bots ne la gênent pas, et personne ne modère un administrateur, où que soit son rôle.
  const intouchables = serveur.roles.cache
    .filter((r) => r.comparePositionTo(rang) > 0 && r.members.some((m) => !m.user.bot && !m.permissions.has(P.Administrator)))
    .map((r) => r.name);
  const indonnables = roles.flatMap(({ plan, existant }) =>
    existant && !existant.editable && (plan.cle === 'membre' || plan.menu) ? [existant.name] : [],
  );
  const manque = [
    ...roles.filter((r) => !r.existant).map((r) => `le rôle ${r.plan.nom}`),
    ...categories.flatMap((c) => c.salons.filter((s) => !s.existant).map((s) => `#${s.plan.nom}`)),
  ];
  const equipe = [role(serveur, memoire, 'responsable'), role(serveur, memoire, 'moderation')];
  return [
    permissionsManquantes ? 'Il me manque des permissions. La commande /modele installer, dans Discord, donne le lien pour me les rendre.' : '',
    indonnables.length ? `Je ne peux plus donner ${liste(indonnables)} : mon rôle est placé trop bas. ${REMONTER}` : '',
    intouchables.length
      ? `Je ne peux pas modérer les personnes qui ont ${intouchables.length > 1 ? `l'un de ces rôles : ${liste(intouchables)}. Ils sont` : `le rôle ${intouchables[0]} : il est`} au-dessus du mien. ${REMONTER}`
      : '',
    manque.length ? `Il manque ${liste(manque)}. Vous pouvez les recréer depuis la page Salons.` : '',
    equipe.every((r) => !r?.members.size) ? "Personne n'a le rôle Admin ni Modérateur : mes alertes ne préviennent personne." : '',
  ].filter(Boolean);
}

const liste = (noms: readonly string[]) =>
  noms.length > 6 ? `${noms.slice(0, 5).join(', ')} et ${noms.length - 5} autres` : new Intl.ListFormat('fr').format(noms);

const couleur = (r: Role) => (r.colors.primaryColor ? `#${r.colors.primaryColor.toString(16).padStart(6, '0')}` : null);

/** Un rôle se donne s'il est au-dessous de Rose et de la personne qui le donne : la règle de Discord. */
const donnable = (r: Role, auteur: GuildMember) =>
  r.editable && r.id !== r.guild.id && (auteur.id === r.guild.ownerId || r.comparePositionTo(auteur.roles.highest) < 0);

async function membres({ serveur, membre: auteur, memoire }: Contexte) {
  const { avertissements, github } = memoire.lire(serveur.id);
  const tous = await tousLesMembres(serveur);
  return {
    acces: role(serveur, memoire, 'membre')?.id ?? null,
    roles: serveur.roles.cache
      .filter((r) => r.id !== serveur.id)
      .sort((a, b) => b.comparePositionTo(a))
      .map((r) => ({ id: r.id, nom: r.name, couleur: couleur(r), donnable: donnable(r, auteur) })),
    membres: tous.map((m) => ({
      id: m.id,
      nom: m.displayName,
      pseudo: m.user.username,
      avatar: m.displayAvatarURL({ size: 64 }),
      bot: m.user.bot,
      arrivee: m.joinedAt,
      creation: m.user.createdAt,
      roles: m.roles.cache.filter((r) => r.id !== serveur.id).map((r) => r.id),
      sourdine: m.isCommunicationDisabled() ? m.communicationDisabledUntil : null,
      avertissements: avertissements[m.id]?.length ?? 0,
      github: github[m.id]?.nom ?? null,
      intouchable: m.id === serveur.ownerId || m.id === serveur.client.user.id || m.id === auteur.id,
    })),
  };
}

function fiche({ serveur, memoire, params }: Contexte) {
  const nom = (id: string) => serveur.members.cache.get(id)?.displayName ?? "quelqu'un qui est parti";
  return {
    avertissements: (memoire.lire(serveur.id).avertissements[params.id!] ?? []).map((a) => ({ ...a, par: nom(a.par) })),
  };
}

async function bannis({ serveur }: Contexte) {
  const liste = await serveur.bans.fetch({ limit: 1000 });
  return liste.map(({ user, reason }) => ({
    id: user.id,
    pseudo: user.username,
    avatar: user.displayAvatarURL({ size: 64 }),
    raison: reason,
  }));
}

const salonsTexte = ({ serveur, membre }: Contexte) =>
  serveur.channels.cache
    .filter((s) => (s.type === ChannelType.GuildText || s.type === ChannelType.GuildAnnouncement) && !estMasque(s) && voit(membre, s))
    .map((s) => ({ id: s.id, nom: s.name, position: 'rawPosition' in s ? s.rawPosition : 0, parent: 'parentId' in s ? s.parentId : null }))
    .sort((a, b) => a.position - b.position);

async function reglages(contexte: Contexte) {
  const { serveur, memoire } = contexte;
  const plans = comparer(serveur, memoire).categories.flatMap((c) => c.salons);
  const existe = (cle: string) => plans.some((s) => s.plan.cle === cle && s.existant);
  return {
    reglages: memoire.lire(serveur.id).reglages,
    ...(await lireFiltres(serveur)),
    salons: salonsTexte(contexte),
    lieux: { arrivees: existe('arrivees'), journal: existe('journal'), moderation: existe('moderation'), contributions: existe('contributions') },
  };
}

function lireAnnonces(contexte: Contexte) {
  const { serveur, memoire, membre } = contexte;
  const nom = (id: string) => serveur.channels.cache.get(id)?.name ?? 'salon supprimé';
  return {
    salons: salonsTexte(contexte).filter((s) => peutAnnoncer(membre, s.id)),
    defaut: salon(serveur, memoire, 'annonces')?.id ?? null,
    programmees: memoire
      .lire(serveur.id)
      .annonces.map((a) => ({ ...a, lieu: nom(a.salon), par: serveur.members.cache.get(a.par)?.displayName ?? "l'équipe" }))
      .sort((a, b) => a.quand.localeCompare(b.quand)),
  };
}

const lireCommandes = ({ serveur, memoire }: Contexte) => ({
  commandes: memoire.lire(serveur.id).commandes,
  reservees: NOMS,
  maximum: MAXIMUM,
});

function salons({ serveur, memoire, membre }: Contexte) {
  const { verrous } = memoire.lire(serveur.id);
  const semaine = derniersJours(serveur.id, memoire, 7);
  const etat = comparer(serveur, memoire);
  const ouverts = serveur.channels.cache.filter(
    (s) => !s.isThread() && !estMasque(s) && s.type !== ChannelType.GuildCategory && voit(membre, s),
  );
  const decrire = (parent: string | null) =>
    ouverts
      .filter((s) => s.parentId === parent)
      .sort((a, b) => ('rawPosition' in a && 'rawPosition' in b ? a.rawPosition - b.rawPosition : 0))
      .map((s) => ({
        id: s.id,
        nom: s.name,
        vocal: s.isVoiceBased(),
        reglable: !!salonOuvert(serveur, s.id) && voit(membre, s, DROITS.salons),
        ferme: !!verrous[s.id],
        attente: s.type === ChannelType.GuildText ? s.rateLimitPerUser : 0,
        messages: semaine.reduce((n, j) => n + (j.salons[s.id] ?? 0), 0),
      }));
  const categories = serveur.channels.cache
    .filter((s) => s.type === ChannelType.GuildCategory)
    .sort((a, b) => a.rawPosition - b.rawPosition)
    .map((c) => ({ nom: c.name, salons: decrire(c.id) }));
  const seuls = decrire(null);
  return {
    categories: [...(seuls.length ? [{ nom: 'Sans catégorie', salons: seuls }] : []), ...categories].filter((c) => c.salons.length),
    attentes: ATTENTES,
    manque: [
      ...etat.roles.filter((r) => !r.existant).map((r) => r.plan.nom),
      ...etat.categories.flatMap((c) => c.salons.filter((s) => !s.existant).map((s) => `#${s.plan.nom}`)),
    ],
  };
}

async function lireJournal({ serveur, memoire, membre }: Contexte) {
  const journal = salon(serveur, memoire, 'journal');
  if (!journal || !voit(membre, journal, P.ReadMessageHistory)) return { existe: !!journal, visible: false, lignes: [] };
  const messages = await journal.messages.fetch({ limit: 100 });
  return {
    existe: true,
    visible: true,
    lien: journal.url,
    lignes: messages
      .filter((m) => m.author.id === serveur.client.user.id && m.embeds.length)
      .map((m) => {
        const { title, description, fields }: APIEmbed = m.embeds[0]!.data;
        return {
          id: m.id,
          date: m.createdAt,
          titre: enClair(serveur, title ?? ''),
          texte: enClair(serveur, description ?? ''),
          champs: (fields ?? []).map((f) => ({ nom: f.name, valeur: enClair(serveur, f.value) })),
        };
      }),
  };
}

/** Une page web ne sait pas afficher <@123> : on met le nom à la place. Les dates <t:…> sont lues par la page. */
function enClair(serveur: Guild, texte: string): string {
  return texte
    .replace(/<@!?(\d+)>/g, (_, id: string) => {
      const nom = serveur.members.cache.get(id)?.displayName ?? serveur.client.users.cache.get(id)?.username;
      return nom ? `@${nom}` : '@compte parti';
    })
    .replace(/<@&(\d+)>/g, (_, id: string) => `@${serveur.roles.cache.get(id)?.name ?? 'rôle supprimé'}`)
    .replace(/<#(\d+)>/g, (_, id: string) => `#${serveur.channels.cache.get(id)?.name ?? 'salon supprimé'}`)
    .replace(/\*\*(.+?)\*\*/g, '$1');
}

/* ------------------------------------------------------------------ Actions */

async function trouver({ serveur, params }: Contexte): Promise<GuildMember> {
  const cible = await serveur.members.fetch(params.id!).catch(siAbsent);
  if (!cible) throw new Refus("Cette personne n'est plus sur le serveur.");
  return cible;
}

const decision = ({ memoire, membre, corps }: Contexte): Decision => ({
  memoire,
  auteur: membre,
  motif: corps.texte('raison', 400, 'la raison'),
});

const prevenir = (prevenu: boolean | null) => (prevenu === false ? " Je n'ai pas pu lui écrire en privé." : '');

const SANCTIONS: ReadonlyMap<string, Droit> = new Map([
  ['avertir', 'moderer'],
  ['sourdine', 'moderer'],
  ['expulser', 'expulser'],
  ['bannir', 'bannir'],
]);

async function sanctionner(contexte: Contexte) {
  const { params, corps, serveur, membre } = contexte;
  const quoi = params.action!;
  const droit = SANCTIONS.get(quoi);
  if (!droit) return null;
  exiger(membre, droit);
  const choix = decision(contexte);
  const cible = await trouver(contexte);
  const nom = cible.displayName;
  switch (quoi) {
    case 'avertir': {
      const { total, prevenu, suite } = await avertir(cible, choix);
      const apres = { sourdine: ' Comme prévu, je lui ai coupé la parole.', expulsion: " Comme prévu, je l'ai fait sortir du serveur." };
      return dit(`${nom} a maintenant ${compte(total, 'avertissement')}.${prevenir(prevenu)}${suite ? apres[suite] : ''}`);
    }
    case 'sourdine': {
      const secondes = corps.entier('duree', 0, 28 * 86_400);
      const { fin, prevenu } = await mettreEnSourdine(cible, secondes, choix);
      return dit(fin ? `${nom} ne peut plus écrire pendant ${duree(secondes)}.${prevenir(prevenu)}` : `${nom} peut de nouveau écrire.`);
    }
    case 'expulser': {
      const { prevenu } = await expulser(cible, choix);
      return dit(`${nom} n'est plus sur le serveur.${prevenir(prevenu)}`);
    }
    case 'bannir': {
      const { prevenu } = await bannir(serveur, cible.user, cible, corps.entier('effacer', 0, 604_800), choix);
      return dit(`${nom} ne peut plus revenir.${prevenir(prevenu)}`);
    }
    default:
      return null;
  }
}

function pardonner({ serveur, membre, memoire, params }: Contexte) {
  const numero = Number(params.numero);
  if (!retirerAvertissement(serveur, memoire, params.id!, numero)) throw new Refus("Cet avertissement n'existe plus.");
  void journaliser(serveur, memoire, {
    title: 'Avertissement retiré',
    fields: [
      { name: 'Personne', value: `<@${params.id}>`, inline: true },
      { name: 'Par', value: `${membre}`, inline: true },
    ],
  });
  return dit("L'avertissement est retiré.");
}

async function changerRole(contexte: Contexte) {
  const { serveur, membre: auteur, memoire, corps, params } = contexte;
  const voulu = corps.oui('donner');
  const cible = await trouver(contexte);
  const r = serveur.roles.cache.get(params.role!);
  if (!r || !donnable(r, auteur)) throw new Refus('Vous ne pouvez pas donner ce rôle : il est au-dessus du vôtre, ou du mien.');
  const raison = couper(`${auteur.user.username}, depuis le tableau de bord`, 512);
  if (voulu) await cible.roles.add(r, raison);
  else await cible.roles.remove(r, raison);
  await journaliser(serveur, memoire, {
    title: voulu ? 'Rôle donné' : 'Rôle retiré',
    fields: [
      { name: 'Personne', value: `${cible} (${cible.user.username})`, inline: true },
      { name: 'Par', value: `${auteur}`, inline: true },
      { name: 'Rôle', value: `${r}`, inline: true },
    ],
  });
  return dit(voulu ? `${cible.displayName} a maintenant le rôle ${r.name}.` : `${cible.displayName} n'a plus le rôle ${r.name}.`);
}

async function gracier(contexte: Contexte) {
  const personne = await contexte.rose.users.fetch(contexte.params.id!).catch(siAbsent);
  if (!personne) throw new Refus("Ce compte Discord n'existe plus.");
  await debannir(contexte.serveur, personne, decision(contexte));
  return dit(`${personne.username} peut revenir avec une invitation.`);
}

async function ecrireReglages(contexte: Contexte) {
  const { serveur, memoire, corps } = contexte;
  const avant = memoire.lire(serveur.id).reglages;
  const sections = Object.keys(avant).filter((cle) => corps.brut(cle) !== undefined) as (keyof typeof avant)[];
  if (!sections.length) throw new Refus("Il n'y a rien à enregistrer.");
  const apres = lireReglages({ ...avant, ...Object.fromEntries(sections.map((cle) => [cle, corps.brut(cle)])) });
  memoire.modifier(serveur.id, (d) => (d.reglages = apres));
  // L'annonce du message privé, au-dessus du bouton « J'accepte », suit le réglage.
  if (apres.accueil.prive !== avant.accueil.prive) await actualiserRegles(serveur, memoire);
  // La première lecture ne publie rien : elle dit à Rose où commencent les nouvelles.
  if (apres.github.actif && !avant.github.actif) {
    memoire.modifier(serveur.id, (d) => void delete d.nouvelles);
    await publierNouvelles(serveur, memoire).catch((erreur: unknown) => console.error('Nouvelles :', erreur));
  }
  await noter(contexte, 'Réglages modifiés', sections.map((cle) => TITRES[cle]).join(', '));
  return { message: 'C’est enregistré.', reglages: apres };
}

const TITRES: Record<keyof ReturnType<typeof lireReglages>, string> = {
  accueil: 'messages de bienvenue',
  rafale: 'messages en rafale',
  copies: 'messages recopiés',
  raid: 'arrivées en masse',
  comptes: 'comptes récents',
  sourdine: 'avertissements, sourdine',
  expulsion: 'avertissements, expulsion',
  journal: 'journal',
  github: 'nouvelles de GitHub',
  causer: 'conversation',
};

async function ecrireFiltres(contexte: Contexte) {
  const { serveur, membre, memoire, corps } = contexte;
  const mots = corps.brut('mots');
  const voulus: Filtres = {
    spam: corps.oui('spam'),
    mentions: corps.oui('mentions'),
    invitations: corps.oui('invitations'),
    mots: Array.isArray(mots) ? mots.filter((m) => typeof m === 'string') : [],
  };
  await appliquerFiltres(serveur, memoire, voulus, couper(`${membre.user.username}, depuis le tableau de bord`, 512));
  await noter(contexte, 'Filtres modifiés', `spam, mentions, invitations et ${compte(voulus.mots.length, 'mot interdit').replace('mot interdits', 'mots interdits')}`);
  return { message: 'C’est enregistré.', filtres: (await lireFiltres(serveur)).filtres };
}

/** Rose n'écrit pas à la place de quelqu'un là où cette personne ne pourrait pas écrire. */
function peutAnnoncer(membre: GuildMember, id: string): boolean {
  const lieu = salonOuvert(membre.guild, id);
  return !!lieu && voit(membre, lieu, P.SendMessages);
}

async function ecrireAnnonce(contexte: Contexte) {
  const { serveur, membre, memoire, corps } = contexte;
  const lieu = corps.facultatif('salon', 30) || salon(serveur, memoire, 'annonces')?.id;
  if (!lieu || !peutAnnoncer(membre, lieu)) throw new Refus('Je ne peux pas écrire dans ce salon, ou vous non plus.');
  const annonce = {
    salon: lieu,
    titre: corps.texte('titre', 200, 'le titre'),
    texte: corps.texte('texte', 4000, 'le texte'),
    notifier: corps.oui('notifier'),
  };
  const quand = corps.facultatif('quand', 40);
  if (!quand) {
    const { url } = await annoncer(serveur, memoire, { ...annonce, auteur: membre.displayName });
    return { message: 'Votre annonce est publiée.', lien: url };
  }

  const date = Date.parse(quand);
  const maintenant = Date.now();
  if (!(date > maintenant)) throw new Refus('Choisissez une date à venir.');
  if (date > maintenant + 366 * 86_400_000) throw new Refus('Un an à l’avance au plus.');
  if (memoire.lire(serveur.id).annonces.length >= 50) throw new Refus('50 annonces programmées au plus.');
  const programmee: AnnonceProgrammee = {
    ...annonce,
    id: crypto.randomUUID(),
    quand: new Date(date).toISOString(),
    chaqueSemaine: corps.oui('chaqueSemaine'),
    par: membre.id,
  };
  memoire.modifier(serveur.id, (d) => void d.annonces.push(programmee));
  await noter(contexte, 'Annonce programmée', `« ${annonce.titre} », pour le <t:${Math.floor(date / 1000)}:f>`);
  return dit("C'est programmé.");
}

async function annulerAnnonce(contexte: Contexte) {
  const { serveur, memoire, params } = contexte;
  const annonce = memoire.lire(serveur.id).annonces.find((a) => a.id === params.annonce);
  if (!annonce) throw new Refus("Cette annonce n'est plus dans la liste.");
  memoire.modifier(serveur.id, (d) => (d.annonces = d.annonces.filter((a) => a.id !== annonce.id)));
  await noter(contexte, 'Annonce annulée', `« ${annonce.titre} »`);
  return dit("L'annonce ne partira pas.");
}

async function ecrireCommandes(contexte: Contexte) {
  const { serveur, memoire, corps } = contexte;
  const avant = memoire.lire(serveur.id).commandes;
  const commandes = verifierCommandes(corps.brut('commandes'), NOMS);
  memoire.modifier(serveur.id, (d) => (d.commandes = commandes));
  try {
    await enregistrerCommandes(serveur, memoire);
  } catch (erreur) {
    // Discord n'en a pas voulu : la liste d'avant reste en place.
    memoire.modifier(serveur.id, (d) => (d.commandes = avant));
    throw erreur;
  }
  await noter(contexte, 'Commandes modifiées', commandes.map((c) => `/${c.nom}`).join(', ') || 'aucune');
  return { message: 'C’est enregistré.', commandes };
}

async function agirSalon(contexte: Contexte) {
  const { serveur, membre, memoire, corps, params } = contexte;
  const lieu = salonOuvert(serveur, params.id!);
  if (!lieu || !voit(membre, lieu, DROITS.salons)) throw new Refus('Je ne peux pas gérer ce salon, ou vous non plus.');
  switch (params.action) {
    case 'fermer':
      await fermer(lieu, memoire, membre, corps.facultatif('raison', 400));
      return dit(`#${lieu.name} est fermé.`);
    case 'rouvrir':
      await rouvrir(lieu, memoire, membre);
      return dit(`#${lieu.name} est rouvert.`);
    case 'ralentir': {
      const secondes = corps.entier('attente', 0, 21_600);
      await ralentir(lieu, memoire, membre, secondes);
      return dit(secondes ? `Dans #${lieu.name}, chacun attend ${duree(secondes)} entre deux messages.` : `#${lieu.name} n'a plus d'attente.`);
    }
    default:
      return null;
  }
}

let installation = false;

async function completerPlan(contexte: Contexte) {
  if (installation) throw new Refus('Une installation est déjà en cours.');
  installation = true;
  try {
    const { roles, categories, salons, arret, remarques } = await installer(contexte.serveur, contexte.memoire, contexte.membre.user.username);
    await noter(contexte, 'Plan installé', `${compte(roles, 'rôle')}, ${compte(categories, 'catégorie')}, ${compte(salons, 'salon')}`);
    if (arret) throw new Refus(enClair(contexte.serveur, arret));
    return { message: 'Tout est en place.', remarques: remarques.map((r) => enClair(contexte.serveur, r)) };
  } finally {
    installation = false;
  }
}

const dit = (message: string) => ({ message });

const noter = ({ serveur, memoire, membre }: Contexte, titre: string, quoi: string) =>
  journaliser(serveur, memoire, {
    title: titre,
    fields: [
      { name: 'Par', value: `${membre}, depuis le tableau de bord`, inline: true },
      { name: 'Quoi', value: couper(quoi, 1000) },
    ],
  });

/* ------------------------------------------------------------- Aiguillage */

/** Une route sans droit est ouverte à toute l'équipe. */
type Route = [droit: Droit | null, agir: (contexte: Contexte) => unknown];

const ROUTES: readonly [string, Route][] = [
  ['GET /moi', [null, moi]],
  ['GET /apercu', [null, apercu]],
  ['GET /membres', [null, membres]],
  ['GET /membres/:id', ['moderer', fiche]],
  ['POST /membres/:id/:action', [null, sanctionner]],
  ['DELETE /membres/:id/avertissements/:numero', ['moderer', pardonner]],
  ['PUT /membres/:id/roles/:role', ['roles', changerRole]],
  ['GET /bannis', ['bannir', bannis]],
  ['POST /bannis/:id/gracier', ['bannir', gracier]],
  ['GET /reglages', ['regler', reglages]],
  ['PUT /reglages', ['regler', ecrireReglages]],
  ['PUT /filtres', ['regler', ecrireFiltres]],
  ['GET /annonces', ['regler', lireAnnonces]],
  ['POST /annonces', ['regler', ecrireAnnonce]],
  ['DELETE /annonces/:annonce', ['regler', annulerAnnonce]],
  ['GET /commandes', ['regler', lireCommandes]],
  ['PUT /commandes', ['regler', ecrireCommandes]],
  ['GET /salons', ['salons', salons]],
  ['POST /salons/:id/:action', ['salons', agirSalon]],
  ['POST /plan', ['regler', completerPlan]],
  ['GET /journal', [null, lireJournal]],
];

/** Ce que chaque morceau d'adresse peut contenir. Les autres sont des identifiants Discord. */
const MORCEAUX = new Map([
  ['action', '[a-z]{1,20}'],
  ['numero', '\\d{1,4}'],
  ['annonce', '[\\da-f-]{36}'],
]);

const MOTIFS = ROUTES.map(([adresse, route]) => ({
  motif: new RegExp(`^${adresse.replace(/:(\w+)/g, (_, nom: string) => `(?<${nom}>${MORCEAUX.get(nom) ?? '\\d{15,21}'})`)}$`),
  route,
}));

function exiger(membre: GuildMember, droit: Droit): void {
  if (!membre.permissions.has(DROITS[droit])) throw new Interdit();
}
class Interdit extends Error {}

export async function repondre(
  methode: string,
  chemin: string,
  corps: unknown,
  { serveur: id, personne }: Identite,
  outils: Outils,
): Promise<Reponse> {
  const serveur = outils.rose.guilds.cache.get(id);
  const membre = await serveur?.members.fetch(personne).catch(siAbsent);
  if (!serveur || !membre || !estEquipe(membre)) {
    return { statut: 403, corps: { erreur: "Ce tableau de bord est réservé à l'équipe du serveur.", equipe: false } };
  }
  for (const { motif, route } of MOTIFS) {
    const trouve = motif.exec(`${methode} ${chemin}`);
    if (!trouve) continue;
    const [droit, agir] = route;
    try {
      if (droit) exiger(membre, droit);
      const contexte = { ...outils, serveur, membre, params: { ...trouve.groups }, corps: new Champs(corps) };
      const resultat = await agir(contexte);
      if (resultat) return { corps: resultat };
    } catch (erreur) {
      if (erreur instanceof Interdit) return { statut: 403, corps: { erreur: "Votre rôle ne permet pas de faire ça." } };
      if (erreur instanceof Refus) return { statut: 400, corps: { erreur: erreur.message } };
      if (!(erreur instanceof DiscordAPIError)) throw erreur;
      console.error('Tableau de bord :', erreur);
      return { statut: 502, corps: { erreur: `Je n'ai pas réussi : ${expliquer(erreur)}.` } };
    }
  }
  return { statut: 404, corps: { erreur: "Cette action n'existe pas." } };
}
