/** Fermer un salon, le rouvrir comme il était, ou ralentir les messages. */
import { type GuildMember, OverwriteType, PermissionFlagsBits as P, type PermissionOverwrites, type Role } from 'discord.js';
import type { Memoire, Verrou } from './memoire.ts';
import { Refus } from './sanctions.ts';
import { couper, duree, journaliser, role, type SalonTexte } from './serveur.ts';

const audit = ({ user }: GuildMember, quoi: string) => couper(`${user.username} : ${quoi}`, 512);

const etat = (regle: PermissionOverwrites | undefined, droit: bigint): boolean | null =>
  regle?.allow.has(droit) ? true : regle?.deny.has(droit) ? false : null;

/** L'équipe et Rose écrivent encore, les autres lisent. */
export async function fermer(lieu: SalonTexte, memoire: Memoire, auteur: GuildMember, motif: string): Promise<void> {
  const { guild: serveur } = lieu;
  if (memoire.lire(serveur.id).verrous[lieu.id]) throw new Refus('Ce salon est déjà fermé.');

  const equipe = [role(serveur, memoire, 'moderation'), role(serveur, memoire, 'responsable')].filter((r) => r !== undefined);
  const decide = (r: Role) => equipe.includes(r) || r.permissions.any([P.ManageMessages, P.ModerateMembers]);
  // Un rôle à qui ce salon donne la parole doit aussi se taire. Les rôles des bots, eux, ne bougent pas.
  const nommes = lieu.permissionOverwrites.cache
    .filter((r) => r.type === OverwriteType.Role)
    .map((r) => serveur.roles.cache.get(r.id))
    .filter((r) => r !== undefined && !r.managed);
  const membre = role(serveur, memoire, 'membre');
  const roles = new Set([...equipe, ...nommes, ...(membre ? [membre] : []), serveur.roles.everyone] as Role[]);

  const cibles = [
    // Rose d'abord : elle doit encore pouvoir écrire quand le salon se ferme.
    { id: serveur.client.user.id, type: OverwriteType.Member, parole: true },
    ...[...roles].map((r) => ({ id: r.id, type: OverwriteType.Role, parole: decide(r) })),
  ].sort((a, b) => Number(b.parole) - Number(a.parole));

  const verrous: Verrou[] = cibles.map(({ id, type }) => {
    const regle = lieu.permissionOverwrites.cache.get(id);
    return { id, type, ecrire: etat(regle, P.SendMessages), fils: etat(regle, P.SendMessagesInThreads), absent: !regle };
  });
  memoire.modifier(serveur.id, (d) => (d.verrous[lieu.id] = verrous));
  try {
    for (const { id, type, parole } of cibles) {
      const droits = { SendMessages: parole, SendMessagesInThreads: parole };
      await lieu.permissionOverwrites.edit(id, droits, { type, reason: audit(auteur, 'salon fermé') });
    }
  } catch (erreur) {
    await remettre(lieu, memoire, auteur);
    throw erreur;
  }
  await lieu.send(`L'équipe ferme ce salon pour le moment.${motif ? `\nRaison : ${motif}` : ''}`);
  await journaliser(serveur, memoire, {
    title: 'Salon fermé',
    fields: [
      { name: 'Salon', value: `${lieu}`, inline: true },
      { name: 'Par', value: `${auteur}`, inline: true },
      ...(motif ? [{ name: 'Raison', value: motif }] : []),
    ],
  });
}

export async function rouvrir(lieu: SalonTexte, memoire: Memoire, auteur: GuildMember): Promise<void> {
  if (!memoire.lire(lieu.guild.id).verrous[lieu.id]) {
    throw new Refus("Ce salon n'est pas fermé, ou ce n'est pas moi qui l'ai fermé.");
  }
  await remettre(lieu, memoire, auteur);
  await lieu.send('Le salon est rouvert.');
  await journaliser(lieu.guild, memoire, {
    title: 'Salon rouvert',
    fields: [
      { name: 'Salon', value: `${lieu}`, inline: true },
      { name: 'Par', value: `${auteur}`, inline: true },
    ],
  });
}

/** Rend à chaque rôle le droit d'écrire qu'il avait. */
async function remettre(lieu: SalonTexte, memoire: Memoire, auteur: GuildMember): Promise<void> {
  const reason = audit(auteur, 'salon rouvert');
  // Rose en dernier : sans le droit d'écrire, elle ne pourrait plus le rendre aux autres.
  for (const { id, type, ecrire, fils, absent } of (memoire.lire(lieu.guild.id).verrous[lieu.id] ?? []).toReversed()) {
    // Un rôle a pu être supprimé entre-temps.
    if (type === OverwriteType.Role && !lieu.guild.roles.cache.has(id)) continue;
    if (absent) await lieu.permissionOverwrites.delete(id, reason);
    else await lieu.permissionOverwrites.edit(id, { SendMessages: ecrire, SendMessagesInThreads: fils }, { type, reason });
  }
  memoire.modifier(lieu.guild.id, (d) => void delete d.verrous[lieu.id]);
}

/** Zéro seconde enlève l'attente. */
export async function ralentir(lieu: SalonTexte, memoire: Memoire, auteur: GuildMember, secondes: number): Promise<void> {
  await lieu.setRateLimitPerUser(secondes, audit(auteur, 'attente entre deux messages'));
  await journaliser(lieu.guild, memoire, {
    title: secondes ? 'Salon ralenti' : 'Salon remis à sa vitesse',
    fields: [
      { name: 'Salon', value: `${lieu}`, inline: true },
      { name: 'Par', value: `${auteur}`, inline: true },
      ...(secondes ? [{ name: 'Attente entre deux messages', value: duree(secondes) }] : []),
    ],
  });
}
