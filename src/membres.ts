/** La liste complète des membres. Discord ne la donne en entier qu'une fois toutes les 30 secondes. */
import type { Collection, Guild, GuildMember } from 'discord.js';

const DIX_MINUTES = 10 * 60_000;
const lectures = new Map<string, { date: number; travail: Promise<void> }>();

export async function tousLesMembres(serveur: Guild): Promise<Collection<string, GuildMember>> {
  let lecture = lectures.get(serveur.id);
  if (!lecture || Date.now() - lecture.date > DIX_MINUTES) {
    lecture = { date: Date.now(), travail: lire(serveur) };
    lectures.set(serveur.id, lecture);
  }
  await lecture.travail;
  return serveur.members.cache;
}

/** Entre deux lectures, Discord annonce chaque changement. Celle-ci rattrape ceux qu'une coupure aurait cachés. */
async function lire(serveur: Guild): Promise<void> {
  try {
    const presents = await serveur.members.fetch();
    serveur.members.cache.sweep((m) => !presents.has(m.id));
  } catch (erreur) {
    console.error('Liste des membres :', erreur);
  }
}
