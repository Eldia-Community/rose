/**
 * Avertir, mettre en sourdine, expulser et bannir. Les mêmes règles valent pour
 * les commandes, pour le tableau de bord et pour Rose quand elle agit seule.
 */
import type { Guild, GuildMember, User } from 'discord.js';
import type { Memoire } from './memoire.ts';
import { couper, ecrireEnPrive, journaliser, siAbsent } from './serveur.ts';

/** Une décision impossible. Le message s'adresse à la personne qui la demande. */
export class Refus extends Error {}

export interface Decision {
  memoire: Memoire;
  /** Qui décide. Pour une sanction automatique, c'est Rose. */
  auteur: GuildMember;
  motif: string;
  /** Une phrase en plus dans le message privé. */
  conseil?: string | undefined;
}

/* ------------------------------------------------------------ Qui peut qui */

const TROP_HAUT =
  'Je ne peux pas agir sur cette personne : elle est administratrice, ou son rôle est au-dessus du mien. Montez « Rose » dans la liste des rôles du serveur.';

export function verifier(auteur: GuildMember, cible: GuildMember): void {
  if (cible.id === cible.client.user.id) throw new Refus('Je ne peux pas agir contre moi-même.');
  if (cible.id === auteur.id) throw new Refus('Vous ne pouvez pas vous viser vous-même.');
  if (cible.id === cible.guild.ownerId) throw new Refus('Cette personne possède le serveur, on ne peut pas la viser.');
  const proprietaire = auteur.id === auteur.guild.ownerId;
  if (!proprietaire && cible.roles.highest.comparePositionTo(auteur.roles.highest) >= 0) {
    // Quand Rose agit seule, c'est l'équipe qui lit ce message.
    throw new Refus(auteur.id === auteur.client.user.id ? TROP_HAUT : `${cible.displayName} a un rôle égal ou supérieur au vôtre.`);
  }
}

function noter(serveur: Guild, { memoire, auteur, motif }: Decision, titre: string, cible: User): Promise<void> {
  return journaliser(serveur, memoire, {
    title: titre,
    fields: [
      { name: 'Personne', value: `${cible} (${cible.username})`, inline: true },
      { name: 'Par', value: `${auteur}`, inline: true },
      { name: 'Raison', value: motif },
    ],
  });
}

/** Le motif du journal d'audit de Discord, qui s'arrête à 512 caractères. */
const audit = ({ auteur, motif }: Decision) => couper(`${auteur.user.username} : ${motif}`, 512);

/* --------------------------------------------------------------- Décisions */

export interface Avertie {
  total: number;
  prevenu: boolean;
  /** Ce que ce nombre d'avertissements a déclenché, d'après les réglages. */
  suite: 'sourdine' | 'expulsion' | null;
}

export async function avertir(cible: GuildMember, decision: Decision): Promise<Avertie> {
  const { memoire, auteur, motif } = decision;
  const { guild: serveur, user } = cible;
  verifier(auteur, cible);
  memoire.modifier(serveur.id, (d) =>
    (d.avertissements[user.id] ??= []).push({ raison: motif, par: auteur.id, date: new Date().toISOString() }),
  );
  const total = memoire.lire(serveur.id).avertissements[user.id]!.length;
  const prevenu = await ecrireEnPrive(user, `Vous avez reçu un avertissement sur ${serveur.name}.\nRaison : ${motif}`);
  await noter(serveur, decision, `Avertissement n° ${total}`, user);
  return { total, prevenu, suite: await enchainer(cible, memoire, total) };
}

/** Applique la suite prévue pour ce nombre d'avertissements. Si Rose ne peut pas, l'avertissement reste. */
async function enchainer(cible: GuildMember, memoire: Memoire, total: number): Promise<Avertie['suite']> {
  const { sourdine, expulsion } = memoire.lire(cible.guild.id).reglages;
  const decision = { memoire, auteur: cible.guild.members.me!, motif: `${total} avertissements` };
  try {
    if (expulsion.actif && total === expulsion.avertissements) {
      await expulser(cible, decision);
      return 'expulsion';
    }
    if (sourdine.actif && total === sourdine.avertissements) {
      await mettreEnSourdine(cible, sourdine.heures * 3600, decision);
      return 'sourdine';
    }
  } catch (erreur) {
    if (!(erreur instanceof Refus)) throw erreur;
  }
  return null;
}

