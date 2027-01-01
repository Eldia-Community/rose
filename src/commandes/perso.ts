/** Les commandes écrites par l'équipe dans le tableau de bord : un nom, une réponse. */
import { type ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import type { CommandePerso, Memoire } from '../memoire.ts';
import { Refus } from '../sanctions.ts';

export const MAXIMUM = 30;

export const definitions = (commandes: readonly CommandePerso[]) =>
  commandes.map(({ nom, description }) => new SlashCommandBuilder().setName(nom).setDescription(description).toJSON());

export async function executer(interaction: ChatInputCommandInteraction<'cached'>, memoire: Memoire): Promise<void> {
  const commande = memoire.lire(interaction.guild.id).commandes.find((c) => c.nom === interaction.commandName);
  if (commande) await interaction.reply(commande.texte);
}

/** Remet en forme une liste venue du tableau de bord, ou dit ce qui ne va pas. */
export function verifier(brutes: unknown, reserves: readonly string[]): CommandePerso[] {
  if (!Array.isArray(brutes)) throw new Refus('La liste des commandes est illisible.');
  if (brutes.length > MAXIMUM) throw new Refus(`${MAXIMUM} commandes au plus.`);
  const commandes = brutes.map((brute: unknown) => {
    const champ = (cle: string) => {
      const valeur = (brute as Record<string, unknown> | null)?.[cle];
      return typeof valeur === 'string' ? valeur.trim() : '';
    };
    const nom = champ('nom').replace(/^\//, '').toLowerCase();
    const description = champ('description');
    const texte = champ('texte');
    if (!/^[-_\p{L}\p{N}]{1,32}$/u.test(nom)) {
      throw new Refus(`« ${nom || 'sans nom'} » ne convient pas : 32 lettres ou chiffres au plus, sans espace.`);
    }
    if (reserves.includes(nom)) throw new Refus(`/${nom} existe déjà, c'est une de mes commandes.`);
    if (!description || description.length > 100) throw new Refus(`/${nom} : la description doit faire de 1 à 100 caractères.`);
    if (!texte || texte.length > 2000) throw new Refus(`/${nom} : la réponse doit faire de 1 à 2000 caractères.`);
    return { nom, description, texte };
  });
  const doublon = commandes.find((c, i) => commandes.findIndex((autre) => autre.nom === c.nom) !== i);
  if (doublon) throw new Refus(`/${doublon.nom} est dans la liste deux fois.`);
  return commandes;
}
