/**
 * Le tableau de bord : un petit serveur web, servi par Rose elle-même. Les pages
 * sont dans le dossier web/, et les actions dans api.ts.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import type { Client, GuildMember } from 'discord.js';
import { Acces, CINQ_MINUTES, type Identite, UNE_SEMAINE } from '../acces.ts';
import type { Cerveau } from '../cerveau.ts';
import { type Demande, DIX_MINUTES, type Liaison, relier } from '../liaison.ts';
import type { Memoire } from '../memoire.ts';
import { siAbsent } from '../serveur.ts';
import { estEquipe, repondre, type Reponse } from './api.ts';

export interface Options {
  memoire: Memoire;
  cerveau?: Cerveau | undefined;
  /** L'adresse où les gens ouvrent le tableau de bord, sans barre à la fin. */
  adresse: string;
  /** Le « Client Secret » de l'application : il ajoute le bouton « Se connecter avec Discord ». */
  secret?: string | undefined;
  /** L'application GitHub d'Eldia : elle permet à chacun de relier son compte. */
  liaison?: Liaison | undefined;
  /** Seulement pour les essais. */
  discord?: { autoriser: string; api: string };
}

const DISCORD = { autoriser: 'https://discord.com/oauth2/authorize', api: 'https://discord.com/api/v10' };

/** L'adresse publique, que les hébergeurs donnent chacun à leur façon. */
export function adressePublique(env: NodeJS.ProcessEnv, port: number): string {
  const choisie =
    env.ROSE_ADRESSE?.trim() ||
    env.RENDER_EXTERNAL_URL?.trim() ||
    (env.RAILWAY_PUBLIC_DOMAIN?.trim() && `https://${env.RAILWAY_PUBLIC_DOMAIN.trim()}`) ||
    `http://localhost:${port}`;
  return choisie.replace(/\/+$/, '');
}

/* ------------------------------------------------------------------ Pages */

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

interface Page {
  type: string;
  corps: Buffer;
  compresse: Buffer;
  marque: string;
}

/** Tout est lu au démarrage : une adresse inventée ne peut donc atteindre aucun autre fichier. */
function lirePages(): Map<string, Page> {
  const racine = fileURLToPath(new URL('../..', import.meta.url));
  const fichiers = readdirSync(join(racine, 'web'), { recursive: true, encoding: 'utf8' })
    .filter((nom) => TYPES[extname(nom)])
    .map((nom) => [`/${nom}`, join(racine, 'web', nom)] as const);
  return new Map(
    [...fichiers, ['/rose.svg', join(racine, 'images/rose.svg')] as const].map(([adresse, fichier]) => {
      const corps = readFileSync(fichier);
      return [
        adresse === '/index.html' ? '/' : adresse,
        {
          type: TYPES[extname(fichier)]!,
          corps,
          compresse: brotliCompressSync(corps),
          marque: `"${createHash('sha256').update(corps).digest('base64url').slice(0, 20)}"`,
        },
      ];
    }),
  );
}

/* ------------------------------------------------------------------ Serveur */

const COOKIE = 'rose';
const ETAT = 'rose-etat';
const ETAT_GITHUB = 'rose-github';
const CORPS_MAX = 64 * 1024;
/** Par personne et par minute : bien plus que quelqu'un, bien moins qu'un robot. */
const CADENCE = 240;

export class Tableau {
  readonly #options: Options;
  /** On n'entre qu'avec un code, que Rose remet dans Discord à la personne qui le demande. */
  readonly #codes = new Acces<Identite>(CINQ_MINUTES);
  readonly #sessions = new Acces<Identite>(UNE_SEMAINE);
  readonly #pages = lirePages();
  readonly #cadences = new Map<string, { minute: number; nombre: number }>();
  #rose?: Client;
  #serveur?: Server;

  constructor(options: Options) {
    this.#options = options;
  }

  get ouvert(): boolean {
    return !!this.#serveur?.listening;
  }

