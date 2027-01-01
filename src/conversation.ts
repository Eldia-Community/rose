/** Causer avec Rose, dans un salon ou en privé. */
import {
  ActionRowBuilder,
  type APIEmbed,
  ButtonBuilder,
  type ButtonInteraction,
  ButtonStyle,
  type Client,
  type Guild,
  type Message,
  type MessageCreateOptions,
  MessageFlags,
  PermissionsBitField,
} from 'discord.js';
import { aide } from './aide.ts';
import type { Cerveau, Echange } from './cerveau.ts';
import { estTicket } from './commandes/ticket.ts';
import { acquiesce, comprendre, type Compris, estInfo, type Info, sansParole } from './ecoute.ts';
import { depotsPublics } from './github.ts';
import type { Memoire } from './memoire.ts';
import { ELDIA } from './modele.ts';
import { dire } from './paroles.ts';
import { couper, salon, siAbsent } from './serveur.ts';

/** Entre deux réponses à une personne. Ce qu'elle écrit entre-temps reçoit une seule réponse. */
const PAUSE = 1500;
/** Rose écoute encore la personne après sa réponse, sans qu'elle redise son nom. */
const ECOUTE = 3 * 60_000;
/** Questions par personne et par jour chez Gemini : environ 1000 sont gratuites pour tout le serveur. */
const PAR_JOUR = 100;
const UNE_HEURE = 60 * 60_000;
const UN_JOUR = 24 * UNE_HEURE;
/** Ce que Rose garde d'une discussion pour en suivre le fil. */
const ECHANGES = 10;
const LONGUEUR = 4000;

/* ------------------------------------------------- Ce que Rose a en tête */

// Rien de tout cela n'est écrit sur le disque : un redémarrage l'efface.

interface Recu {
  message: Message;
  /** La suite d'une discussion, sans que Rose soit nommée. */
  suite: boolean;
}

/** Ce qu'une personne et Rose se disent dans un salon. */
interface Discussion {
  attente: Recu[];
  occupee: boolean;
  derniere: number;
  echanges: readonly Echange[];
  /** Jusqu'à cette heure, on lui parle d'un problème avec quelqu'un : rien ne part chez Google. */
  discrete: number;
}
const discussions = new Map<string, Discussion>();

/** Les réponses de Rose, pour suivre la personne qui répond à l'une d'elles. */
const fils = new Map<string, { echanges: readonly Echange[]; date: number }>();

/** Par salon, la personne que Rose écoute encore. `question` : Rose attend sa réponse. */
const ecoutes = new Map<string, { personne: string; fin: number; question: boolean }>();

function preterOreille({ channelId, author }: Message, question = false): void {
  ecoutes.set(channelId, { personne: author.id, fin: Date.now() + ECOUTE, question });
}

function discuter({ channelId, author }: Message): Discussion {
  const maintenant = Date.now();
  for (const [id, fil] of fils) if (maintenant - fil.date > UNE_HEURE) fils.delete(id);
  for (const [cle, d] of discussions) if (!d.occupee && maintenant - d.derniere > UNE_HEURE) discussions.delete(cle);

  const cle = `${channelId}:${author.id}`;
  let discussion = discussions.get(cle);
  if (!discussion) discussions.set(cle, (discussion = { attente: [], occupee: false, derniere: 0, echanges: [], discrete: 0 }));
  return discussion;
}

interface Suivi {
  jour: number;
  /** Les questions parties chez Gemini aujourd'hui. */
  libres: number;
  /** Rose lui a demandé son âge aujourd'hui. */
  demande: boolean;
  /** A répondu « Non merci » aujourd'hui. */
  refus: boolean;
}
const personnes = new Map<string, Suivi>();

function suivre(personne: string): Suivi {
  const jour = Math.floor(Date.now() / UN_JOUR);
  let suivi = personnes.get(personne);
  if (suivi?.jour !== jour) personnes.set(personne, (suivi = { jour, libres: 0, demande: false, refus: false }));
  return suivi;
}

