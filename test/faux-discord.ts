/**
 * Un Discord de poche pour essayer Rose sans jeton ni vrai serveur : l'API HTTP
 * et la connexion temps réel, avec les mêmes refus que le vrai (permissions,
 * hiérarchie des rôles, tailles maximales). Le calcul des permissions suit la
 * documentation de Discord et non discord.js, pour vérifier l'un par l'autre.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Client, PermissionFlagsBits as P } from 'discord.js';
import { type WebSocket, WebSocketServer } from 'ws';
import type { Cerveau } from '../src/cerveau.ts';
import { Memoire } from '../src/memoire.ts';
import { PERMISSIONS_ROSE } from '../src/modele.ts';
import { creerRose, preparerApplication } from '../src/rose.ts';
import type { Tableau } from '../src/web/tableau.ts';

// biome-ignore lint: les objets de l'API sont volontairement libres ici.
export type Json = Record<string, any>;

const TOUT = (1n << 53n) - 1n;
const INTENT_MEMBRES = 1 << 1;
const INTENT_CONTENU = 1 << 15;
const MASQUE = 1 << 17;

let compteur = 0n;
export function identifiant(date = Date.now()): string {
  return String((BigInt(date - 1420070400000) << 22n) | (compteur++ % 4096n));
}

const somme = (droits: Iterable<bigint>) => [...droits].reduce((a, b) => a | b, 0n);
const contient = (droits: bigint, voulu: bigint) => (droits & voulu) === voulu;

class Refus extends Error {
  readonly status: number;
  readonly code: number;
  constructor(status: number, code: number, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const permission = () => new Refus(403, 50013, 'Missing Permissions');
const acces = () => new Refus(403, 50001, 'Missing Access');
const inconnu = (quoi: string, code: number) => new Refus(404, code, `Unknown ${quoi}`);
const refuser = (refus: Refus): never => {
  throw refus;
};

/** Ce que voit la personne qui utilise une commande, un bouton ou un formulaire. */
export interface Reponse {
  /** Les messages affichés, du premier au dernier. */
  etats: Json[];
  modal?: Json;
  ephemere: boolean;
  /** Millisecondes avant la première réaction. Discord abandonne après 3000. */
  delai: number;
}

interface Attente extends Reponse {
  jeton: string;
  debut: number;
  accuse: boolean;
  differe: boolean;
  /** Le message public dont on a cliqué le bouton. */
  porteur?: Json;
}

export async function jusqua<T>(lire: () => T | undefined | null | false, quoi: string, delai = 5000): Promise<T> {
  const fin = Date.now() + delai;
  for (;;) {
    const valeur = lire();
    if (valeur) return valeur;
    if (Date.now() > fin) throw new Error(`Attendu en vain : ${quoi}`);
    await new Promise((suite) => setTimeout(suite, 4));
  }
}

export interface Options {
  permissionsRose?: readonly bigint[];
  /** Selon les cas, Discord décale les anciens rôles ou laisse des positions égales. */
  positionsEgales?: boolean;
}

export class FauxDiscord {
  readonly guilde = identifiant();
  readonly application: Json = { id: identifiant(), name: 'Rose', flags: 0, bot_public: true };
  readonly rose: Json = { id: identifiant(), username: 'Rose', discriminator: '0000', avatar: null, bot: true };
  readonly jeton = 'jeton-de-test';
  proprietaire = '';

  readonly roles = new Map<string, Json>();
  readonly salons = new Map<string, Json>();
  readonly membres = new Map<string, Json>();
  readonly messages = new Map<string, Json[]>();
  readonly bannis = new Map<string, Json>();
  readonly prives: { a: string; texte: string }[] = [];
  readonly sansPrives = new Set<string>();
  readonly fichiers: { nom: string; octets: number }[] = [];
  readonly ecrit: string[] = [];
  commandes: Json[] = [];
  protections: Json[] = [];
  modeles: Json[] = [];
  invitations: Json[] = [];
  /** Jusqu'à quand les invitations sont en pause. */
  pause: string | null = null;
  appels: string[] = [];
  /** Le salon depuis lequel les gens tapent leurs commandes. */
  ici?: string;
  /** Pour provoquer une panne : renvoie un refus, ou rien. */
  panne?: (appel: string, corps: Json) => [number, number, string] | undefined;

  readonly #positionsEgales: boolean;
  readonly #http: Server;
  readonly #ws: WebSocketServer;
  readonly #attentes = new Map<string, Attente>();
  /** Les conversations privées : leur identifiant, et la personne. */
  readonly #conversations = new Map<string, string>();
  #prise?: WebSocket;
  #numero = 0;
  #port = 0;
  #listee = 0;

