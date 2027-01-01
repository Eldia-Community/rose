/** Toutes les commandes : ce que Discord propose, et qui y répond. */
import { type ChatInputCommandInteraction, type Guild } from 'discord.js';
import type { Cerveau } from '../cerveau.ts';
import type { Memoire } from '../memoire.ts';
import type { Tableau } from '../web/tableau.ts';
import * as communaute from './communaute.ts';
import * as github from './github.ts';
import * as modele from './modele.ts';
import * as moderation from './moderation.ts';
import * as perso from './perso.ts';
import * as salon from './salon.ts';
import * as tableauDeBord from './tableau.ts';
import * as ticket from './ticket.ts';

export interface Outils {
  memoire: Memoire;
  cerveau?: Cerveau | undefined;
  tableau?: Tableau | undefined;
}

type Interaction = ChatInputCommandInteraction<'cached'>;

const COMMANDES = new Map<string, (interaction: Interaction, outils: Outils) => Promise<void>>([
  ['aide', (i, { memoire, cerveau }) => communaute.executerAide(i, memoire, !!cerveau)],
  ['modele', (i, { memoire }) => modele.executer(i, memoire)],
  ['roles', (i, { memoire }) => communaute.executerRoles(i, memoire)],
  ['projet', (i, { memoire }) => communaute.executerProjet(i, memoire)],
  ['github', (i, { memoire, tableau }) => github.executer(i, memoire, tableau)],
  ['annonce', (i) => communaute.executerAnnonce(i)],
  ['ticket', (i, { memoire }) => ticket.executer(i, memoire)],
  ['salon', (i, { memoire }) => salon.executer(i, memoire)],
  ['tableau', (i, { tableau }) => tableauDeBord.executer(i, tableau)],
  ...moderation.definitions.map((d) => [d.name, (i: Interaction, { memoire }: Outils) => moderation.executer(i, memoire)] as const),
]);

const DEFINITIONS = [
  communaute.definitionAide,
  communaute.definitionProjet,
  communaute.definitionRoles,
  github.definition,
  github.definitionMenu,
  ticket.definition,
  communaute.definitionSignaler,
  tableauDeBord.definition,
  communaute.definitionAnnonce,
  salon.definition,
  modele.definition,
  ...moderation.definitions,
].map((definition) => definition.toJSON());

/** Les noms que l'équipe ne peut pas reprendre pour ses propres commandes. */
export const NOMS: readonly string[] = [...COMMANDES.keys()];

/** Une commande inconnue de Rose vient de l'équipe. */
export async function executerCommande(interaction: Interaction, outils: Outils): Promise<void> {
  const commande = COMMANDES.get(interaction.commandName);
  await (commande ? commande(interaction, outils) : perso.executer(interaction, outils.memoire));
}

/** Dit à Discord quelles commandes proposer. À refaire quand l'équipe change les siennes. */
export async function enregistrerCommandes(serveur: Guild, memoire: Memoire): Promise<void> {
  // Rose a pu apprendre depuis une commande du même nom : Discord refuserait toute la liste.
  const siennes = memoire.lire(serveur.id).commandes.filter(({ nom }) => !NOMS.includes(nom));
  await serveur.commands.set([...DEFINITIONS, ...perso.definitions(siennes)]);
}
