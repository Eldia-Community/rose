/** Publier une annonce, tout de suite ou à une date choisie dans le tableau de bord. */
import { type Guild, type Message, PermissionFlagsBits as P } from 'discord.js';
import type { AnnonceProgrammee, Memoire } from './memoire.ts';
import { ELDIA } from './modele.ts';
import { Refus } from './sanctions.ts';
import { couper, expliquer, journaliser, role, salon, type SalonTexte } from './serveur.ts';

export interface Annonce {
  titre: string;
  texte: string;
  /** Prévenir les personnes qui ont le rôle Membre. */
  notifier: boolean;
  /** L'identifiant du salon. Par défaut, celui des annonces. */
  salon?: string;
  /** Qui l'a écrite. */
  auteur: string;
}

/** Le salon demandé, si Rose peut y écrire. */
export function salonOuvert(serveur: Guild, id: string): SalonTexte | undefined {
  const trouve = serveur.channels.cache.get(id);
  const moi = serveur.members.me;
  if (!moi || !trouve || trouve.isThread() || trouve.isVoiceBased() || !trouve.isTextBased()) return undefined;
  return trouve.permissionsFor(moi).has([P.ViewChannel, P.SendMessages, P.EmbedLinks]) ? trouve : undefined;
}

export async function annoncer(serveur: Guild, memoire: Memoire, annonce: Annonce): Promise<Message> {
  const lieu = annonce.salon ? salonOuvert(serveur, annonce.salon) : salon(serveur, memoire, 'annonces');
  if (!lieu) throw new Refus("Le salon des annonces n'existe pas, ou je ne peux pas y écrire.");
  const membre = annonce.notifier ? role(serveur, memoire, 'membre') : undefined;
  return lieu.send({
    content: membre?.toString(),
    allowedMentions: { roles: membre ? [membre.id] : [] },
    embeds: [
      {
        color: ELDIA.couleur,
        title: annonce.titre,
        description: annonce.texte,
        footer: { text: `Annonce de ${annonce.auteur}` },
      },
    ],
  });
}

const UNE_SEMAINE = 7 * 24 * 3600_000;
/** Après une panne, une annonce part encore avec ce retard. Au-delà, elle n'a plus de sens. */
const RETARD = 6 * 3600_000;

/**
 * Publie ce qui est dû. Tout est retiré de la liste d'un coup, avant le premier
 * envoi : même si deux passages se croisent, une annonce ne part jamais deux fois.
 */
export async function publierDues(serveur: Guild, memoire: Memoire, maintenant = Date.now()): Promise<void> {
  const due = (a: AnnonceProgrammee) => Date.parse(a.quand) <= maintenant;
  const dues = memoire.lire(serveur.id).annonces.filter(due);
  if (!dues.length) return;
  memoire.modifier(serveur.id, (d) => {
    d.annonces = d.annonces.flatMap((a) => {
      if (!due(a)) return a;
      return a.chaqueSemaine ? { ...a, quand: prochaine(a.quand, maintenant) } : [];
    });
  });
  for (const annonce of dues) {
    const retard = maintenant - Date.parse(annonce.quand);
    try {
      if (retard > RETARD) throw new Refus("j'étais éteinte à ce moment-là");
      await annoncer(serveur, memoire, { ...annonce, auteur: await nomDe(serveur, annonce) });
    } catch (erreur) {
      console.error('Annonce :', erreur);
      // Le texte est recopié : l'équipe peut la publier à la main.
      await journaliser(serveur, memoire, {
        title: couper(`Annonce non publiée : ${annonce.titre}`, 256),
        description: `Prévue <t:${Math.floor(Date.parse(annonce.quand) / 1000)}:f>. Raison : ${expliquer(erreur)}.\n\n${couper(annonce.texte, 3500)}`,
      });
    }
  }
}

function prochaine(quand: string, maintenant: number): string {
  const semaines = Math.floor((maintenant - Date.parse(quand)) / UNE_SEMAINE) + 1;
  return new Date(Date.parse(quand) + semaines * UNE_SEMAINE).toISOString();
}

async function nomDe(serveur: Guild, { par }: AnnonceProgrammee): Promise<string> {
  const membre = await serveur.members.fetch(par).catch(() => null);
  return membre?.displayName ?? "l'équipe";
}