  constructor(options: Options = {}) {
    this.#positionsEgales = options.positionsEgales ?? false;
    this.#http = createServer((requete, reponse) => void this.#servir(requete, reponse));
    this.#ws = new WebSocketServer({ server: this.#http });
    this.#ws.on('connection', (prise) => this.#connecter(prise));
    this.ajouterRole('@everyone', [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.Connect, P.Speak, P.AddReactions, P.EmbedLinks, P.CreatePublicThreads, P.SendMessagesInThreads, P.UseApplicationCommands], { id: this.guilde, position: 0 });
    this.proprietaire = this.ajouterMembre('fondateur').user.id;
    const role = this.ajouterRole('Rose', options.permissionsRose ?? PERMISSIONS_ROSE, {
      managed: true,
      tags: { bot_id: this.rose.id },
    });
    this.membres.set(this.rose.id, this.#membre(this.rose, [role.id]));
  }

  async ouvrir(): Promise<void> {
    if (this.#http.listening) return;
    await new Promise<void>((pret) => this.#http.listen(0, '127.0.0.1', pret));
    this.#port = (this.#http.address() as AddressInfo).port;
  }

  async fermer(): Promise<void> {
    for (const prise of this.#ws.clients) prise.terminate();
    this.#ws.close();
    this.#http.closeAllConnections();
    await new Promise((fini) => this.#http.close(fini));
  }

  get adresse(): string {
    return `http://127.0.0.1:${this.#port}/api`;
  }

  /* ------------------------------------------------------- Mise en place */

  ajouterRole(nom: string, droits: readonly bigint[] = [], plus: Json = {}): Json {
    const role: Json = {
      id: identifiant(),
      name: nom,
      color: 0,
      colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
      hoist: false,
      position: 1,
      permissions: String(somme(droits)),
      managed: false,
      mentionable: false,
      flags: 0,
      ...plus,
    };
    if (role.position === 1 && !this.#positionsEgales) {
      for (const autre of this.roles.values()) {
        if (autre.position === 0) continue;
        autre.position++;
        this.#diffuser('GUILD_ROLE_UPDATE', { guild_id: this.guilde, role: autre });
      }
    }
    this.roles.set(role.id, role);
    return role;
  }

  ajouterSalon(nom: string, type = 0, plus: Json = {}): Json {
    const salon: Json = {
      id: identifiant(),
      guild_id: this.guilde,
      type,
      name: nom,
      topic: null,
      position: this.salons.size,
      parent_id: null,
      permission_overwrites: [],
      flags: 0,
      nsfw: false,
      rate_limit_per_user: 0,
      last_message_id: null,
      ...(type === 2 ? { bitrate: 64000, user_limit: 0 } : {}),
      ...plus,
    };
    this.salons.set(salon.id, salon);
    this.messages.set(salon.id, []);
    return salon;
  }

  /** Un compte Discord créé il y a longtemps, sauf si `age` (en jours) dit autre chose. */
  ajouterMembre(nom: string, roles: string[] = [], age = 400): Json {
    const membre = this.#membre({ id: identifiant(Date.now() - age * 86_400_000), username: nom, discriminator: '0', global_name: nom, avatar: null }, roles);
    this.membres.set(membre.user.id, membre);
    return membre;
  }

  #membre(user: Json, roles: string[]): Json {
    return {
      user,
      nick: null,
      avatar: null,
      roles,
      joined_at: new Date().toISOString(),
      deaf: false,
      mute: false,
      flags: 0,
      pending: false,
      communication_disabled_until: null,
    };
  }

  /* ------------------------------------------- Permissions, selon la doc */

  droitsServeur(personne: string): bigint {
    if (personne === this.proprietaire) return TOUT;
    const membre = this.membres.get(personne);
    let droits = BigInt(this.roles.get(this.guilde)!.permissions);
    for (const id of membre?.roles ?? []) droits |= BigInt(this.roles.get(id)?.permissions ?? 0);
    return contient(droits, P.Administrator) ? TOUT : droits;
  }

  droits(personne: string, salon: Json): bigint {
    const base = this.droitsServeur(personne);
    if (contient(base, P.Administrator)) return TOUT;
    const regles = new Map<string, Json>(salon.permission_overwrites.map((r: Json) => [r.id, r]));
    const appliquer = (droits: bigint, allow: bigint, deny: bigint) => (droits & ~deny) | allow;
    const tous = regles.get(this.guilde);
    let droits = tous ? appliquer(base, BigInt(tous.allow), BigInt(tous.deny)) : base;
    const siens = (this.membres.get(personne)?.roles ?? []).map((id: string) => regles.get(id)).filter(Boolean);
    droits = appliquer(droits, somme(siens.map((r: Json) => BigInt(r.allow))), somme(siens.map((r: Json) => BigInt(r.deny))));
    const perso = regles.get(personne);
    if (perso) droits = appliquer(droits, BigInt(perso.allow), BigInt(perso.deny));
    // Ne pas voir un salon retire tout le reste.
    return contient(droits, P.ViewChannel) ? droits : 0n;
  }

  peut(personne: string, nomSalon: string, droit: bigint): boolean {
    return contient(this.droits(personne, this.salon(nomSalon)), droit);
  }

  #rang(personne: string): [number, bigint] {
    if (personne === this.proprietaire) return [Number.MAX_SAFE_INTEGER, 0n];
    const siens = (this.membres.get(personne)?.roles ?? []).map((id: string) => this.roles.get(id)!);
    return siens.reduce((haut: [number, bigint], r: Json) => (this.#dessus([r.position, BigInt(r.id)], haut) ? [r.position, BigInt(r.id)] : haut), [0, BigInt(this.guilde)]);
  }

  /** À position égale, le rôle le plus ancien est au-dessus. */
  #dessus(a: [number, bigint], b: [number, bigint]): boolean {
    return a[0] !== b[0] ? a[0] > b[0] : a[1] < b[1];
  }

  #exiger(droit: bigint, cible?: string): void {
    if (!contient(this.droitsServeur(this.rose.id), droit)) throw permission();
    if (cible && !this.#dessus(this.#rang(this.rose.id), this.#rang(cible))) throw permission();
  }

  /* ------------------------------------------------------- Retrouver */

  salon(nom: string): Json {
    const trouves = [...this.salons.values()].filter((s) => s.name === nom);
    assert.equal(trouves.length, 1, `${trouves.length} salon(s) « ${nom} »`);
    return trouves[0]!;
  }

  role(nom: string): Json {
    const trouves = [...this.roles.values()].filter((r) => r.name === nom);
    assert.equal(trouves.length, 1, `${trouves.length} rôle(s) « ${nom} »`);
    return trouves[0]!;
  }

  dans(nomSalon: string): Json[] {
    return this.messages.get(this.salon(nomSalon).id)!;
  }

  async prochain(nomSalon: string, deja: number): Promise<Json> {
    return jusqua(() => this.dans(nomSalon)[deja], `un message dans ${nomSalon}`);
  }

  /* ------------------------------------------------- Ce que font les gens */

  async commande(personne: string, nom: string, options: Json = {}, sous?: string): Promise<Reponse> {
    const definition = this.commandes.find((c) => c.name === nom);
    assert.ok(definition, `commande inconnue : ${nom}`);
    const requis = definition.default_member_permissions;
    assert.ok(!requis || contient(this.droitsServeur(personne), BigInt(requis)), `/${nom} n'est pas proposée à cette personne`);
    const liste: Json[] = sous ? definition.options.find((o: Json) => o.name === sous).options ?? [] : definition.options ?? [];
    const resolus: Json = { users: {}, members: {}, attachments: {} };
    const valeurs = Object.entries(options).map(([cle, valeur]) => {
      const option = liste.find((o) => o.name === cle);
      assert.ok(option, `option inconnue : ${cle}`);
      if (option.choices) assert.ok(option.choices.some((c: Json) => c.value === valeur), `choix refusé : ${valeur}`);
      if (option.max_length) assert.ok(valeur.length <= option.max_length, `${cle} est trop long`);
      if (option.type === 6) {
        const membre = this.membres.get(valeur);
        resolus.users[valeur] = membre?.user ?? this.bannis.get(valeur)?.user ?? { id: valeur, username: 'absent', discriminator: '0', avatar: null };
        if (membre) {
          const { user: _, ...reste } = membre;
          resolus.members[valeur] = { ...reste, permissions: String(this.droitsServeur(valeur)) };
        }
      }
      if (option.type === 11) {
        resolus.attachments[valeur.id] = valeur;
        return { name: cle, type: 11, value: valeur.id };
      }
      return { name: cle, type: option.type, value: valeur };
    });
    for (const o of liste) assert.ok(!o.required || cle(options, o.name), `il manque l'option ${o.name}`);
    return this.#agir(personne, 2, {
      id: definition.id,
      name: nom,
      type: 1,
      resolved: resolus,
      options: sous ? [{ name: sous, type: 1, options: valeurs }] : valeurs,
    });
  }

  async menuMessage(personne: string, nom: string, message: Json): Promise<Reponse> {
    const definition = this.commandes.find((c) => c.name === nom && c.type === 3);
    assert.ok(definition, `menu inconnu : ${nom}`);
    return this.#agir(personne, 2, { id: definition.id, name: nom, type: 3, target_id: message.id, resolved: { messages: { [message.id]: message } } });
  }

  async menuPersonne(personne: string, nom: string, cible: string): Promise<Reponse> {
    const definition = this.commandes.find((c) => c.name === nom && c.type === 2);
    assert.ok(definition, `menu inconnu : ${nom}`);
    const { user, ...membre } = this.membres.get(cible)!;
    return this.#agir(personne, 2, {
      id: definition.id,
      name: nom,
      type: 2,
      target_id: cible,
      resolved: { users: { [cible]: user }, members: { [cible]: { ...membre, permissions: String(this.droitsServeur(cible)) } } },
    });
  }

