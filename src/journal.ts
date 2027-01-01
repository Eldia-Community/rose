/**
 * Ce que les autres font sur le serveur, noté dans le salon « journal » : les
 * décisions prises sans passer par Rose et, si l'équipe le demande, les messages
 * supprimés ou modifiés.
 */
import {
  type APIEmbed,
  type AuditLogChange,
  AuditLogEvent,
  type Guild,
  type GuildAuditLogsEntry,
  type Message,
  type PartialMessage,
} from 'discord.js';
import type { Memoire } from './memoire.ts';
import { compte, couper, estReserve, journaliser } from './serveur.ts';

/** Raconte une ligne du journal d'audit de Discord, ou null si elle n'a rien d'utile. */
export function raconter(entree: GuildAuditLogsEntry, moi: string): APIEmbed | null {
  const { action, changes, reason, executorId, targetId } = entree;
  // Rose note déjà ses propres actions. Et choisir soi-même un rôle n'est pas une décision de l'équipe.
  if (!executorId || executorId === moi || executorId === targetId) return null;

  const valeur = (cle: string): AuditLogChange | undefined => changes.find((c) => c.key === cle);
  const nom = () => String(valeur('name')?.new ?? valeur('name')?.old ?? 'sans nom');
  const par = { name: 'Par', value: `<@${executorId}>`, inline: true };
  const personne = { name: 'Personne', value: nommer(entree), inline: true };
  const sur = (title: string): APIEmbed => ({
    title,
    fields: [personne, par, ...(reason ? [{ name: 'Raison', value: couper(reason, 1000) }] : [])],
  });
  const chose = (title: string, value: string): APIEmbed => ({ title, fields: [{ name: 'Nom', value, inline: true }, par] });

  switch (action) {
    case AuditLogEvent.MemberKick:
      return sur('Expulsion');
    case AuditLogEvent.MemberBanAdd:
      return sur('Bannissement');
    case AuditLogEvent.MemberBanRemove:
      return sur('Bannissement levé');
    case AuditLogEvent.MemberUpdate: {
      const sourdine = valeur('communication_disabled_until');
      if (!sourdine) return null;
      const fin = Date.parse(String(sourdine.new ?? ''));
      return sur(fin > Date.now() ? `Sourdine jusqu'au <t:${Math.floor(fin / 1000)}:f>` : 'Sourdine levée');
    }
    case AuditLogEvent.MemberRoleUpdate: {
      const roles = (cle: '$add' | '$remove') =>
        ((valeur(cle)?.new ?? []) as unknown as { id: string }[]).map((r) => `<@&${r.id}>`).join(', ');
      const [donnes, retires] = [roles('$add'), roles('$remove')];
      if (!donnes && !retires) return null;
      return {
        title: donnes && retires ? 'Rôles modifiés' : donnes ? 'Rôle donné' : 'Rôle retiré',
        fields: [
          personne,
          par,
          ...(donnes ? [{ name: 'Donné', value: donnes }] : []),
          ...(retires ? [{ name: 'Retiré', value: retires }] : []),
        ],
      };
    }
    case AuditLogEvent.MessageDelete: {
      const { count, channel } = entree.extra as unknown as { count: number; channel: { id: string } };
      return {
        title: 'Messages supprimés',
        fields: [personne, par, { name: 'Combien', value: `${compte(Number(count), 'message')} dans <#${channel.id}>` }],
      };
    }
    case AuditLogEvent.BotAdd:
      return sur('Bot ajouté');
    case AuditLogEvent.ChannelCreate:
      return chose('Salon créé', nom());
    case AuditLogEvent.ChannelDelete:
      return chose('Salon supprimé', nom());
    case AuditLogEvent.RoleCreate:
      return chose('Rôle créé', nom());
    case AuditLogEvent.RoleDelete:
      return chose('Rôle supprimé', nom());
    case AuditLogEvent.WebhookCreate:
      return chose('Webhook créé', nom());
    default:
      return null;
  }
}

function nommer({ target, targetId }: GuildAuditLogsEntry): string {
  const nom = (target as { username?: string } | null)?.username;
  return `<@${targetId}>${nom ? ` (${nom})` : ''}`;
}

export async function suivreEquipe(entree: GuildAuditLogsEntry, serveur: Guild, memoire: Memoire): Promise<void> {
  if (!memoire.lire(serveur.id).reglages.journal.equipe) return;
  const recit = raconter(entree, serveur.client.user.id);
  if (recit) await journaliser(serveur, memoire, recit);
}

/** Un message supprimé, ou modifié quand `apres` est donné. */
export async function suivreMessage(avant: Message | PartialMessage, memoire: Memoire, apres?: Message): Promise<void> {
  if (avant.partial || !avant.inGuild() || avant.author.bot || avant.system) return;
  const { guild: serveur, author, content, attachments, channel } = avant;
  if (!memoire.lire(serveur.id).reglages.journal.messages) return;
  // Discord signale aussi l'aperçu d'un lien ou une épingle : le texte, lui, n'a pas bougé.
  if (apres ? apres.content === content : !content && !attachments.size) return;
  const lieu = channel.isThread() ? channel.parent : channel;
  if (!lieu || estReserve(serveur, memoire, lieu)) return;

  await journaliser(serveur, memoire, {
    title: apres ? 'Message modifié' : 'Message supprimé',
    url: apres?.url,
    fields: [
      { name: 'Écrit par', value: `${author} (${author.username})`, inline: true },
      { name: 'Salon', value: `${channel}`, inline: true },
      { name: apres ? 'Avant' : 'Texte', value: couper(content, 1000) || '(sans texte)' },
      ...(apres ? [{ name: 'Après', value: couper(apres.content, 1000) || '(sans texte)' }] : []),
      ...(attachments.size && !apres ? [{ name: 'Fichiers', value: couper(attachments.map((f) => f.name).join(', '), 1000) }] : []),
    ],
  });
}