  /** Sans hébergement, le tableau de bord ne s'ouvre que sur la machine de Rose. */
  get local(): boolean {
    return /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(this.#options.adresse);
  }

  /** Le lien personnel que donne /tableau. Le code est après le « # » : il n'apparaît dans aucun journal de serveur. */
  lien(qui: Identite): string {
    return `${this.#options.adresse}/#code=${this.#codes.ouvrir(qui)}`;
  }

  /** Vrai si chacun peut relier son compte GitHub. */
  get relie(): boolean {
    return this.ouvert && !!this.#options.liaison;
  }

  /** Le lien personnel que donne /github, ou null si on ne peut pas relier de compte. */
  lienGithub(demande: Demande): string | null {
    const { liaison, adresse } = this.#options;
    return liaison && this.ouvert ? `${adresse}/#github=${liaison.inviter(demande)}` : null;
  }

  async ouvrir(rose: Client, port: number, hote: string): Promise<void> {
    this.#rose = rose;
    const serveur = createServer((requete, reponse) => void this.#servir(requete, reponse));
    await new Promise<void>((pret, rate) => {
      serveur.once('error', rate);
      serveur.listen(port, hote, pret);
    });
    this.#serveur = serveur;
  }

  async fermer(): Promise<void> {
    const serveur = this.#serveur;
    this.#serveur = undefined;
    serveur?.closeAllConnections();
    await new Promise((fini) => (serveur ? serveur.close(fini) : fini(undefined)));
  }

  async #servir(requete: IncomingMessage, reponse: ServerResponse): Promise<void> {
    const https = this.#options.adresse.startsWith('https:');
    for (const [nom, valeur] of Object.entries(ENTETES)) reponse.setHeader(nom, valeur);
    if (https) reponse.setHeader('strict-transport-security', 'max-age=31536000');
    try {
      const url = new URL(requete.url ?? '/', 'http://rose');
      if (url.pathname.startsWith('/api/')) return await this.#api(requete, reponse, url.pathname.slice(4));
      if (requete.method !== 'GET' && requete.method !== 'HEAD') return envoyer(reponse, { statut: 405, corps: { erreur: 'Méthode refusée.' } });
      if (url.pathname === '/etat') return envoyer(reponse, { corps: { ok: true, connectee: !!this.#rose?.isReady() } });
      if (url.pathname === '/connexion') return this.#versDiscord(reponse);
      if (url.pathname === '/retour') return await this.#deDiscord(requete, reponse, url.searchParams);
      if (url.pathname === '/github/retour') return await this.#deGithub(requete, reponse, url.searchParams);
      const page = this.#pages.get(url.pathname);
      if (!page) return envoyer(reponse, { statut: 404, corps: { erreur: "Cette page n'existe pas." } });
      this.#page(requete, reponse, page);
    } catch (erreur) {
      console.error('Tableau de bord :', erreur);
      if (reponse.headersSent) reponse.destroy();
      else envoyer(reponse, { statut: 500, corps: { erreur: 'Une erreur est survenue. Réessayez.' } });
    }
  }

  #page(requete: IncomingMessage, reponse: ServerResponse, page: Page): void {
    reponse.setHeader('etag', page.marque);
    reponse.setHeader('cache-control', 'no-cache');
    reponse.setHeader('vary', 'accept-encoding');
    if (requete.headers['if-none-match'] === page.marque) return void reponse.writeHead(304).end();
    const compresse = /\bbr\b/.test(String(requete.headers['accept-encoding'] ?? ''));
    if (compresse) reponse.setHeader('content-encoding', 'br');
    const corps = compresse ? page.compresse : page.corps;
    reponse.writeHead(200, { 'content-type': page.type, 'content-length': corps.length });
    reponse.end(requete.method === 'HEAD' ? undefined : corps);
  }

  /* ------------------------------------------------------------- Actions */

  async #api(requete: IncomingMessage, reponse: ServerResponse, chemin: string): Promise<void> {
    const methode = requete.method ?? 'GET';
    // Une autre page web ne peut rien demander ici au nom de la personne connectée.
    if (methode !== 'GET' && !memeOrigine(requete, this.#options.adresse)) {
      return envoyer(reponse, { statut: 403, corps: { erreur: 'Demande refusée.' } });
    }
    const session = lireCookie(requete, COOKIE);
    let corps: unknown;
    try {
      corps = methode === 'GET' ? undefined : await lireCorps(requete);
    } catch {
      return envoyer(reponse, { statut: 400, corps: { erreur: 'Demande illisible.' } });
    }

    if (methode === 'GET' && chemin === '/acces') return envoyer(reponse, { corps: { discord: !!this.#options.secret } });
    if (methode === 'POST' && chemin === '/entrer') {
      const code = (corps as { code?: unknown } | undefined)?.code;
      const arrivant = typeof code === 'string' ? this.#codes.prendre(code) : null;
      if (!arrivant) {
        return envoyer(reponse, { statut: 401, corps: { erreur: 'Ce lien a déjà servi, ou il a expiré. Tapez /tableau dans Discord pour en avoir un autre.' } });
      }
      this.#poser(reponse, COOKIE, this.#sessions.ouvrir(arrivant), UNE_SEMAINE, 'Strict');
      return envoyer(reponse, { corps: {} });
    }
    if (methode === 'POST' && chemin === '/sortir') {
      if (session) this.#sessions.prendre(session);
      this.#poser(reponse, COOKIE, '', 0, 'Strict');
      return envoyer(reponse, { corps: {} });
    }

    if (methode === 'POST' && (chemin === '/github' || chemin === '/github/partir')) {
      return await this.#versGithub(reponse, (corps as { code?: unknown } | undefined)?.code, chemin === '/github/partir');
    }

    const qui = session ? this.#sessions.lire(session) : null;
    if (!qui) return envoyer(reponse, { statut: 401, corps: { erreur: 'Connectez-vous.' } });
    if (!this.#rose?.isReady()) {
      return envoyer(reponse, { statut: 503, corps: { erreur: 'Je me reconnecte à Discord. Réessayez dans un instant.' } });
    }
    if (!this.#cadence(qui)) {
      return envoyer(reponse, { statut: 429, corps: { erreur: 'Trop de demandes. Attendez une minute.' } });
    }
    const { memoire, cerveau } = this.#options;
    envoyer(reponse, await repondre(methode, chemin, corps, qui, { rose: this.#rose, memoire, cerveau }));
  }

  #cadence({ serveur, personne }: Identite): boolean {
    const minute = Math.floor(Date.now() / 60_000);
    const cle = `${serveur}:${personne}`;
    const cadence = this.#cadences.get(cle);
    if (cadence?.minute === minute) return ++cadence.nombre <= CADENCE;
    this.#cadences.set(cle, { minute, nombre: 1 });
    return true;
  }

  #poser(reponse: ServerResponse, nom: string, valeur: string, duree: number, portee: 'Strict' | 'Lax'): void {
    const secure = this.#options.adresse.startsWith('https:') ? '; Secure' : '';
    reponse.appendHeader(
      'set-cookie',
      `${nom}=${valeur}; Path=/; HttpOnly; SameSite=${portee}; Max-Age=${Math.floor(duree / 1000)}${secure}`,
    );
  }

  /* -------------------------------------------- Se connecter avec Discord */

  get #discord() {
    return this.#options.discord ?? DISCORD;
  }

  #versDiscord(reponse: ServerResponse): void {
    if (!this.#options.secret || !this.#rose?.isReady()) return rediriger(reponse, '/');
    const etat = randomBytes(24).toString('base64url');
    this.#poser(reponse, ETAT, etat, 10 * 60_000, 'Lax');
    const demande = new URLSearchParams({
      client_id: this.#rose.application.id,
      redirect_uri: `${this.#options.adresse}/retour`,
      response_type: 'code',
      scope: 'identify',
      state: etat,
      prompt: 'none',
    });
    rediriger(reponse, `${this.#discord.autoriser}?${demande}`);
  }

  async #deDiscord(requete: IncomingMessage, reponse: ServerResponse, recu: URLSearchParams): Promise<void> {
    const { secret, adresse } = this.#options;
    const etat = lireCookie(requete, ETAT);
    const code = recu.get('code');
    this.#poser(reponse, ETAT, '', 0, 'Lax');
    // Sans cette vérification, quelqu'un pourrait faire entrer une autre personne à sa place.
    if (!secret || !this.#rose?.isReady() || !code || !etat || recu.get('state') !== etat) return rediriger(reponse, '/#refus=discord');
    try {
      const jeton = await fetch(`${this.#discord.api}/oauth2/token`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          authorization: `Basic ${Buffer.from(`${this.#rose.application.id}:${secret}`).toString('base64')}`,
        },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: `${adresse}/retour` }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!jeton.ok) throw new Error(`Discord a répondu ${jeton.status}`);
      const { access_token } = (await jeton.json()) as { access_token: string };
      const profil = await fetch(`${this.#discord.api}/users/@me`, {
        headers: { authorization: `Bearer ${access_token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!profil.ok) throw new Error(`Discord a répondu ${profil.status}`);
      const { id } = (await profil.json()) as { id: string };
      const serveur = await this.#serveurDe(id);
      if (!serveur) return rediriger(reponse, '/#refus=equipe');
      this.#poser(reponse, COOKIE, this.#sessions.ouvrir({ serveur, personne: id }), UNE_SEMAINE, 'Strict');
      rediriger(reponse, '/');
    } catch (erreur) {
      console.error('Connexion avec Discord :', erreur);
      rediriger(reponse, '/#refus=discord');
    }
  }

  /** Le serveur de Rose où cette personne fait partie de l'équipe. */
  async #serveurDe(personne: string): Promise<string | null> {
    for (const serveur of this.#rose!.guilds.cache.values()) {
      const membre = await serveur.members.fetch(personne).catch(() => null);
      if (membre && estEquipe(membre)) return serveur.id;
    }
    return null;
  }

  /* -------------------------------------------------- Relier son GitHub */

  /** La page du lien personnel : d'abord dire à qui il est, puis partir vers GitHub. */
  async #versGithub(reponse: ServerResponse, code: unknown, partir: boolean): Promise<void> {
    const { liaison } = this.#options;
    const demande = typeof code === 'string' ? liaison?.lire(code) : null;
    const membre = demande && (await this.#membre(demande));
    const depart = membre && partir ? liaison?.partir(code as string) : null;
    if (!membre || (partir && !depart)) {
      return envoyer(reponse, { statut: 410, corps: { erreur: 'Ce lien a déjà servi, ou il a expiré. Tapez /github dans Discord pour en avoir un autre.' } });
    }
    if (!depart) {
      return envoyer(reponse, { corps: { nom: membre.displayName, avatar: membre.displayAvatarURL({ size: 128 }), serveur: membre.guild.name } });
    }
    this.#poser(reponse, ETAT_GITHUB, depart.etat, DIX_MINUTES, 'Lax');
    envoyer(reponse, { corps: { adresse: depart.adresse } });
  }

  async #deGithub(requete: IncomingMessage, reponse: ServerResponse, recu: URLSearchParams): Promise<void> {
    const { liaison, memoire } = this.#options;
    const etat = lireCookie(requete, ETAT_GITHUB);
    this.#poser(reponse, ETAT_GITHUB, '', 0, 'Lax');
    // Le départ et le retour se font dans le même navigateur : sinon, quelqu'un pourrait faire relier le compte GitHub d'une autre personne au sien.
    const depart = etat && recu.get('state') === etat ? liaison?.revenir(etat) : null;
    if (!liaison || !depart) return rediriger(reponse, '/#echec=navigateur');
    const code = recu.get('code');
    if (!code) return rediriger(reponse, `/#echec=${recu.get('error') === 'access_denied' ? 'annule' : 'github'}`);
    const { demande, preuve } = depart;
    try {
      const compte = await liaison.identifier(code, preuve);
      if (!(await this.#membre(demande))) return rediriger(reponse, '/#echec=parti');
      relier(memoire, demande, compte);
      demande.prevenir().catch((erreur: unknown) => console.error('Réponse à /github :', erreur));
      rediriger(reponse, `/#relie=${compte.nom}`);
    } catch (erreur) {
      console.error('Compte GitHub :', erreur);
      rediriger(reponse, '/#echec=github');
    }
  }

  async #membre({ serveur, personne }: Identite): Promise<GuildMember | null> {
    return (await this.#rose?.guilds.cache.get(serveur)?.members.fetch(personne).catch(siAbsent)) ?? null;
  }
}

/* ------------------------------------------------------------------ Outils */

const ENTETES = {
  'content-security-policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self' https://cdn.discordapp.com",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'x-robots-tag': 'noindex',
};

function envoyer(reponse: ServerResponse, { statut = 200, corps }: Reponse): void {
  reponse.writeHead(statut, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  reponse.end(JSON.stringify(corps));
}

function rediriger(reponse: ServerResponse, adresse: string): void {
  reponse.writeHead(302, { location: adresse, 'cache-control': 'no-store' }).end();
}

/** Un navigateur dit toujours d'où vient une demande qui modifie quelque chose. */
function memeOrigine({ headers }: IncomingMessage, adresse: string): boolean {
  const { origin, host } = headers;
  if (!origin || !URL.canParse(origin)) return false;
  return new URL(origin).host === host || origin === new URL(adresse).origin;
}

function lireCookie({ headers }: IncomingMessage, nom: string): string | undefined {
  const trouve = headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${nom}=`));
  return trouve?.slice(nom.length + 1) || undefined;
}

async function lireCorps(requete: IncomingMessage): Promise<unknown> {
  if (!requete.headers['content-type']?.startsWith('application/json')) throw new Error('JSON attendu');
  const morceaux: Buffer[] = [];
  let taille = 0;
  for await (const morceau of requete as AsyncIterable<Buffer>) {
    taille += morceau.length;
    if (taille > CORPS_MAX) throw new Error('trop long');
    morceaux.push(morceau);
  }
  return taille ? (JSON.parse(Buffer.concat(morceaux).toString('utf8')) as unknown) : {};
}