  /** Clique sur un bouton, ou choisit dans une liste, du message donné. */
  async clic(personne: string, message: Json, action: string, choix?: string[]): Promise<Reponse> {
    const elements: Json[] = message.components.flatMap((l: Json) => l.components);
    const element = elements.find((c) => c.custom_id === action || c.custom_id.startsWith(`${action}:`));
    assert.ok(element, `pas de bouton « ${action} »`);
    return this.#agir(
      personne,
      3,
      { custom_id: element.custom_id, component_type: element.type, ...(choix ? { values: choix } : {}) },
      { id: identifiant(), channel_id: this.#salonParDefaut().id, author: this.rose, content: '', embeds: [], attachments: [], mentions: [], mention_roles: [], timestamp: new Date().toISOString(), type: 0, flags: 64, ...message },
    );
  }

  async remplir(personne: string, modal: Json, champs: Record<string, string>): Promise<Reponse> {
    const textes = modal.components.filter((c: Json) => c.type === 18).map((c: Json) => c.component);
    for (const champ of textes) {
      const valeur = champs[champ.custom_id] ?? '';
      assert.ok(champ.required === false || valeur, `le champ ${champ.custom_id} est obligatoire`);
      assert.ok(!champ.max_length || valeur.length <= champ.max_length, `le champ ${champ.custom_id} est trop long`);
    }
    return this.#agir(personne, 5, {
      custom_id: modal.custom_id,
      components: textes.map((c: Json, i: number) => ({
        type: 18,
        id: i * 2 + 1,
        component: { type: 4, id: i * 2 + 2, custom_id: c.custom_id, value: champs[c.custom_id] ?? '' },
      })),
    });
  }

  ecrire(personne: string, nomSalon: string, contenu: string, plus: Json = {}): Json {
    const salon = this.salon(nomSalon);
    assert.ok(contient(this.droits(personne, salon), P.ViewChannel | P.SendMessages), `cette personne ne peut pas écrire dans ${nomSalon}`);
    const { user, ...membre } = this.membres.get(personne)!;
    return this.#publier(salon, user, { content: contenu, ...plus }, membre);
  }

  /** Écrit à Rose en privé. Discord n'annonce ni le serveur ni le salon. */
  ecrireAuBot(personne: string, contenu: string, plus: Json = {}): Json {
    const id = this.#conversation(personne);
    const message = this.#message(id, this.#personne(personne), { content: contenu, ...plus });
    this.messages.get(id)!.push(message);
    this.#diffuser('MESSAGE_CREATE', { ...message, channel_type: 1 });
    return message;
  }

  /** Ce que Rose et cette personne se sont dit en privé. */
  enPrive(personne: string): Json[] {
    return this.messages.get(this.#conversation(personne))!;
  }

  #conversation(personne: string): string {
    for (const [id, autre] of this.#conversations) if (autre === personne) return id;
    const id = identifiant();
    this.#conversations.set(id, personne);
    this.messages.set(id, []);
    return id;
  }

  #personne(id: string): Json {
    return this.membres.get(id)?.user ?? { id, username: 'absent', discriminator: '0', avatar: null };
  }

  /** Modifie un message déjà publié, par son auteur ou par un clic sur son bouton. */
  corriger(message: Json, corps: Json): Json {
    const salon = this.salons.get(message.channel_id);
    for (const champ of ['content', 'embeds', 'components']) if (corps[champ] !== undefined) message[champ] = corps[champ];
    message.edited_timestamp = new Date().toISOString();
    if (salon && message.author.id === this.rose.id) message.notifies.push(...this.#notifies(salon, corps));
    this.#diffuser('MESSAGE_UPDATE', { ...message, ...(salon ? { guild_id: this.guilde } : {}) });
    return message;
  }

  arriver(nom: string, age?: number): Json {
    const membre = this.ajouterMembre(nom, [], age);
    this.#diffuser('GUILD_MEMBER_ADD', { guild_id: this.guilde, ...membre });
    return membre;
  }

  partir(personne: string): void {
    const { user } = this.membres.get(personne)!;
    this.membres.delete(personne);
    this.#diffuser('GUILD_MEMBER_REMOVE', { guild_id: this.guilde, user });
  }

  /** Quelqu'un agit sur le serveur sans passer par Rose : Discord l'écrit dans son journal d'audit. */
  auditer(action_type: number, par: string, target_id: string, plus: Json = {}): void {
    this.#diffuser('GUILD_AUDIT_LOG_ENTRY_CREATE', { id: identifiant(), guild_id: this.guilde, user_id: par, target_id, action_type, ...plus });
  }

  /** Supprime un message, comme son auteur peut le faire. */
  effacer(message: Json): void {
    const liste = this.messages.get(message.channel_id)!;
    this.messages.set(message.channel_id, liste.filter((m) => m.id !== message.id));
    this.#diffuser('MESSAGE_DELETE', { id: message.id, channel_id: message.channel_id, guild_id: this.guilde });
  }

  donner(personne: string, nomRole: string): void {
    const membre = this.membres.get(personne)!;
    membre.roles.push(this.role(nomRole).id);
    this.#diffuser('GUILD_MEMBER_UPDATE', { guild_id: this.guilde, ...membre });
  }

  retirer(personne: string, nomRole: string): void {
    const membre = this.membres.get(personne)!;
    membre.roles = membre.roles.filter((id: string) => id !== this.role(nomRole).id);
    this.#diffuser('GUILD_MEMBER_UPDATE', { guild_id: this.guilde, ...membre });
  }

  /** Attend le n-ième message affiché par une interaction. */
  async affiche(reponse: Reponse, rang = 1): Promise<Json> {
    return jusqua(() => reponse.etats[rang - 1], `l'affichage n° ${rang}`, 15_000);
  }

  #salonParDefaut(): Json {
    if (this.ici) return this.salon(this.ici);
    const existant = [...this.salons.values()].find((s) => s.type === 0);
    if (existant) return existant;
    const salon = this.ajouterSalon('provisoire');
    this.#diffuser('CHANNEL_CREATE', salon);
    return salon;
  }

  async #agir(personne: string, type: number, data: Json, message?: Json): Promise<Reponse> {
    const prive = this.#conversations.has(message?.channel_id);
    const salon = prive ? { id: message!.channel_id, type: 1, recipients: [this.#personne(personne)] } : this.#salonParDefaut();
    const id = identifiant();
    const attente: Attente = { jeton: `jeton-${id}`, debut: performance.now(), accuse: false, differe: false, etats: [], ephemere: false, delai: 0 };
    const porteur = this.messages.get(message?.channel_id)?.find((m) => m.id === message?.id);
    if (porteur) attente.porteur = porteur;
    this.#attentes.set(id, attente);
    this.#attentes.set(attente.jeton, attente);
    this.#diffuser('INTERACTION_CREATE', {
      id,
      application_id: this.application.id,
      type,
      token: attente.jeton,
      version: 1,
      channel_id: salon.id,
      channel: salon,
      ...(prive ? { user: this.#personne(personne), app_permissions: '0' } : this.#contexte(personne, salon)),
      locale: 'fr',
      entitlements: [],
      authorizing_integration_owners: { 0: prive ? '0' : this.guilde },
      context: prive ? 1 : 0,
      attachment_size_limit: 20 * 1024 * 1024,
      data,
      ...(message ? { message } : {}),
    });
    await jusqua(() => attente.accuse, 'une réaction de Rose', 3000);
    if (!attente.modal) await jusqua(() => attente.etats.length, "l'affichage de la réponse", 15_000);
    return attente;
  }

  #contexte(personne: string, salon: Json): Json {
    return {
      guild_id: this.guilde,
      guild: { id: this.guilde, locale: 'fr', features: [] },
      guild_locale: 'fr',
      member: { ...this.membres.get(personne)!, permissions: String(this.droits(personne, salon) || this.droitsServeur(personne)) },
      app_permissions: String(this.droits(this.rose.id, salon)),
    };
  }

  /* ------------------------------------------------- Connexion temps réel */

  #connecter(prise: WebSocket): void {
    this.#prise = prise;
    prise.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 40_000 } }));
    prise.on('message', (brut) => {
      const { op, d } = JSON.parse(String(brut));
      if (op === 1) prise.send(JSON.stringify({ op: 11 }));
      if (op === 8) {
        assert.ok(Date.now() - this.#listee >= 30_000, 'la liste complète des membres ne se demande pas deux fois en 30 secondes');
        this.#listee = Date.now();
        this.#diffuser('GUILD_MEMBERS_CHUNK', { guild_id: this.guilde, members: [...this.membres.values()], chunk_index: 0, chunk_count: 1, nonce: d.nonce });
      }
      if (op !== 2) return;
      const interdit =
        ((d.intents & INTENT_MEMBRES) !== 0 && !(this.application.flags & ((1 << 14) | (1 << 15)))) ||
        ((d.intents & INTENT_CONTENU) !== 0 && !(this.application.flags & ((1 << 18) | (1 << 19))));
      if (d.token !== this.jeton) return prise.close(4004, 'Authentication failed.');
      if (interdit) return prise.close(4014, 'Disallowed intent(s).');
      this.#diffuser('READY', {
        v: 10,
        user: this.rose,
        guilds: [{ id: this.guilde, unavailable: true }],
        session_id: 'session',
        resume_gateway_url: `ws://127.0.0.1:${this.#port}`,
        application: { id: this.application.id, flags: this.application.flags },
      });
      this.#diffuser('GUILD_CREATE', {
        id: this.guilde,
        name: 'Eldia Community',
        icon: null,
        owner_id: this.proprietaire,
        afk_timeout: 300,
        verification_level: 1,
        default_message_notifications: 1,
        explicit_content_filter: 0,
        roles: [...this.roles.values()],
        emojis: [],
        stickers: [],
        features: [],
        mfa_level: 0,
        system_channel_id: null,
        system_channel_flags: 0,
        premium_tier: 0,
        preferred_locale: 'fr',
        nsfw_level: 0,
        joined_at: new Date().toISOString(),
        large: false,
        unavailable: false,
        member_count: this.membres.size,
        voice_states: [],
        // Sans l'autorisation « Présences », un bot ne reçoit que lui-même et les gens en vocal.
        members: [this.membres.get(this.rose.id)!],
        channels: [...this.salons.values()].map((s) => this.#vu(s)),
        threads: [],
        presences: [],
        stage_instances: [],
        guild_scheduled_events: [],
        soundboard_sounds: [],
      });
    });
  }

  #diffuser(t: string, d: Json): void {
    this.#prise?.send(JSON.stringify({ op: 0, t, s: ++this.#numero, d }));
  }

  /** Depuis novembre 2026, un bot ne reçoit pas le nom des salons qu'il ne voit pas. */
  #vu(salon: Json): Json {
    const visible = (s: Json) => contient(this.droits(this.rose.id, s), P.ViewChannel);
    const enfants = [...this.salons.values()].filter((s) => s.parent_id === salon.id);
    if (visible(salon) || (salon.type === 4 && enfants.some(visible))) return salon;
    return {
      ...salon,
      name: '___hidden___',
      topic: null,
      flags: MASQUE,
      permission_overwrites: [{ id: this.guilde, type: 0, allow: '0', deny: String(P.ViewChannel) }],
    };
  }

  /* ------------------------------------------------------------------ API */

  async #servir(requete: IncomingMessage, reponse: ServerResponse): Promise<void> {
    const url = new URL(requete.url!, 'http://local');
    const chemin = url.pathname.replace(/^\/api\/v10/, '');
    const appel = `${requete.method} ${chemin}`;
    this.appels.push(appel);
    try {
      if (requete.headers.authorization !== `Bot ${this.jeton}` && !/^\/(interactions|webhooks|fichiers)\//.test(chemin)) {
        throw new Refus(401, 0, '401: Unauthorized');
      }
      const corps = await this.#lire(requete);
      const panne = this.panne?.(appel, corps);
      if (panne) throw new Refus(...panne);
      const resultat = this.#repondre(requete.method!, chemin, corps, url.searchParams);
      if (resultat === undefined) reponse.writeHead(204).end();
      else if (Buffer.isBuffer(resultat)) reponse.writeHead(200, { 'content-type': 'image/png' }).end(resultat);
      else reponse.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(resultat));
    } catch (erreur) {
      const refus = erreur instanceof Refus ? erreur : new Refus(400, 50035, `Invalid Form Body : ${(erreur as Error).message}`);
      reponse.writeHead(refus.status, { 'content-type': 'application/json' }).end(JSON.stringify({ code: refus.code, message: refus.message }));
    }
  }

  async #lire(requete: IncomingMessage): Promise<Json> {
    const morceaux: Buffer[] = [];
    for await (const morceau of requete) morceaux.push(morceau as Buffer);
    const brut = Buffer.concat(morceaux);
    const type = requete.headers['content-type'] ?? '';
    if (!brut.length) return {};
    if (!type.startsWith('multipart/')) return JSON.parse(brut.toString());
    const formulaire = await new Response(brut, { headers: { 'content-type': type } }).formData();
    for (const [, valeur] of formulaire) {
      if (typeof valeur !== 'string') this.fichiers.push({ nom: valeur.name, octets: valeur.size });
    }
    return JSON.parse(String(formulaire.get('payload_json')));
  }

  #repondre(methode: string, chemin: string, corps: Json, recherche: URLSearchParams): unknown {
    const [, zone, a, b, c, d, e] = chemin.split('/');
    const quoi = `${methode} ${zone}/${[b, b === 'auto-moderation' ? '' : d].filter(Boolean).join('/')}`;

    if (zone === 'fichiers') return Buffer.alloc(64, 1);
    if (zone === 'gateway') {
      return { url: `ws://127.0.0.1:${this.#port}`, shards: 1, session_start_limit: { total: 1000, remaining: 999, reset_after: 0, max_concurrency: 1 } };
    }
    if (zone === 'interactions') return this.#accuser(a!, corps);
    if (zone === 'webhooks') return this.#completer(b!, methode, corps);
    if (zone === 'users' && b === 'channels') {
      return { id: this.#conversation(corps.recipient_id), type: 1, recipients: [this.#personne(corps.recipient_id)] };
    }
    if (zone === 'users' && methode === 'GET' && a !== '@me') {
      return this.bannis.get(a!)?.user ?? this.membres.get(a!)?.user ?? refuser(inconnu('User', 10013));
    }
    if (zone === 'users' && a === '@me') {
      assert.match(corps.avatar.slice(0, 30), /^data:image\/\w+;base64,/);
      this.rose.avatar = 'photo';
      return this.rose;
    }
    if (zone === 'applications' && a === '@me') {
      if (methode === 'PATCH') {
        const modifies = (corps.flags ?? this.application.flags) ^ this.application.flags;
        assert.equal(modifies & ~((1 << 13) | (1 << 15) | (1 << 19)), 0, 'seuls les intents limités sont modifiables');
        if (corps.description) longueur(corps.description, 1, 400, 'présentation');
        if (corps.icon) assert.match(corps.icon.slice(0, 30), /^data:image\/png;base64,/);
        Object.assign(this.application, corps);
      }
      return this.application;
    }
    if (zone === 'applications' && d === 'commands') {
      assert.equal(a, this.application.id);
      verifierCommandes(corps as Json[]);
      this.commandes = (corps as Json[]).map((x) => ({ ...x, type: x.type ?? 1, id: identifiant(), application_id: this.application.id, guild_id: this.guilde, version: '1', description: x.description ?? '' }));
      return this.commandes;
    }
    if (zone === 'channels') return this.#salonApi(methode, a!, [b, c, d, e], corps, recherche);
    if (zone === 'guilds') return this.#serveurApi(quoi, [c, d, e], corps);
    throw new Refus(404, 0, `route absente : ${methode} ${chemin}`);
  }

  #serveurApi(quoi: string, [cible, sous, objet]: (string | undefined)[], corps: Json): unknown {
    const siens = this.droitsServeur(this.rose.id);
    switch (quoi) {
      case 'POST guilds/roles': {
        this.#exiger(P.ManageRoles);
        longueur(corps.name, 1, 100, 'nom du rôle');
        assert.ok(corps.permissions !== undefined, 'droits non précisés : Discord copierait ceux de @everyone');
        if (!contient(siens, BigInt(corps.permissions))) throw permission();
        const role = this.ajouterRole(corps.name, [BigInt(corps.permissions)], {
          hoist: corps.hoist ?? false,
          mentionable: corps.mentionable ?? false,
          colors: corps.colors,
          color: corps.colors?.primary_color ?? 0,
        });
        this.#diffuser('GUILD_ROLE_CREATE', { guild_id: this.guilde, role });
        return role;
      }
      case 'POST guilds/channels': {
        this.#exiger(P.ManageChannels);
        longueur(corps.name, 1, 100, 'nom du salon');
        longueur(corps.topic ?? '', 0, 1024, 'sujet');
        if (corps.parent_id) assert.equal(this.salons.get(corps.parent_id)?.type, 4, 'catégorie inconnue');
        for (const regle of corps.permission_overwrites ?? []) {
          const touches = BigInt(regle.allow ?? 0) | BigInt(regle.deny ?? 0);
          if (!contient(siens, touches) || contient(touches, P.ManageRoles)) throw permission();
          assert.ok(regle.type === 0 ? this.roles.has(regle.id) : this.membres.has(regle.id), `droits pour un inconnu : ${regle.id}`);
        }
        const nom = corps.type === 0 ? corps.name.toLowerCase().replace(/\s+/g, '-') : corps.name;
        const salon = this.ajouterSalon(nom, corps.type, {
          topic: corps.topic ?? null,
          parent_id: corps.parent_id ?? null,
          permission_overwrites: corps.permission_overwrites ?? [],
        });
        this.#diffuser('CHANNEL_CREATE', this.#vu(salon));
        return salon;
      }
      case 'PUT guilds/members/roles':
      case 'DELETE guilds/members/roles': {
        const role = this.roles.get(objet!);
        const membre = this.membres.get(cible!);
        if (!role) throw inconnu('Role', 10011);
        if (!membre) throw inconnu('Member', 10007);
        this.#exiger(P.ManageRoles);
        if (role.managed || !this.#dessus(this.#rang(this.rose.id), [role.position, BigInt(role.id)])) throw permission();
        membre.roles = membre.roles.filter((id: string) => id !== role.id);
        if (quoi.startsWith('PUT')) membre.roles.push(role.id);
        this.#diffuser('GUILD_MEMBER_UPDATE', { guild_id: this.guilde, ...membre });
        return undefined;
      }
      case 'PATCH guilds/members': {
        const membre = this.membres.get(cible!);
        if (!membre) throw inconnu('Member', 10007);
        this.#exiger(P.ModerateMembers, cible);
        if (contient(this.droitsServeur(cible!), P.Administrator)) throw permission();
        const fin = corps.communication_disabled_until;
        assert.ok(!fin || Date.parse(fin) - Date.now() <= 28 * 24 * 3600 * 1000, 'sourdine de plus de 28 jours');
        membre.communication_disabled_until = fin;
        this.#diffuser('GUILD_MEMBER_UPDATE', { guild_id: this.guilde, ...membre });
        return membre;
      }
      case 'GET guilds/members':
        return this.membres.get(cible!) ?? refuser(inconnu('Member', 10007));
      case 'DELETE guilds/members': {
        if (!this.membres.has(cible!)) throw inconnu('Member', 10007);
        this.#exiger(P.KickMembers, cible);
        this.partir(cible!);
        return undefined;
      }
      case 'PUT guilds/incident-actions': {
        this.#exiger(P.ManageGuild);
        const fin = corps.invites_disabled_until;
        assert.ok(!fin || Date.parse(fin) - Date.now() <= 24 * 3600_000, 'pause de plus de 24 heures');
        this.pause = fin ?? null;
        return { invites_disabled_until: this.pause, dms_disabled_until: null };
      }
      case 'GET guilds/invites':
        this.#exiger(P.ManageGuild);
        return this.invitations;
      case 'GET guilds/bans': {
        this.#exiger(P.BanMembers);
        if (!cible) return [...this.bannis.values()];
        const ban = this.bannis.get(cible!);
        if (!ban) throw inconnu('Ban', 10026);
        return ban;
      }
      case 'PUT guilds/bans': {
        this.#exiger(P.BanMembers, this.membres.has(cible!) ? cible : undefined);
        const secondes = corps.delete_message_seconds ?? 0;
        assert.ok(secondes >= 0 && secondes <= 604800, 'effacement de plus de 7 jours');
        this.bannis.set(cible!, { user: this.membres.get(cible!)?.user ?? { id: cible, username: 'absent', discriminator: '0' }, reason: null, secondes });
        if (this.membres.has(cible!)) this.partir(cible!);
        return undefined;
      }
      case 'DELETE guilds/bans': {
        this.#exiger(P.BanMembers);
        if (!this.bannis.delete(cible!)) throw inconnu('Ban', 10026);
        return undefined;
      }
      case 'GET guilds/templates':
        this.#exiger(P.ManageGuild);
        return this.modeles;
      case 'POST guilds/templates': {
        this.#exiger(P.ManageGuild);
        if (this.modeles.length) throw new Refus(400, 30031, 'Server already has a template');
        longueur(corps.name, 1, 100, 'nom du modèle');
        longueur(corps.description ?? '', 0, 120, 'description du modèle');
        this.modeles.push(this.#modele(corps));
        return this.modeles[0];
      }
      case 'PUT guilds/templates':
        this.#exiger(P.ManageGuild);
        assert.equal(cible, this.modeles[0]?.code);
        this.modeles[0] = this.#modele(this.modeles[0]!);
        return this.modeles[0];
      case 'GET guilds/auto-moderation/rules':
        this.#exiger(P.ManageGuild);
        return this.protections;
      case 'GET guilds/auto-moderation':
        this.#exiger(P.ManageGuild);
        return this.protections;
      case 'PATCH guilds/auto-moderation': {
        this.#exiger(P.ManageGuild);
        const regle = this.protections.find((r) => r.id === sous) ?? refuser(inconnu('Auto Moderation Rule', 10066));
        verifierMots(corps);
        return Object.assign(regle, corps);
      }
      case 'DELETE guilds/auto-moderation':
        this.#exiger(P.ManageGuild);
        this.protections = this.protections.filter((r) => r.id !== sous);
        return undefined;
      case 'POST guilds/auto-moderation': {
        this.#exiger(P.ManageGuild);
        longueur(corps.name, 1, 100, 'nom de la règle');
        if (corps.trigger_type !== 1 && this.protections.some((r) => r.trigger_type === corps.trigger_type)) {
          throw new Refus(400, 50035, 'Invalid Form Body : trop de règles de ce type');
        }
        for (const action of corps.actions) {
          if (action.metadata?.custom_message) longueur(action.metadata.custom_message, 1, 150, 'message AutoMod');
          if (action.type === 2) assert.ok(this.salons.has(action.metadata.channel_id), 'salon des alertes inconnu');
          assert.ok(action.type !== 3 || [1, 5].includes(corps.trigger_type), 'sourdine refusée pour ce type');
        }
        verifierMots(corps);
        assert.ok(corps.trigger_type !== 1 || this.protections.filter((r) => r.trigger_type === 1).length < 6, 'plus de 6 règles de mots-clés');
        const regle = { id: identifiant(), guild_id: this.guilde, creator_id: this.rose.id, exempt_roles: [], exempt_channels: [], trigger_metadata: {}, ...corps };
        this.protections.push(regle);
        return regle;
      }
      default:
        throw new Refus(404, 0, `route absente : ${quoi}`);
    }
  }

  #modele({ code, name, description, usage_count, created_at }: Json): Json {
    return {
      code: code ?? 'eLdIa2027',
      name,
      description,
      usage_count: usage_count ?? 0,
      creator_id: this.rose.id,
      creator: this.rose,
      created_at: created_at ?? new Date().toISOString(),
      updated_at: new Date().toISOString(),
      source_guild_id: this.guilde,
      serialized_source_guild: { name: 'Eldia Community', channels: [...this.salons.values()].map((s) => s.name), roles: [...this.roles.values()].map((r) => r.name) },
      is_dirty: null,
    };
  }

  #salonApi(methode: string, id: string, [b, c, d]: (string | undefined)[], corps: Json, recherche: URLSearchParams): unknown {
    const destinataire = this.#conversations.get(id);
    if (destinataire) {
      if (this.sansPrives.has(destinataire)) throw new Refus(403, 50007, 'Cannot send messages to this user');
      // On ne peut écrire qu'à quelqu'un qui partage un serveur avec le bot.
      if (!this.membres.has(destinataire)) throw new Refus(403, 50278, 'Cannot send messages to this user due to having no mutual guilds');
      if (b === 'typing') return void this.ecrit.push(id);
      const liste = this.messages.get(id)!;
      if (methode === 'GET') return liste.find((m) => m.id === c) ?? refuser(inconnu('Message', 10008));
      assert.equal(methode, 'POST', 'en privé, Rose écrit ou relit');
      const message = Object.assign(this.#message(id, this.rose, corps), { notifies: [] });
      liste.push(message);
      if (corps.content) this.prives.push({ a: destinataire, texte: corps.content });
      this.#diffuser('MESSAGE_CREATE', { ...message, channel_type: 1 });
      return message;
    }

    const salon = this.salons.get(id);
    if (!salon) throw inconnu('Channel', 10003);
    const siens = this.droits(this.rose.id, salon.parent_message ? this.salons.get(salon.parent_id)! : salon);
    if (!contient(siens, P.ViewChannel)) throw acces();
    const liste = this.messages.get(id)!;
    const trouver = () => {
      const message = liste.find((m) => m.id === c);
      if (!message) throw inconnu('Message', 10008);
      return message;
    };
    const retirer = (ids: string[]) => {
      if (liste.some((m) => ids.includes(m.id) && m.type === 21)) throw new Refus(403, 50021, 'Cannot execute action on a system message');
      this.messages.set(id, liste.filter((m) => !ids.includes(m.id)));
      this.#diffuser('MESSAGE_DELETE_BULK', { ids, channel_id: id, guild_id: this.guilde });
    };

    if (methode === 'DELETE' && !b) {
      if (!contient(siens, P.ManageThreads)) throw permission();
      this.salons.delete(id);
      this.#diffuser('THREAD_DELETE', { id, guild_id: this.guilde, parent_id: salon.parent_id, type: 11 });
      return salon;
    }
    if (methode === 'GET' && !b) return salon;
    if (methode === 'PATCH' && !b) {
      const fil = [11, 12].includes(salon.type);
      if (!contient(siens, fil ? P.ManageThreads : P.ManageChannels)) throw permission();
      const { archived, locked, rate_limit_per_user } = corps;
      if (fil) Object.assign(salon.thread_metadata, { ...(archived === undefined ? {} : { archived }), ...(locked === undefined ? {} : { locked }) });
      if (rate_limit_per_user !== undefined) {
        assert.ok(rate_limit_per_user >= 0 && rate_limit_per_user <= 21_600, 'attente de plus de 6 heures');
        salon.rate_limit_per_user = rate_limit_per_user;
      }
      this.#diffuser(fil ? 'THREAD_UPDATE' : 'CHANNEL_UPDATE', salon);
      return salon;
    }
    if (b === 'permissions') {
      if (!contient(siens, P.ManageRoles)) throw permission();
      salon.permission_overwrites = salon.permission_overwrites.filter((r: Json) => r.id !== c);
      if (methode === 'PUT') {
        assert.ok(corps.type === 0 ? this.roles.has(c!) : this.membres.has(c!), `droits pour un inconnu : ${c}`);
        const touches = BigInt(corps.allow ?? 0) | BigInt(corps.deny ?? 0);
        if (!contient(this.droitsServeur(this.rose.id), touches)) throw permission();
        salon.permission_overwrites.push({ id: c, type: corps.type, allow: String(corps.allow ?? 0), deny: String(corps.deny ?? 0) });
      }
      this.#diffuser('CHANNEL_UPDATE', salon);
      return undefined;
    }
    if (methode === 'POST' && b === 'threads') {
      assert.equal(corps.type, 12, 'fil privé attendu');
      if (!contient(siens, P.CreatePrivateThreads)) throw permission();
      longueur(corps.name, 1, 100, 'nom du fil');
      const fil = this.ajouterSalon(corps.name, 12, {
        parent_id: id,
        parent_message: true,
        owner_id: this.rose.id,
        participants: [this.rose.id],
        message_count: 0,
        member_count: 1,
        total_message_sent: 0,
        thread_metadata: { archived: false, auto_archive_duration: corps.auto_archive_duration, archive_timestamp: new Date().toISOString(), locked: false, invitable: corps.invitable },
      });
      this.#diffuser('THREAD_CREATE', fil);
      return fil;
    }
    if (b === 'thread-members' && methode === 'PUT') {
      assert.ok(contient(this.droits(c!, this.salons.get(salon.parent_id)!), P.ViewChannel), 'cette personne ne voit pas le salon du fil');
      salon.participants.push(c);
      return undefined;
    }
    if (b === 'typing') {
      this.ecrit.push(id);
      return undefined;
    }
    if (b !== 'messages') throw new Refus(404, 0, `route absente : ${methode} salon/${b}`);
    if (methode === 'GET') {
      if (!contient(siens, P.ReadMessageHistory)) throw permission();
      return c ? trouver() : liste.slice(-Number(recherche.get('limit') ?? 50)).reverse();
    }
    if (methode === 'POST' && c === 'bulk-delete') {
      if (!contient(siens, P.ManageMessages)) throw permission();
      assert.ok(corps.messages.length >= 2 && corps.messages.length <= 100, 'de 2 à 100 messages');
      const limite = Date.now() - 14 * 24 * 3600 * 1000;
      for (const m of corps.messages) assert.ok(Number(BigInt(m) >> 22n) + 1420070400000 > limite, 'message trop ancien');
      retirer(corps.messages);
      return undefined;
    }
    if (methode === 'POST' && d === 'threads') {
      const origine = trouver();
      if (!contient(siens, P.CreatePublicThreads)) throw permission();
      longueur(corps.name, 1, 100, 'nom du fil');
      const fil = this.ajouterSalon(corps.name, 11, {
        id: origine.id,
        parent_id: id,
        parent_message: true,
        owner_id: this.rose.id,
        message_count: 0,
        member_count: 1,
        total_message_sent: 0,
        thread_metadata: { archived: false, auto_archive_duration: corps.auto_archive_duration, archive_timestamp: new Date().toISOString(), locked: false },
      });
      // Un fil commence par un rappel du message d'origine, que personne ne peut supprimer.
      this.messages.get(fil.id)!.push(this.#message(fil.id, this.rose, { type: 21 }));
      this.#diffuser('THREAD_CREATE', fil);
      return fil;
    }
    if (methode === 'POST') {
      if (!contient(siens, P.SendMessages)) throw permission();
      if (corps.embeds?.length && !contient(siens, P.EmbedLinks)) throw permission();
      if (corps.attachments?.length && !contient(siens, P.AttachFiles)) throw permission();
      return this.#publier(salon, this.rose, corps);
    }
    if (methode === 'PATCH') {
      const message = trouver();
      if (message.author.id !== this.rose.id) throw new Refus(403, 50005, 'Cannot edit a message authored by another user');
      verifierMessage(corps);
      return Object.assign(message, corps, { edited_timestamp: new Date().toISOString() });
    }
    if (methode === 'DELETE') {
      const message = trouver();
      if (message.author.id !== this.rose.id && !contient(siens, P.ManageMessages)) throw permission();
      retirer([message.id]);
      return undefined;
    }
    throw new Refus(404, 0, `route absente : ${methode} message`);
  }

  #publier(salon: Json, auteur: Json, corps: Json, membre?: Json): Json {
    const message = this.#message(salon.id, auteur, corps);
    if (membre) message.member = membre;
    if (auteur.id === this.rose.id) message.notifies = this.#notifies(salon, corps);
    this.messages.get(salon.id)!.push(message);
    this.#diffuser('MESSAGE_CREATE', { ...message, guild_id: this.guilde });
    return message;
  }

  #message(salon: string, auteur: Json, corps: Json): Json {
    verifierMessage(corps);
    const personnes = [...String(corps.content ?? '').matchAll(/<@!?(\d+)>/g)].map((m) => this.membres.get(m[1]!)?.user).filter(Boolean);
    const cite = corps.message_reference && this.messages.get(salon)?.find((m) => m.id === corps.message_reference.message_id);
    if (corps.message_reference && !cite && corps.message_reference.fail_if_not_exists !== false) throw new Refus(400, 50035, 'Unknown message');
    const message: Json = {
      id: identifiant(),
      channel_id: salon,
      author: auteur,
      content: corps.content ?? '',
      embeds: corps.embeds ?? [],
      components: corps.components ?? [],
      attachments: (corps.attachments ?? []).map((a: Json) => ({ id: identifiant(), filename: a.filename, size: 64, url: 'https://cdn.discordapp.com/x', proxy_url: 'https://cdn.discordapp.com/x' })),
      mentions: personnes,
      mention_roles: [...String(corps.content ?? '').matchAll(/<@&(\d+)>/g)].map((m) => m[1]),
      mention_everyone: false,
      // Discord complète la référence avec le salon et le serveur.
      ...(cite ? { message_reference: { type: 0, channel_id: salon, ...(this.salons.has(salon) ? { guild_id: this.guilde } : {}), message_id: cite.id } } : {}),
      timestamp: new Date().toISOString(),
      edited_timestamp: null,
      pinned: corps.pinned ?? false,
      tts: false,
      type: corps.type ?? (cite ? 19 : 0),
      flags: corps.flags ?? 0,
    };
    if (cite) {
      // Discord joint le message cité tel qu'il est au moment de l'envoi, ou null s'il a été supprimé.
      Object.defineProperty(message, 'referenced_message', {
        enumerable: true,
        get: () => (this.messages.get(salon)!.includes(cite) ? { ...cite, referenced_message: undefined } : null),
      });
    }
    return message;
  }

  /** Qui reçoit une notification, d'après allowed_mentions. */
  #notifies(salon: Json, corps: Json): string[] {
    const permis = corps.allowed_mentions ?? { parse: ['users', 'roles', 'everyone'] };
    const texte = String(corps.content ?? '');
    const tous = contient(this.droits(this.rose.id, salon), P.MentionEveryone);
    const notifies = [...texte.matchAll(/<@!?(\d+)>/g)].map((m) => m[1]!).filter((id) => permis.parse?.includes('users') || permis.users?.includes(id));
    for (const [, id] of texte.matchAll(/<@&(\d+)>/g)) {
      if ((permis.parse?.includes('roles') || permis.roles?.includes(id)) && (tous || this.roles.get(id!)?.mentionable)) notifies.push(this.roles.get(id!)!.name);
    }
    if (/@(everyone|here)/.test(texte) && permis.parse?.includes('everyone') && tous) notifies.push('@everyone');
    return notifies;
  }

  #accuser(id: string, { type, data }: Json): unknown {
    const attente = this.#attentes.get(id);
    if (!attente) throw inconnu('interaction', 10062);
    if (attente.accuse) throw new Refus(400, 40060, 'Interaction has already been acknowledged.');
    attente.delai = performance.now() - attente.debut;
    if (attente.delai > 3000) throw inconnu('interaction', 10062);
    attente.accuse = true;
    attente.ephemere = ((data?.flags ?? 0) & 64) !== 0;
    attente.differe = type === 5 || type === 6;
    // Répondre à côté (4 et 5) ne touche pas au message qui porte le bouton.
    if (type === 4 || type === 5) attente.porteur = undefined;
    if (type === 9) {
      verifierModal(data);
      attente.modal = data;
    } else if (type === 4 || type === 7) {
      verifierMessage(data);
      attente.etats.push(data);
      if (attente.porteur) this.corriger(attente.porteur, data);
    }
    return undefined;
  }

  #completer(jeton: string, methode: string, corps: Json): unknown {
    const attente = this.#attentes.get(jeton);
    if (!attente?.accuse) throw inconnu('Webhook', 10015);
    verifierMessage(corps);
    const avant = methode === 'PATCH' ? attente.etats.at(-1) : undefined;
    attente.etats.push({ components: [], embeds: [], content: '', ...avant, ...corps });
    if (methode === 'PATCH' && attente.porteur) return this.corriger(attente.porteur, corps);
    return this.#message(this.#salonParDefaut().id, this.rose, corps);
  }
}

