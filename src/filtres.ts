/**
 * Les règles AutoMod de Discord : elles bloquent un message avant qu'il soit
 * publié, même si Rose est éteinte. Leur état se lit toujours chez Discord, où
 * l'équipe peut aussi les changer à la main.
 */
import {
  AutoModerationActionType,
  AutoModerationRuleEventType,
  type AutoModerationRule,
  AutoModerationRuleTriggerType as Type,
  type Guild,
} from 'discord.js';
import type { Memoire } from './memoire.ts';
import { PROTECTIONS, type ProtectionPlan } from './modele.ts';
import { role, salon } from './serveur.ts';

export interface Filtres {
  spam: boolean;
  mentions: boolean;
  /** Bloquer les liens vers d'autres serveurs Discord. */
  invitations: boolean;
  mots: string[];
}

const MOTS = 'Eldia : mots interdits';
const INVITATIONS = 'Eldia : invitations vers d’autres serveurs';
const ADRESSES = ['discord.gg/', 'discord.com/invite/', 'discordapp.com/invite/'];
/** Les limites de Discord. */
const MOTS_MAX = 1000;
const MOT_MAX = 60;

/** Ce que Rose règle, et les noms des autres règles actives, qu'elle laisse telles quelles. */
export async function lireFiltres(serveur: Guild): Promise<{ filtres: Filtres; autres: string[] }> {
  const regles = [...(await serveur.autoModerationRules.fetch()).values()];
  const allumee = (type: Type) => regles.some((r) => r.triggerType === type && r.enabled);
  const mots = nommee(serveur, regles, MOTS);
  const invitations = nommee(serveur, regles, INVITATIONS);
  return {
    filtres: {
      spam: allumee(Type.Spam),
      mentions: allumee(Type.MentionSpam),
      invitations: !!invitations?.enabled,
      mots: mots?.enabled ? [...mots.triggerMetadata.keywordFilter] : [],
    },
    autres: regles
      .filter((r) => r.enabled && r !== mots && r !== invitations && r.triggerType !== Type.Spam && r.triggerType !== Type.MentionSpam)
      .map((r) => r.name),
  };
}

/** « arnaque » bloque ce mot seul, « arnaqu* » bloque aussi tous ceux qui commencent ainsi. */
export function nettoyerMots(mots: readonly string[]): string[] {
  const propres = mots.map((m) => m.toLowerCase().replace(/\s+/g, ' ').trim()).filter((m) => m.replaceAll('*', '').trim().length > 1);
  return [...new Set(propres)].filter((m) => m.length <= MOT_MAX).slice(0, MOTS_MAX);
}

export async function appliquerFiltres(serveur: Guild, memoire: Memoire, voulus: Filtres, raison: string): Promise<void> {
  const regles = [...(await serveur.autoModerationRules.fetch()).values()];

  for (const plan of PROTECTIONS) {
    const voulu = plan.type === Type.Spam ? voulus.spam : voulus.mentions;
    const existante = regles.find((r) => r.triggerType === plan.type);
    if (existante && existante.enabled !== voulu) await existante.edit({ enabled: voulu, reason: raison });
    if (!existante && voulu) await creerProtection(serveur, memoire, plan, raison);
  }

  const mots = nettoyerMots(voulus.mots);
  await reglerMotsCles(serveur, memoire, nommee(serveur, regles, MOTS), mots.length > 0, {
    nom: MOTS,
    mots,
    permis: [],
    message: "Ce message contient un mot que l'équipe a interdit, il n'a pas été envoyé.",
    raison,
  });
  // Les invitations vers Eldia restent permises.
  const siennes = voulus.invitations ? [...(await serveur.invites.fetch()).keys()] : [];
  await reglerMotsCles(serveur, memoire, nommee(serveur, regles, INVITATIONS), voulus.invitations, {
    nom: INVITATIONS,
    mots: ADRESSES.map((a) => `*${a}*`),
    permis: siennes.slice(0, 100).map((code) => `*${code}*`),
    message: "Les liens vers d'autres serveurs Discord ne sont pas permis ici. Demandez d'abord à l'équipe.",
    raison,
  });
}

/** Une règle de Rose, retrouvée par son nom. */
function nommee(serveur: Guild, regles: readonly AutoModerationRule[], nom: string): AutoModerationRule | undefined {
  return regles.find((r) => r.triggerType === Type.Keyword && r.name === nom && r.creatorId === serveur.client.user.id);
}

interface MotsCles {
  nom: string;
  mots: string[];
  permis: string[];
  message: string;
  raison: string;
}

async function reglerMotsCles(
  serveur: Guild,
  memoire: Memoire,
  existante: AutoModerationRule | undefined,
  voulue: boolean,
  { nom, mots, permis, message, raison }: MotsCles,
): Promise<void> {
  if (!voulue) {
    if (existante) await existante.delete(raison);
    return;
  }
  const triggerMetadata = { keywordFilter: mots, allowList: permis };
  if (existante) await existante.edit({ triggerMetadata, enabled: true, reason: raison });
  else {
    await serveur.autoModerationRules.create({
      ...commun(serveur, memoire, message),
      name: nom,
      triggerType: Type.Keyword,
      triggerMetadata,
      reason: raison,
    });
  }
}

/** Crée les protections du plan qui manquent. Discord n'en accepte qu'une de chaque type : on garde celle qui existe. */
export async function proteger(serveur: Guild, memoire: Memoire, raison: string): Promise<number> {
  const presentes = await serveur.autoModerationRules.fetch();
  const manquantes = PROTECTIONS.filter((plan) => !presentes.some((regle) => regle.triggerType === plan.type));
  for (const plan of manquantes) await creerProtection(serveur, memoire, plan, raison);
  return manquantes.length;
}

async function creerProtection(serveur: Guild, memoire: Memoire, plan: ProtectionPlan, raison: string): Promise<void> {
  await serveur.autoModerationRules.create({
    ...commun(serveur, memoire, plan.message),
    name: plan.nom,
    triggerType: plan.type,
    triggerMetadata:
      plan.type === Type.MentionSpam ? { mentionTotalLimit: plan.mentions, mentionRaidProtectionEnabled: true } : undefined,
    reason: raison,
  });
}

/** Le message bloqué est montré à l'équipe, et l'équipe n'est jamais bloquée. */
function commun(serveur: Guild, memoire: Memoire, message: string) {
  const alertes = salon(serveur, memoire, 'moderation');
  return {
    eventType: AutoModerationRuleEventType.MessageSend,
    actions: [
      { type: AutoModerationActionType.BlockMessage, metadata: { customMessage: message } },
      ...(alertes ? [{ type: AutoModerationActionType.SendAlertMessage, metadata: { channel: alertes } }] : []),
    ],
    enabled: true,
    exemptRoles: [role(serveur, memoire, 'responsable'), role(serveur, memoire, 'moderation')].filter((r) => r !== undefined),
  };
}