export function retirerAvertissement(serveur: Guild, memoire: Memoire, personne: string, numero: number): boolean {
  if (!memoire.lire(serveur.id).avertissements[personne]?.[numero - 1]) return false;
  memoire.modifier(serveur.id, (d) => {
    d.avertissements[personne]!.splice(numero - 1, 1);
    if (!d.avertissements[personne]!.length) delete d.avertissements[personne];
  });
  return true;
}

/** Zéro seconde lève la sourdine. */
export async function mettreEnSourdine(
  cible: GuildMember,
  secondes: number,
  decision: Decision,
): Promise<{ fin: number | null; prevenu: boolean }> {
  const { guild: serveur, user } = cible;
  verifier(decision.auteur, cible);
  if (!cible.moderatable) throw new Refus(TROP_HAUT);
  await cible.timeout(secondes ? secondes * 1000 : null, audit(decision));
  if (!secondes) {
    await noter(serveur, decision, 'Sourdine levée', user);
    return { fin: null, prevenu: true };
  }
  const fin = Math.floor(Date.now() / 1000) + secondes;
  const prevenu = await ecrireEnPrive(
    user,
    [`Vous ne pouvez plus écrire sur ${serveur.name} jusqu'au <t:${fin}:f>.`, `Raison : ${decision.motif}`, decision.conseil]
      .filter(Boolean)
      .join('\n'),
  );
  await noter(serveur, decision, `Sourdine jusqu'au <t:${fin}:f>`, user);
  return { fin, prevenu };
}

export async function expulser(cible: GuildMember, decision: Decision): Promise<{ prevenu: boolean }> {
  const { guild: serveur, user } = cible;
  verifier(decision.auteur, cible);
  if (!cible.kickable) throw new Refus(TROP_HAUT);
  // Après l'expulsion, Rose ne partage plus de serveur avec cette personne : on prévient avant.
  const prevenu = await ecrireEnPrive(
    user,
    `L'équipe vous a fait sortir du serveur ${serveur.name}. Vous pourrez revenir avec une invitation.\nRaison : ${decision.motif}`,
  );
  await cible.kick(audit(decision));
  await noter(serveur, decision, 'Expulsion', user);
  return { prevenu };
}

/** Bannit aussi une personne qui n'est pas, ou plus, sur le serveur. */
export async function bannir(
  serveur: Guild,
  personne: User,
  cible: GuildMember | null,
  effacer: number,
  decision: Decision,
): Promise<{ prevenu: boolean | null }> {
  if (cible) verifier(decision.auteur, cible);
  if (cible && !cible.bannable) throw new Refus(TROP_HAUT);
  const prevenu =
    cible &&
    (await ecrireEnPrive(
      personne,
      `L'équipe vous a fait sortir du serveur ${serveur.name} et vous ne pourrez plus y revenir.\nRaison : ${decision.motif}`,
    ));
  await serveur.bans.create(personne.id, { reason: audit(decision), deleteMessageSeconds: effacer });
  await noter(serveur, decision, 'Bannissement', personne);
  return { prevenu };
}

export async function debannir(serveur: Guild, personne: User, decision: Decision): Promise<void> {
  // Sans « force », discord.js garderait une ancienne liste en mémoire.
  const banni = await serveur.bans.fetch({ user: personne.id, force: true }).catch(siAbsent);
  if (!banni) throw new Refus(`${personne.username} n'est pas dans la liste des personnes bannies.`);
  await serveur.bans.remove(personne.id, audit(decision));
  await noter(serveur, decision, 'Bannissement levé', personne);
}