/* --------------------------------------------------------------- Écouter */

export async function ecouter(message: Message, memoire: Memoire, cerveau?: Cerveau): Promise<void> {
  if (message.author.bot || message.system || estTicket(message) || !permis(message, memoire)) return;
  const recu = recevoir(message);
  if (!recu) return;
  // Dès maintenant : la phrase suivante arrive souvent avant la réponse.
  preterOreille(message);

  const discussion = discuter(message);
  discussion.attente.push(recu);
  if (discussion.occupee) return;
  discussion.occupee = true;
  try {
    while (discussion.attente.length) {
      const reste = discussion.derniere + PAUSE - Date.now();
      if (reste > 0) await new Promise((suite) => setTimeout(suite, reste));
      const lot = discussion.attente.splice(0).slice(-5);
      const question = lot.at(-1)!.message;
      const { channel } = question;
      await repondre({
        question,
        texte: lot.map((r) => r.message.content).join('\n'),
        suite: lot.every((r) => r.suite),
        memoire,
        cerveau,
        // En privé, on se parle sans citer chaque message.
        envoyer: (contenu) => (!question.inGuild() && channel.isSendable() ? channel.send(contenu) : question.reply(contenu)),
      }).catch((erreur: unknown) => console.error('Conversation :', erreur));
    }
  } finally {
    discussion.occupee = false;
  }
}

/** L'équipe choisit si Rose cause, et dans quels salons. */
function permis(message: Message, memoire: Memoire): boolean {
  if (!message.inGuild()) return true;
  const { actif, salons } = memoire.lire(message.guild.id).reglages.causer;
  const { channel } = message;
  return actif && (!salons.length || salons.includes(channel.isThread() ? (channel.parentId ?? '') : channel.id));
}

/** Ce message est-il pour Rose ? */
function recevoir(message: Message): Recu | null {
  const { author, channelId, content } = message;
  const ecoute = ecoutes.get(channelId);
  const ecoutee = ecoute?.personne === author.id ? ecoute : undefined;
  // « ok » n'attend pas de réponse, sauf si Rose vient de poser une question.
  const clos = acquiesce(content) && !ecoutee?.question;

  if (!message.inGuild()) return clos || (sansParole(content) && !message.attachments.size) ? null : { message, suite: false };
  if (comprendre(content, mentionne(message) || repondARose(message))) return { message, suite: false };

  const bref = acquiesce(content) || sansParole(content);
  // Quelqu'un d'autre a pris la parole : la suite n'est plus forcément pour Rose.
  if (ecoute && !ecoutee && !bref) ecoutes.delete(channelId);
  if (!ecoutee || ecoutee.fin < Date.now() || parleAUnAutre(message) || sansParole(content) || clos) return null;
  return { message, suite: true };
}

function mentionne(message: Message<true>): boolean {
  const noms = [message.client.user.id, message.guild.members.me?.roles.botRole?.id].filter((id) => id !== undefined);
  return noms.some((id) => new RegExp(`<@[!&]?${id}>`).test(message.content));
}

/** Une réponse à ce que Rose a dit dans une discussion, pas à une annonce ou à un projet qu'elle a publié. */
function repondARose(message: Message<true>): boolean {
  const cite = message.reference?.messageId;
  if (!cite || !message.content) return false;
  const origine = message.channel.messages.cache.get(cite);
  return fils.has(cite) || (origine?.author.id === message.client.user.id && !!origine.reference);
}

function parleAUnAutre({ reference, mentions }: Message): boolean {
  return !!reference || mentions.everyone || mentions.roles.size > 0 || mentions.users.size > 0;
}

/* --------------------------------------------------------------- Répondre */

/** Un nouveau message de Rose, ou ce qui remplace un de ses messages. */
type Contenu = string | { embeds: APIEmbed[] };
type Envoyer = (contenu: string | MessageCreateOptions) => Promise<Message>;

