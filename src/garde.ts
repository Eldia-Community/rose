/**
 * Ce que Rose arrête seule : les messages en rafale, les comptes piratés et les
 * arrivées en masse. Elle ne prend que des mesures qui s'annulent : effacer du
 * spam, couper la parole un moment, mettre les invitations en pause.
 */
import { createHash } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  type ButtonInteraction,
  ButtonStyle,
  type Guild,
  type GuildMember,
  type Message,
  MessageFlags,
  PermissionFlagsBits as P,
} from 'discord.js';
import type { Memoire } from './memoire.ts';
import type { Reglages } from './reglages.ts';
import { mettreEnSourdine, Refus } from './sanctions.ts';
import { alerter, compte, couper, duree, expliquer, journaliser, siAbsent } from './serveur.ts';

const UNE_MINUTE = 60_000;
const UN_JOUR = 24 * 60 * UNE_MINUTE;
const ROUGE = 0xc0392b;
const LIEN = /https?:\/\/|discord\.gg\//i;

/* ---------------------------------------------------------- Les messages */

/** La trace d'un message, oubliée au bout d'une minute ou deux. */
export interface Passage {
  id: string;
  salon: string;
  /** Deux messages pareils ont la même, et on n'en retrouve pas le texte. Vide s'il est trop court pour être comparé. */
  empreinte: string;
  date: number;
}

export interface Verdict {
  raison: 'copies' | 'rafale';
  messages: readonly Passage[];
  salons: number;
}

const passages = new Map<string, Passage[]>();
/** Les personnes arrêtées à l'instant : leurs derniers messages étaient déjà partis. */
const arretees = new Map<string, number>();

/** Les messages d'une même personne, du plus ancien au plus récent. */
export function juger(recents: readonly Passage[], { rafale, copies }: Pick<Reglages, 'rafale' | 'copies'>): Verdict | null {
  const dernier = recents.at(-1);
  if (!dernier) return null;
  const depuis = (ms: number) => recents.filter((p) => dernier.date - p.date < ms);

  if (copies.actif && dernier.empreinte) {
    const pareils = depuis(UNE_MINUTE).filter((p) => p.empreinte === dernier.empreinte);
    const salons = new Set(pareils.map((p) => p.salon)).size;
    // Répété dans un seul salon, il en faut un peu plus.
    if (salons >= copies.salons || pareils.length >= copies.salons + 2) return { raison: 'copies', messages: pareils, salons };
  }
  if (rafale.actif) {
    const messages = depuis(rafale.secondes * 1000);
    if (messages.length >= rafale.messages) return { raison: 'rafale', messages, salons: 1 };
  }
  return null;
}

function empreinte({ content, attachments }: Message): string {
  const texte = content.toLowerCase().replace(/\s+/g, ' ').trim();
  const fichiers = attachments.map((f) => `${f.name}:${f.size}`).sort();
  if (texte.length < 12 && !LIEN.test(texte) && !fichiers.length) return '';
  return createHash('sha256').update([texte, ...fichiers].join('\n')).digest('base64');
}

/** Renvoie true si Rose a retiré le message : il n'appelle alors pas de réponse. */
export async function garder(message: Message, memoire: Memoire): Promise<boolean> {
  if (!message.inGuild() || message.author.bot || message.system) return false;
  const { guild: serveur, author, member: membre } = message;
  // L'équipe n'est pas concernée.
  if (!membre || membre.permissions.any([P.ManageMessages, P.ModerateMembers])) return false;

  const cle = `${serveur.id}:${author.id}`;
  const passage = { id: message.id, salon: message.channelId, empreinte: empreinte(message), date: message.createdTimestamp };
  if ((arretees.get(cle) ?? 0) > Date.now()) {
    await effacer(serveur, [passage]);
    return true;
  }
  const recents = [...(passages.get(cle) ?? []).filter((p) => passage.date - p.date < UNE_MINUTE), passage];
  passages.set(cle, recents);
  oublier();

  const verdict = juger(recents, memoire.lire(serveur.id).reglages);
  if (!verdict) return false;
  passages.delete(cle);
  arretees.set(cle, Date.now() + 10_000);
  await arreter(message, membre, verdict, memoire);
  return true;
}

let menage = 0;

/** Fait le ménage, une fois par minute au plus. */
function oublier(): void {
  const limite = Date.now() - UNE_MINUTE;
  if (menage > limite) return;
  menage = Date.now();
  for (const [cle, recents] of passages) if (recents.at(-1)!.date < limite) passages.delete(cle);
  for (const [cle, fin] of arretees) if (fin < Date.now()) arretees.delete(cle);
}