/* ------------------------------------------------ Les tailles de Discord */

const cle = (objet: Json, nom: string) => objet[nom] !== undefined;

function longueur(texte: string, min: number, max: number, quoi: string): void {
  assert.ok(typeof texte === 'string' && texte.length >= min && texte.length <= max, `${quoi} : ${texte?.length} caractères, de ${min} à ${max} permis`);
}

function verifierMots({ trigger_metadata }: Json): void {
  const { keyword_filter = [], allow_list = [] } = trigger_metadata ?? {};
  assert.ok(keyword_filter.length <= 1000 && allow_list.length <= 100, 'trop de mots');
  for (const mot of [...keyword_filter, ...allow_list]) longueur(mot, 1, 60, 'mot interdit');
}

function verifierMessage(corps: Json): void {
  if (corps.content) longueur(corps.content, 1, 2000, 'message');
  let total = 0;
  for (const embed of corps.embeds ?? []) {
    if (embed.title) longueur(embed.title, 1, 256, "titre de l'encadré");
    if (embed.description) longueur(embed.description, 1, 4096, "texte de l'encadré");
    if (embed.url) assert.ok(/^(https?|attachment):/.test(embed.url), `adresse refusée : ${embed.url}`);
    if (embed.footer) longueur(embed.footer.text, 1, 2048, "pied de l'encadré");
    if (embed.author) longueur(embed.author.name, 1, 256, "auteur de l'encadré");
    assert.ok((embed.fields?.length ?? 0) <= 25, 'plus de 25 champs');
    for (const champ of embed.fields ?? []) {
      longueur(champ.name, 1, 256, 'nom de champ');
      longueur(champ.value, 1, 1024, `champ « ${champ.name} »`);
      total += champ.name.length + champ.value.length;
    }
    total += (embed.title?.length ?? 0) + (embed.description?.length ?? 0) + (embed.footer?.text.length ?? 0) + (embed.author?.name.length ?? 0);
  }
  assert.ok(total <= 6000, `encadrés trop longs : ${total}`);
  for (const ligne of corps.components ?? []) {
    assert.equal(ligne.type, 1);
    assert.ok(ligne.components.length >= 1 && ligne.components.length <= 5, 'de 1 à 5 boutons par ligne');
    for (const element of ligne.components) {
      if (element.style === 5) assert.match(element.url, /^https:\/\/[^/]+\.[^/]+\//, 'Discord refuse un bouton vers une adresse locale');
      else longueur(element.custom_id, 1, 100, 'custom_id');
      if (element.type === 2) longueur(element.label, 1, 80, 'bouton');
      if (element.type === 3) {
        assert.ok(element.options.length >= 1 && element.options.length <= 25, 'de 1 à 25 choix');
        assert.ok(element.max_values <= element.options.length, 'max_values dépasse le nombre de choix');
        if (element.placeholder) longueur(element.placeholder, 1, 150, 'texte de la liste');
        for (const option of element.options) {
          longueur(option.label, 1, 100, 'choix');
          if (option.description) longueur(option.description, 1, 100, 'description du choix');
        }
      }
    }
  }
}

function verifierModal(modal: Json): void {
  longueur(modal.custom_id, 1, 100, 'custom_id');
  longueur(modal.title, 1, 45, 'titre du formulaire');
  assert.ok(modal.components.length >= 1 && modal.components.length <= 5, 'de 1 à 5 éléments');
  for (const element of modal.components) {
    if (element.type === 10) continue;
    assert.equal(element.type, 18, 'un champ doit être dans une étiquette');
    longueur(element.label, 1, 45, 'étiquette');
    if (element.description) longueur(element.description, 1, 100, "description de l'étiquette");
    assert.equal(element.component.label, undefined, 'étiquette en double');
    assert.ok((element.component.max_length ?? 1) <= 4000, 'champ de plus de 4000 caractères');
  }
}

function verifierCommandes(commandes: Json[]): void {
  assert.ok(commandes.length <= 100, 'plus de 100 commandes');
  assert.equal(new Set(commandes.map((c) => `${c.type ?? 1} ${c.name}`)).size, commandes.length, 'deux commandes du même nom');
  const options = (liste: Json[] = [], ou: string) => {
    assert.ok(liste.length <= 25, `plus de 25 options dans ${ou}`);
    let facultative = false;
    for (const o of liste) {
      assert.match(o.name, /^[-_'\p{L}\p{N}]{1,32}$/u, `nom d'option refusé : ${o.name}`);
      assert.equal(o.name, o.name.toLowerCase());
      longueur(o.description, 1, 100, `description de ${ou} ${o.name}`);
      if (o.type > 2) {
        assert.ok(!(o.required && facultative), `${ou} : une option obligatoire suit une option facultative`);
        facultative ||= !o.required;
      }
      for (const choix of o.choices ?? []) longueur(choix.name, 1, 100, 'choix');
      options(o.options, `${ou} ${o.name}`);
    }
  };
  for (const commande of commandes) {
    if ((commande.type ?? 1) === 1) {
      assert.match(commande.name, /^[-_'\p{L}\p{N}]{1,32}$/u, `nom de commande refusé : ${commande.name}`);
      longueur(commande.description, 1, 100, `description de /${commande.name}`);
      options(commande.options, `/${commande.name}`);
    } else {
      longueur(commande.name, 1, 32, 'nom du menu');
    }
  }
}

/* --------------------------------------------------- Lancer Rose dessus */

export interface Essai {
  faux: FauxDiscord;
  rose: Client;
  memoire: Memoire;
  dossier: string;
  fermer: () => Promise<void>;
}

export async function lancer(
  faux: FauxDiscord,
  cerveau?: Cerveau,
  dossier = mkdtempSync(join(tmpdir(), 'rose-')),
  construire?: (memoire: Memoire) => Tableau,
): Promise<Essai> {
  await faux.ouvrir();
  const memoire = new Memoire(dossier);
  await preparerApplication(faux.jeton, { api: faux.adresse });
  const tableau = construire?.(memoire);
  const rose = creerRose({ memoire, cerveau, tableau }, { rest: { api: faux.adresse } });
  await rose.login(faux.jeton);
  await jusqua(() => faux.commandes.length, 'les commandes de Rose');
  return {
    faux,
    rose,
    memoire,
    dossier,
    fermer: async () => {
      await tableau?.fermer();
      await rose.destroy();
      await faux.fermer();
      rmSync(dossier, { recursive: true, force: true });
    },
  };
}

/** Installe le plan en passant par la commande et le bouton, comme un responsable. */
export async function installerPlan(faux: FauxDiscord): Promise<string> {
  const apercu = await faux.commande(faux.proprietaire, 'modele', {}, 'installer');
  const clic = await faux.clic(faux.proprietaire, apercu.etats[0]!, 'modele:installer');
  return (await faux.affiche(clic, 2)).content;
}