interface Demande {
  question: Message;
  texte: string;
  suite: boolean;
  memoire: Memoire;
  cerveau: Cerveau | undefined;
  envoyer: Envoyer;
}

async function repondre({ question, texte, suite, memoire, cerveau, ...demande }: Demande): Promise<void> {
  const { author, channelId } = question;
  const serveur = question.guild ?? (await serveurCommun(question.client, author.id));
  if (!serveur) return;
  const discussion = discuter(question);
  const envoyer: Envoyer = (contenu) => {
    discussion.derniere = Date.now();
    return demande.envoyer(contenu);
  };
  if (!/\p{L}/u.test(texte) && question.attachments.size) {
    await envoyer('Je ne lis que le texte : décrivez-moi l’image, ou collez le message d’erreur.');
    return;
  }

  const compris = comprendre(texte, true)!;
  const { sujet, seul } = compris;
  // Ce qu'on raconte d'un problème avec quelqu'un ne quitte pas Discord : ni ce message, ni la suite, ni plus tard.
  const suiteDiscrete = sujet === 'inconnu' && Date.now() < discussion.discrete;
  if (sujet === 'signaler' || suiteDiscrete) {
    discussion.discrete = Date.now() + ECOUTE;
    ecoutes.delete(channelId);
    await envoyer(suiteDiscrete ? CONFIDENCE : SIGNALER);
    return;
  }
  const avant = fils.get(question.reference?.messageId ?? '')?.echanges ?? discussion.echanges;
  const suivi = suivre(author.id);

  const dit = async (contenu: Contenu, reponse: string) => {
    const echanges = [...avant, { question: texte, reponse }].slice(-ECHANGES);
    discussion.echanges = echanges;
    if (seul && (sujet === 'chut' || sujet === 'merci' || sujet === 'aurevoir')) ecoutes.delete(channelId);
    else preterOreille(question, /\?\W*$/.test(reponse));
    const { id } = await envoyer(contenu);
    fils.set(id, { echanges, date: Date.now() });
  };

  if (cerveau && demandeReflexion(compris)) {
    if (memoire.lire(serveur.id).majeurs.includes(author.id)) {
      if (suivi.libres >= PAR_JOUR) {
        ecoutes.delete(channelId);
        await envoyer('On a beaucoup causé aujourd’hui : je reprends demain. Pour les règles, les projets et les rôles, je suis toujours là.');
        return;
      }
      suivi.libres++;
      const lieu = question.inGuild() ? question.channel.name : undefined;
      const reponse = await enEcrivant(question, cerveau.repondre(texte.slice(-LONGUEUR), avant, lieu));
      if (reponse) {
        // Dit une fois par jour et par personne d'où vient la réponse.
        const origine = suivi.libres === 1 ? '\n-# Réponse écrite avec Gemini (Google). Ne m’écrivez rien de personnel.' : '';
        await dit(reponse + origine, reponse);
        return;
      }
    } else if (!seul) {
      if (!suivi.refus) {
        // Dans la suite d'une discussion, elle ne le redemande pas à chaque phrase.
        if (suite && suivi.demande) return;
        suivi.demande = true;
        discussion.derniere = Date.now();
        await question.reply(demandeAge(author.id, question.inGuild()));
        return;
      }
      if (suite) return;
      if (sujet === 'inconnu') {
        await envoyer('Sans Gemini, je ne réponds qu’à ce que je connais : dites « Rose, aide ». Je vous le proposerai à nouveau demain.');
        return;
      }
    }
  }

  if (sujet === 'inconnu') {
    if (suite && !cerveau) return;
    ecoutes.delete(channelId);
    const entraide = salon(serveur, memoire, 'entraide');
    await envoyer(
      cerveau
        ? `Je ne peux pas réfléchir à ça pour le moment, réessayez plus tard.${entraide ? ` En attendant, demandez dans ${entraide}.` : ''}`
        : "Je n'ai pas compris. Dites « Rose, aide » pour voir ce que je sais faire.",
    );
    return;
  }
  const contenu = estInfo(sujet) ? await informer(sujet, serveur, memoire, !!cerveau) : dire(sujet);
  await dit(contenu, typeof contenu === 'string' ? contenu : `[a affiché : ${contenu.embeds[0]?.title}]`);
}