async function arreter(message: Message<true>, membre: GuildMember, verdict: Verdict, memoire: Memoire): Promise<void> {
  const { guild: serveur, content, author } = message;
  const { rafale, copies } = memoire.lire(serveur.id).reglages;
  const copie = verdict.raison === 'copies';
  const nombre = verdict.messages.length;
  const secondes = (copie ? copies.minutes : rafale.minutes) * 60;
  const motif = copie
    ? `Le même message ${verdict.salons > 1 ? `dans ${verdict.salons} salons` : `${nombre} fois`} en une minute`
    : `${nombre} messages en ${duree(rafale.secondes)}`;

  // D'abord la parole : sinon les messages continuent d'arriver pendant le ménage.
  let empechement = '';
  try {
    await mettreEnSourdine(membre, secondes, {
      memoire,
      auteur: serveur.members.me!,
      motif,
      conseil: copie
        ? 'Si ce n’est pas vous, votre compte est peut-être piraté : changez tout de suite votre mot de passe Discord.'
        : undefined,
    });
  } catch (erreur) {
    empechement = erreur instanceof Refus ? erreur.message : `Je n'ai pas pu lui couper la parole : ${expliquer(erreur)}.`;
  }
  const retires = await effacer(serveur, verdict.messages);
  if (!copie && !empechement) return;

  await alerter(serveur, memoire, {
    embeds: [
      {
        color: ROUGE,
        title: copie ? 'Compte peut-être piraté' : 'Messages en rafale',
        // Dans un bloc de code, un lien d'arnaque ne se clique pas.
        description: content ? `\`\`\`\n${couper(content.replaceAll('`', 'ˋ'), 1500)}\n\`\`\`` : '(des fichiers, sans texte)',
        fields: [
          { name: 'Personne', value: `${author} (${author.username})`, inline: true },
          { name: 'Pourquoi', value: motif, inline: true },
          {
            name: "Ce que j'ai fait",
            value: [`${compte(retires, 'message')} en moins.`, empechement || `Sourdine de ${duree(secondes)}.`].join(' '),
          },
        ],
        timestamp: new Date().toISOString(),
      },
    ],
    components: empechement ? [] : [bouton(`garde:lever:${author.id}`, 'Fausse alerte : lever la sourdine')],
  });
}

/** Renvoie le nombre de messages retirés. */
async function effacer(serveur: Guild, messages: readonly Passage[]): Promise<number> {
  let retires = 0;
  for (const [id, lot] of Map.groupBy(messages, (m) => m.salon)) {
    const salon = serveur.channels.cache.get(id);
    if (!salon?.isTextBased()) continue;
    const faits = await salon
      .bulkDelete(lot.map((m) => m.id), true)
      .catch(siAbsent)
      .catch((erreur: unknown) => void console.error('Ménage :', erreur));
    retires += faits?.size ?? 0;
  }
  return retires;
}

const bouton = (id: string, texte: string) =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(id).setLabel(texte).setStyle(ButtonStyle.Secondary),
  );

/* ---------------------------------------------------------- Les arrivées */

const arrivees = new Map<string, { membre: GuildMember; date: number }[]>();

export async function surveillerArrivee(membre: GuildMember, memoire: Memoire): Promise<void> {
  const { guild: serveur, user } = membre;
  if (user.bot) return;
  const { raid, comptes } = memoire.lire(serveur.id).reglages;
  const age = Date.now() - user.createdTimestamp;
  if (comptes.actif && age < comptes.jours * UN_JOUR) {
    await journaliser(serveur, memoire, {
      title: 'Compte récent',
      description: `${membre} (${user.username}) arrive avec un compte Discord créé ${ilYa(age)}.`,
    });
  }

  if (!raid.actif) return;
  const maintenant = Date.now();
  const recentes = [
    ...(arrivees.get(serveur.id) ?? []).filter((a) => maintenant - a.date < raid.secondes * 1000),
    { membre, date: maintenant },
  ];
  arrivees.set(serveur.id, recentes);
  if (recentes.length < raid.arrivees) return;
  arrivees.delete(serveur.id);

  const fin = new Date(maintenant + raid.minutes * UNE_MINUTE);
  let fait = `Invitations en pause jusqu'au <t:${Math.floor(fin.getTime() / 1000)}:f>.`;
  let composants = [bouton('garde:rouvrir', 'Rouvrir les invitations')];
  try {
    await serveur.setIncidentActions({ invitesDisabledUntil: fin });
  } catch (erreur) {
    fait = `Je n'ai pas pu mettre les invitations en pause : ${expliquer(erreur)}.`;
    composants = [];
  }
  await alerter(serveur, memoire, {
    embeds: [
      {
        color: ROUGE,
        title: 'Arrivées en masse',
        description: `${compte(recentes.length, 'personne')} en ${duree(raid.secondes)} : ${recentes
          .slice(-30)
          .map((a) => `${a.membre}`)
          .join(', ')}`,
        fields: [{ name: "Ce que j'ai fait", value: fait }],
        timestamp: new Date().toISOString(),
      },
    ],
    components: composants,
  });
}

function ilYa(ms: number): string {
  const jours = Math.floor(ms / UN_JOUR);
  return jours < 1 ? "aujourd'hui" : `il y a ${compte(jours, 'jour')}`;
}

/* ----------------------------------------------- Les boutons des alertes */

export async function corriger(
  interaction: ButtonInteraction<'cached'>,
  memoire: Memoire,
  action: string,
  personne: string,
): Promise<void> {
  const { guild: serveur, member: auteur, message } = interaction;
  const invitations = action === 'rouvrir';
  if (!interaction.memberPermissions.has(invitations ? P.ManageGuild : P.ModerateMembers)) {
    await interaction.reply({
      content: `Il faut la permission « ${invitations ? 'Gérer le serveur' : 'Exclure temporairement des membres'} ».`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await interaction.deferUpdate();
  let fait: string;
  if (invitations) {
    await serveur.setIncidentActions({ invitesDisabledUntil: null });
    fait = `Invitations rouvertes par ${auteur}.`;
  } else {
    const cible = await serveur.members.fetch(personne).catch(siAbsent);
    try {
      if (cible) await mettreEnSourdine(cible, 0, { memoire, auteur, motif: 'Fausse alerte' });
    } catch (erreur) {
      if (!(erreur instanceof Refus)) throw erreur;
      await interaction.followUp({ content: erreur.message, flags: MessageFlags.Ephemeral });
      return;
    }
    fait = cible ? `Sourdine levée par ${auteur}.` : "Cette personne n'est plus sur le serveur.";
  }
  const [embed] = message.embeds;
  await interaction.editReply({
    embeds: embed ? [{ ...embed.data, fields: [...(embed.data.fields ?? []), { name: 'Depuis', value: fait }] }] : [],
    components: [],
  });
}