/** Les sujets d'Eldia ont une réponse exacte et immédiate. Gemini sert pour tout le reste. */
function demandeReflexion({ sujet, seul }: Compris): boolean {
  return sujet !== 'chut' && !(seul && sujet !== 'inconnu' && estInfo(sujet));
}

/** Affiche « Rose écrit… » pendant qu'elle cherche. */
async function enEcrivant<T>({ channel }: Message, travail: Promise<T>): Promise<T> {
  const ecrire = () => void (channel.isSendable() && channel.sendTyping().catch(() => {}));
  ecrire();
  const rappel = setInterval(ecrire, 8000);
  return travail.finally(() => clearInterval(rappel));
}

/** En privé, le serveur que la personne partage avec Rose. */
async function serveurCommun(client: Client, personne: string): Promise<Guild | undefined> {
  for (const serveur of client.guilds.cache.values()) {
    if (await serveur.members.fetch(personne).catch(siAbsent)) return serveur;
  }
  return undefined;
}

/* ------------------------------------------------------------------- L'âge */

/** Google réserve Gemini aux adultes : Rose demande l'âge une fois, à la première question libre. */
function demandeAge(personne: string, enPublic: boolean) {
  return {
    content: [
      "Pour causer librement, j'ai besoin de Gemini, l'IA de Google, réservée aux personnes de 18 ans et plus.",
      "Votre nom ne lui est pas envoyé, mais Google peut relire nos échanges et s'en servir pour améliorer ses modèles : n'y mettez rien de personnel.",
      enPublic ? 'Après chaque réponse, je vous écoute encore 3 minutes dans ce salon, sans que vous redisiez mon nom.' : '',
    ]
      .filter(Boolean)
      .join(' '),
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`gemini:oui:${personne}`).setLabel("J'ai 18 ans ou plus").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`gemini:non:${personne}`).setLabel('Non merci').setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

export async function confirmerAge(
  interaction: ButtonInteraction,
  memoire: Memoire,
  cerveau: Cerveau | undefined,
  choix: string,
  personne: string,
): Promise<void> {
  const { message, user } = interaction;
  if (user.id !== personne) {
    await interaction.reply({
      content: `Ce choix revient à <@${personne}>. Pour me parler, commencez votre message par « Rose, ».`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (choix !== 'oui') {
    // Retenu jusqu'à demain, sans rien écrire : « non » peut vouloir dire « je suis mineur ».
    suivre(personne).refus = true;
    const serveur = interaction.guild ?? (await serveurCommun(interaction.client, personne));
    const entraide = serveur && salon(serveur, memoire, 'entraide');
    await interaction.update({
      content: `D'accord, sans Gemini. Je réponds toujours sur les règles, les projets et les rôles : dites « Rose, aide ».${
        entraide ? ` Pour cette question, demandez dans ${entraide}.` : ''
      }`,
      components: [],
    });
    return;
  }

  await interaction.update({ content: "C'est noté. Je réfléchis…", components: [] });
  const serveur = interaction.guild ?? (await serveurCommun(interaction.client, personne));
  if (serveur && !memoire.lire(serveur.id).majeurs.includes(personne)) {
    memoire.modifier(serveur.id, (d) => void d.majeurs.push(personne));
  }
  // Redemandée à Discord : elle a pu être modifiée ou supprimée sans que Rose le sache.
  const citee = message.reference?.messageId;
  const question = citee && (await message.channel.messages.fetch({ message: citee, force: true }).catch(siAbsent));
  if (!question || !serveur) {
    await interaction.editReply("C'est noté. Votre question n'est plus là : reposez-la-moi.");
    return;
  }
  await repondre({
    question,
    texte: question.content,
    suite: false,
    memoire,
    cerveau,
    envoyer: (contenu) => interaction.editReply(typeof contenu === 'string' ? contenu : { content: '', embeds: contenu.embeds ?? [] }),
  });
}

/** Une personne qui part n'a plus à figurer dans la liste. */
export function oublierAge(serveur: string, memoire: Memoire, personne: string): void {
  if (!memoire.lire(serveur).majeurs.includes(personne)) return;
  memoire.modifier(serveur, (d) => (d.majeurs = d.majeurs.filter((id) => id !== personne)));
}

/* -------------------------------------------------- Les réponses exactes */

const SIGNALER =
  "Sur le message concerné : clic droit ou appui long, **Applications**, **Signaler à l'équipe**. Pour en parler en privé avec l'équipe : `/ticket`, dans un salon du serveur.";
const CONFIDENCE =
  "Pour ça, l'équipe peut agir, pas moi : signalez un de ses messages, ou ouvrez un échange privé avec elle grâce à `/ticket`, dans un salon du serveur. Ce que vous m'en dites ne part pas chez Google.";

async function informer(sujet: Exclude<Info, 'signaler'>, serveur: Guild, memoire: Memoire, libre: boolean): Promise<Contenu> {
  const lieu = (cle: Parameters<typeof salon>[2]) => salon(serveur, memoire, cle)?.toString();

  switch (sujet) {
    case 'qui':
      return `Je suis Rose, le bot d'Eldia. J'accueille les nouveaux, je présente les projets, j'aide l'équipe à tenir le serveur, et j'aime bien causer. Mon code est ouvert : <${ELDIA.code}>`;
    case 'aide':
      // Dans un salon public, on ne montre que les commandes de tout le monde.
      return { embeds: [aide(new PermissionsBitField(), libre, memoire.lire(serveur.id).commandes)] };
    case 'regles':
      return `Le respect d'abord : on critique le code, jamais la personne, et toutes les questions sont permises. ${
        lieu('regles') ? `Le code de conduite est dans ${lieu('regles')}` : `Le code de conduite : <${ELDIA.conduite}>`
      }.`;
    case 'roles':
      return 'Tapez `/roles` dans un salon du serveur pour choisir vos domaines et vos langages.';
    case 'idee':
      return `Décrivez le problème : qui le rencontre, et comment font ces personnes aujourd'hui ? ${
        lieu('idees') ? `Le salon ${lieu('idees')} est là pour ça, ou` : 'Écrivez'
      } [sur GitHub](<${ELDIA.idee}>).`;
    case 'contribuer':
      return [
        '1. Choisissez un projet au code ouvert : « Rose, les projets ».',
        '2. Ouvrez une issue pour dire ce que vous voulez faire.',
        '3. Faites un fork, créez une branche et envoyez votre pull request.',
        `Une traduction ou un bug bien décrit comptent autant que du code. [Le guide complet](<${ELDIA.guide}>).`,
      ].join('\n');
    case 'github':
      return "Dans un salon du serveur, tapez `/github` : vous reliez votre compte, et les autres peuvent voir votre profil. Pour voir celui d'un membre, ajoutez son nom après la commande.";
    case 'projets':
      return projets();
  }
}

async function projets(): Promise<Contenu> {
  const depots = await depotsPublics();
  const lignes = depots
    .slice(0, 15)
    .map((d) => `**[${d.nom}](${d.adresse})**${d.langage ? ` (${d.langage})` : ''}${d.description ? ` : ${d.description}` : ''}`);
  return {
    embeds: [
      {
        color: ELDIA.couleur,
        title: 'Les projets au code ouvert',
        url: ELDIA.page,
        description: couper(
          lignes.length ? lignes.join('\n') : `GitHub ne répond pas. La liste est sur [la page d'Eldia](${ELDIA.page}).`,
          3800,
        ).concat(`\n\n[Toutes les réalisations des membres](${ELDIA.realisations})`),
      },
    ],
  };
}
