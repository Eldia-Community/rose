import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { PermissionFlagsBits as P } from 'discord.js';
import { Sessions } from '../src/web/sessions.ts';
import { adressePublique, Tableau } from '../src/web/tableau.ts';
import { type Essai, FauxDiscord, identifiant, installerPlan, type Json, jusqua, lancer } from './faux-discord.ts';

let essai: Essai;
let faux: FauxDiscord;
let tableau: Tableau;
let adresse = '';
/** Le faux Discord qui dit qui se connecte. */
let connexions: Server;
let arrivant = '';
const qui: Record<'alice' | 'bora' | 'mod' | 'chef', string> = { alice: '', bora: '', mod: '', chef: '' };

const ecouter = (serveur: Server) =>
  new Promise<number>((pret) => serveur.listen(0, '127.0.0.1', () => pret((serveur.address() as AddressInfo).port)));

before(async () => {
  connexions = createServer((requete, reponse) => {
    const morceaux: Buffer[] = [];
    requete.on('data', (m: Buffer) => morceaux.push(m));
    requete.on('end', () => {
      const repondre = (statut: number, corps: Json) => reponse.writeHead(statut, { 'content-type': 'application/json' }).end(JSON.stringify(corps));
      if (requete.url === '/api/oauth2/token') {
        const recu = new URLSearchParams(Buffer.concat(morceaux).toString());
        const attendu = `Basic ${Buffer.from(`${faux.application.id}:secret-de-test`).toString('base64')}`;
        const bon = requete.headers.authorization === attendu && recu.get('code') === 'bon' && recu.get('redirect_uri') === `${adresse}/retour`;
        return repondre(bon ? 200 : 400, bon ? { access_token: 'acces' } : { error: 'invalid_grant' });
      }
      const bon = requete.url === '/api/users/@me' && requete.headers.authorization === 'Bearer acces';
      return repondre(bon ? 200 : 401, { id: arrivant });
    });
  });
  const api = `http://127.0.0.1:${await ecouter(connexions)}/api`;
  const reserve = createServer();
  const port = await ecouter(reserve);
  await new Promise((fini) => reserve.close(fini));
  adresse = `http://127.0.0.1:${port}`;

  faux = new FauxDiscord();
  essai = await lancer(faux, undefined, undefined, (memoire) => {
    tableau = new Tableau({ memoire, adresse, secret: 'secret-de-test', discord: { autoriser: 'https://discord.example/autoriser', api } });
    return tableau;
  });
  await installerPlan(faux);
  essai.memoire.modifier(faux.guilde, ({ reglages: r }) => (r.raid.actif = r.rafale.actif = r.copies.actif = false));
  for (const nom of Object.keys(qui) as (keyof typeof qui)[]) qui[nom] = faux.arriver(nom).user.id;
  for (const nom of ['alice', 'bora'] as const) faux.donner(qui[nom], 'Membre');
  faux.donner(qui.mod, '🛡️ Modérateur');
  faux.donner(qui.chef, '🛠️ Admin');
  const cache = essai.rose.guilds.cache.first()!.members.cache;
  await jusqua(() => cache.get(qui.chef)?.roles.cache.size === 2, 'les rôles de départ');
  await faux.prochain('arrivées', 3);
  // Le tableau de bord s'ouvre après : /tableau doit d'abord dire qu'il est éteint.
  assert.match((await faux.commande(qui.mod, 'tableau')).etats[0]!.content, /éteint/);
  await tableau.ouvrir(essai.rose, port, '127.0.0.1');
});
after(async () => {
  await essai.fermer();
  await new Promise((fini) => connexions.close(fini));
});

/* ------------------------------------------------------------- Navigateur */

type Resultat = { statut: number; corps: Json };

/** Ce que fait la page : des demandes au même endroit, avec le cookie reçu. */
class Navigateur {
  cookie = '';

  async demander(methode: string, chemin: string, corps?: unknown, entetes: Record<string, string> = {}): Promise<Resultat> {
    const reponse = await fetch(`${adresse}/api${chemin}`, {
      method: methode,
      headers: { cookie: this.cookie, ...(methode === 'GET' ? {} : { origin: adresse, 'content-type': 'application/json' }), ...entetes },
      ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
    });
    const pose = reponse.headers.getSetCookie().find((c) => c.startsWith('rose='));
    if (pose) this.cookie = pose.split(';')[0]!;
    return { statut: reponse.status, corps: (await reponse.json()) as Json };
  }
  lire = (chemin: string) => this.demander('GET', chemin);
}

async function entrer(personne: string): Promise<Navigateur> {
  const navigateur = new Navigateur();
  const { content } = (await faux.commande(personne, 'tableau')).etats[0]!;
  const code = content.match(/#code=([\w-]+)$/)![1]!;
  const { statut } = await navigateur.demander('POST', '/entrer', { code });
  assert.equal(statut, 200);
  return navigateur;
}

/* --------------------------------------------------------------- Entrer */

test('les pages : servies à tous, bien protégées, et rien d’autre que les pages', async () => {
  const page = await fetch(adresse, { headers: { 'accept-encoding': 'identity' } });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type')!, /^text\/html/);
  const regles = page.headers.get('content-security-policy')!;
  for (const regle of ["default-src 'none'", "script-src 'self'", "frame-ancestors 'none'"]) assert.ok(regles.includes(regle), regle);
  assert.ok(!regles.includes('unsafe'));
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  const marque = page.headers.get('etag')!;
  assert.equal((await fetch(adresse, { headers: { 'if-none-match': marque } })).status, 304);
  // fetch décompresse : le texte doit être le même.
  assert.equal(await (await fetch(adresse)).text(), await page.text());

  // Chaque fichier demandé par un autre existe, et rien ne vient d'ailleurs.
  const vus = new Set(['/']);
  for (const chemin of vus) {
    const reponse = await fetch(adresse + chemin);
    assert.equal(reponse.status, 200, chemin);
    if (!/html|javascript|css/.test(reponse.headers.get('content-type')!)) continue;
    const texte = await reponse.text();
    for (const [, lien] of texte.matchAll(/(?:from |href="|src="|src: '|url\()'?([./][^'")]+)/g)) vus.add(new URL(lien!, `http://x${chemin}`).pathname);
    assert.doesNotMatch(texte, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(/, `${chemin} : du texte écrit par quelqu'un ne doit jamais devenir du HTML`);
  }
  for (const attendu of ['/rose.js', '/rose.css', '/rose.svg', '/police/rubik.woff2', '/pages/membres.js', '/graphique.js']) assert.ok(vus.has(attendu), attendu);

  for (const chemin of ['/.env', '/..%2f.env', '/%2e%2e/package.json', '/src/index.ts', '/donnees', '/index.html']) {
    assert.equal((await fetch(adresse + chemin)).status, 404, chemin);
  }
  assert.deepEqual(await (await fetch(`${adresse}/etat`)).json(), { ok: true, connectee: true });
  assert.equal((await fetch(adresse, { method: 'POST' })).status, 405);
});

test('/tableau : un lien personnel, qui ne sert qu’une fois', async () => {
  const r = await faux.commande(qui.mod, 'tableau');
  assert.ok(r.ephemere);
  const { content } = r.etats[0]!;
  assert.match(content, /une seule fois, pendant 5 minutes.*\nIl ne s'ouvre que sur l'ordinateur qui me fait tourner\.\n/);
  const code = content.match(/#code=([\w-]{43})$/)![1]!;
  await assert.rejects(faux.commande(qui.alice, 'tableau'), /n'est pas proposée/);

  const n = new Navigateur();
  assert.equal((await n.lire('/moi')).statut, 401);
  assert.equal((await n.demander('POST', '/entrer', { code })).statut, 200);
  const { corps } = await n.lire('/moi');
  assert.equal(corps.membre.nom, 'mod');
  assert.deepEqual(corps.droits, { moderer: true, expulser: true, bannir: false, roles: false, salons: false, regler: false });
  assert.match((await new Navigateur().demander('POST', '/entrer', { code })).corps.erreur, /déjà servi/);

  await n.demander('POST', '/sortir', {});
  assert.equal((await n.lire('/moi')).statut, 401);
  for (const faux of [undefined, null, 5, '', {}, 'x'.repeat(43)]) {
    assert.equal((await n.demander('POST', '/entrer', { code: faux })).statut, 401);
  }
});

test('les codes et les sessions finissent par expirer', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const sessions = new Sessions();
  const identite = { serveur: '1', personne: '2' };
  const tard = sessions.inviter(identite);
  t.mock.timers.tick(5 * 60_000 + 1);
  assert.equal(sessions.entrer(tard), null);
  const session = sessions.entrer(sessions.inviter(identite))!;
  assert.equal(sessions.lire(session)!.personne, '2');
  t.mock.timers.tick(7 * 24 * 3600_000 + 1);
  assert.equal(sessions.lire(session), null);
});

test('une adresse publique : bouton dans Discord, cookie réservé à https', async () => {
  const env = (e: NodeJS.ProcessEnv) => adressePublique(e, 8770);
  assert.equal(env({}), 'http://localhost:8770');
  assert.equal(env({ RAILWAY_PUBLIC_DOMAIN: 'rose.up.railway.app' }), 'https://rose.up.railway.app');
  assert.equal(env({ RENDER_EXTERNAL_URL: 'https://rose.onrender.com/' }), 'https://rose.onrender.com');
  assert.equal(env({ ROSE_ADRESSE: 'https://rose.cd', RENDER_EXTERNAL_URL: 'https://x.onrender.com' }), 'https://rose.cd');

  const public_ = new Tableau({ memoire: essai.memoire, adresse: 'https://rose.cd' });
  assert.equal(public_.local, false);
  const port = await new Promise<number>((pret) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => pret(port));
    });
  });
  await public_.ouvrir(essai.rose, port, '127.0.0.1');
  try {
    const code = public_.lien({ serveur: faux.guilde, personne: qui.chef }).split('#code=')[1];
    const reponse = await fetch(`http://127.0.0.1:${port}/api/entrer`, {
      method: 'POST',
      headers: { origin: 'https://rose.cd', 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    assert.match(reponse.headers.getSetCookie()[0]!, /^rose=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=604800; Secure$/);
    assert.ok(reponse.headers.get('strict-transport-security'));
  } finally {
    await public_.fermer();
  }
});

test('une autre page web ne peut rien faire au nom de la personne connectée', async () => {
  const chef = await entrer(qui.chef);
  const deja = faux.dans('annonces').length;
  const annonce = { titre: 'Piège', texte: 'x' };
  for (const origin of ['https://mechant.example', 'null', `${adresse}.mechant.example`]) {
    assert.equal((await chef.demander('POST', '/annonces', annonce, { origin })).statut, 403, origin);
  }
  const sansOrigine = await fetch(`${adresse}/api/annonces`, { method: 'POST', headers: { cookie: chef.cookie, 'content-type': 'application/json' }, body: JSON.stringify(annonce) });
  assert.equal(sansOrigine.status, 403);
  // Un formulaire d'une autre page ne sait pas envoyer du JSON.
  assert.equal((await chef.demander('POST', '/annonces', annonce, { 'content-type': 'text/plain' })).statut, 400);
  assert.equal((await chef.demander('POST', '/annonces', { titre: 'x', texte: 'x'.repeat(70_000) })).statut, 400);
  assert.equal(faux.dans('annonces').length, deja);
});

/* ------------------------------------------------ Se connecter avec Discord */

async function parDiscord(personne: string, { code = 'bon', etat }: { code?: string; etat?: string } = {}) {
  arrivant = personne;
  const aller = await fetch(`${adresse}/connexion`, { redirect: 'manual' });
  const vers = new URL(aller.headers.get('location')!);
  const pose = aller.headers.getSetCookie()[0]!;
  assert.match(pose, /^rose-etat=[\w-]+; Path=\/; HttpOnly; SameSite=Lax/);
  assert.equal(vers.searchParams.get('scope'), 'identify');
  assert.equal(vers.searchParams.get('redirect_uri'), `${adresse}/retour`);
  const retour = await fetch(`${adresse}/retour?code=${code}&state=${etat ?? vers.searchParams.get('state')}`, {
    redirect: 'manual',
    headers: { cookie: pose.split(';')[0]! },
  });
  const session = retour.headers.getSetCookie().find((c) => c.startsWith('rose='));
  return { ou: retour.headers.get('location'), session: session?.split(';')[0] };
}

test('le bouton « Se connecter avec Discord » : l’équipe entre, les autres non', async () => {
  assert.deepEqual((await new Navigateur().lire('/acces')).corps, { discord: true });
  const entree = await parDiscord(qui.chef);
  assert.equal(entree.ou, '/');
  const n = new Navigateur();
  n.cookie = entree.session!;
  assert.equal((await n.lire('/moi')).corps.membre.nom, 'chef');

  assert.deepEqual(await parDiscord(qui.alice), { ou: '/#refus=equipe', session: undefined });
  assert.deepEqual(await parDiscord(identifiant()), { ou: '/#refus=equipe', session: undefined });
  assert.deepEqual(await parDiscord(qui.chef, { etat: 'invente' }), { ou: '/#refus=discord', session: undefined });
  assert.deepEqual(await parDiscord(qui.chef, { code: 'mauvais' }), { ou: '/#refus=discord', session: undefined });
});

/* ------------------------------------------------------------------ Droits */

test('chacun ne fait que ce que son rôle permet, et perdre son rôle ferme la porte', async () => {
  const mod = await entrer(qui.mod);
  for (const [methode, chemin] of [
    ['GET', '/reglages'],
    ['PUT', '/reglages'],
    ['PUT', '/filtres'],
    ['GET', '/annonces'],
    ['POST', '/annonces'],
    ['PUT', '/commandes'],
    ['GET', '/salons'],
    ['POST', '/plan'],
    ['GET', '/bannis'],
    ['POST', `/membres/${qui.alice}/bannir`],
    ['PUT', `/membres/${qui.alice}/roles/${faux.role('Membre').id}`],
  ] as const) {
    assert.equal((await mod.demander(methode, chemin, methode === 'GET' ? undefined : { raison: 'x', effacer: 0 })).statut, 403, `${methode} ${chemin}`);
  }
  assert.equal((await mod.demander('POST', `/membres/${qui.alice}/effacer`, {})).statut, 404);
  // Des mots que JavaScript connaît, mais que Rose ne connaît pas.
  const chef = await entrer(qui.chef);
  for (const mot of ['constructor', 'tostring', 'valueof']) {
    assert.equal((await chef.demander('POST', `/membres/${qui.alice}/${mot}`, { raison: 'essai', effacer: 0 })).statut, 404);
    assert.equal((await chef.demander('GET', `/membres/${mot}`)).statut, 404);
  }
  assert.ok(faux.membres.has(qui.alice), 'personne n’a été banni');
  assert.equal((await mod.lire('/membres/..%2f..%2freglages')).statut, 404);

  const passager = faux.arriver('passager').user.id;
  faux.donner(passager, '🛡️ Modérateur');
  const cache = essai.rose.guilds.cache.first()!.members.cache;
  await jusqua(() => cache.get(passager)?.permissions.has(P.ModerateMembers), 'son rôle');
  const n = await entrer(passager);
  assert.equal((await n.lire('/membres')).statut, 200);
  faux.retirer(passager, '🛡️ Modérateur');
  await jusqua(() => !cache.get(passager)?.permissions.has(P.ModerateMembers), 'son départ de l’équipe');
  const refus = await n.lire('/membres');
  assert.equal(refus.statut, 403);
  assert.equal(refus.corps.equipe, false);
});

/* ------------------------------------------------------------------ Membres */

test('la page des membres : lire, avertir, faire taire, donner un rôle', async () => {
  const mod = await entrer(qui.mod);
  const { corps } = await mod.lire('/membres');
  const alice = corps.membres.find((m: Json) => m.id === qui.alice);
  assert.equal(alice.nom, 'alice');
  assert.deepEqual(alice.roles, [corps.acces]);
  assert.ok(corps.membres.find((m: Json) => m.id === qui.mod).intouchable, 'on ne se sanctionne pas soi-même');
  assert.ok(corps.roles.every((r: Json) => !r.donnable || r.nom !== '🛠️ Admin'));

  const agir = (personne: string, action: string, envoi: Json) => mod.demander('POST', `/membres/${personne}/${action}`, envoi);
  assert.match((await agir(qui.alice, 'avertir', { raison: '  ' })).corps.erreur, /Il manque la raison/);
  assert.equal((await agir(qui.alice, 'avertir', { raison: 'Spam' })).corps.message, 'alice a maintenant 1 avertissement.');
  assert.match(faux.prives.at(-1)!.texte, /avertissement sur Eldia Community\.\nRaison : Spam/);
  assert.match(JSON.stringify(faux.dans('journal').at(-1)!.embeds), new RegExp(`<@${qui.mod}>`), 'au nom de la personne, pas de Rose');
  const fiche = (await mod.lire(`/membres/${qui.alice}`)).corps;
  assert.deepEqual(fiche.avertissements.map((a: Json) => [a.raison, a.par]), [['Spam', 'mod']]);
  assert.match((await mod.demander('DELETE', `/membres/${qui.alice}/avertissements/1`)).corps.message, /retiré/);
  assert.match((await mod.demander('DELETE', `/membres/${qui.alice}/avertissements/1`)).corps.erreur, /n'existe plus/);

  assert.match((await agir(qui.alice, 'sourdine', { raison: 'Calme', duree: 3600 })).corps.message, /ne peut plus écrire pendant 1 heure/);
  assert.ok(faux.membres.get(qui.alice)!.communication_disabled_until);
  assert.match((await agir(qui.alice, 'sourdine', { raison: 'Fini', duree: 0 })).corps.message, /peut de nouveau écrire/);
  for (const duree of [-1, 1e9, '60', null]) assert.equal((await agir(qui.alice, 'sourdine', { raison: 'x', duree })).statut, 400);

  assert.match((await agir(qui.chef, 'avertir', { raison: 'x' })).corps.erreur, /rôle égal ou supérieur/);
  assert.match((await agir(faux.proprietaire, 'expulser', { raison: 'x' })).corps.erreur, /possède le serveur/);
  assert.match((await agir(identifiant(), 'avertir', { raison: 'x' })).corps.erreur, /n'est plus sur le serveur/);

  const chef = await entrer(qui.chef);
  const role = (nom: string, donner: boolean) => chef.demander('PUT', `/membres/${qui.alice}/roles/${faux.role(nom).id}`, { donner });
  assert.match((await role('Python', true)).corps.message, /alice a maintenant le rôle Python/);
  assert.ok(faux.membres.get(qui.alice)!.roles.includes(faux.role('Python').id));
  assert.match((await role('Python', false)).corps.message, /n'a plus le rôle/);
  assert.match((await role('🛠️ Admin', true)).corps.erreur, /au-dessus du vôtre/, 'on ne donne pas son propre rang');
  assert.match((await role('Rose', true)).corps.erreur, /Vous ne pouvez pas donner ce rôle/);
});

test('bannir, voir la liste, puis permettre de revenir', async () => {
  const chef = await entrer(qui.chef);
  const cible = faux.arriver('vilain').user.id;
  await jusqua(() => faux.dans('arrivées').some((m) => m.content.includes(cible)), 'son arrivée');
  const r = await chef.demander('POST', `/membres/${cible}/bannir`, { raison: 'Arnaque', effacer: 86_400 });
  assert.match(r.corps.message, /vilain ne peut plus revenir/);
  assert.equal(faux.bannis.get(cible)!.secondes, 86_400);
  assert.deepEqual((await chef.lire('/bannis')).corps.map((b: Json) => b.pseudo), ['vilain']);
  assert.match((await chef.demander('POST', `/bannis/${cible}/gracier`, { raison: 'Erreur' })).corps.message, /vilain peut revenir/);
  assert.equal(faux.bannis.size, 0);
  assert.match((await chef.demander('POST', `/bannis/${cible}/gracier`, { raison: 'Erreur' })).corps.erreur, /n'existe plus|n'est pas dans la liste/);
});

/* ----------------------------------------------------------------- Réglages */

test('les réglages et les filtres : vérifiés, enregistrés, notés', async () => {
  const chef = await entrer(qui.chef);
  const avant = (await chef.lire('/reglages')).corps;
  assert.equal(avant.reglages.copies.salons, 3);
  assert.deepEqual(avant.filtres, { spam: true, mentions: true, invitations: false, mots: [] });
  assert.ok(avant.lieux.journal);

  const r = await chef.demander('PUT', '/reglages', { copies: { actif: true, salons: 99, minutes: 30 }, inconnu: 1, accueil: { ...avant.reglages.accueil, prive: false } });
  assert.deepEqual(r.corps.reglages.copies, { actif: true, salons: 10, minutes: 30 });
  assert.equal(r.corps.reglages.inconnu, undefined);
  assert.deepEqual(r.corps.reglages.raid, avant.reglages.raid, 'le reste ne bouge pas');
  await jusqua(() => !/en privé, sans|bienvenue en privé/.test(JSON.stringify(faux.dans('règles')[0]!.embeds)), 'les règles remises à jour');
  assert.match(JSON.stringify(faux.dans('journal').at(-1)!.embeds), /messages de bienvenue, messages recopiés/);
  assert.match((await chef.demander('PUT', '/reglages', { __proto__: { a: 1 }, rien: true })).corps.erreur, /rien à enregistrer/);
  essai.memoire.modifier(faux.guilde, ({ reglages }) => (reglages.copies.actif = false));

  const f = await chef.demander('PUT', '/filtres', { spam: true, mentions: false, invitations: false, mots: ['Arnaque', 5, ' '] });
  assert.deepEqual(f.corps.filtres, { spam: true, mentions: false, invitations: false, mots: ['arnaque'] });
});

/* ----------------------------------------------------- Annonces, commandes */

test('les annonces : tout de suite, plus tard, ou annulées', async () => {
  const chef = await entrer(qui.chef);
  const { corps } = await chef.lire('/annonces');
  assert.equal(corps.defaut, faux.salon('annonces').id);
  const envoyer = (plus: Json) => chef.demander('POST', '/annonces', { titre: 'Rencontre', texte: 'Samedi', ...plus });
  const publiee = await envoyer({ notifier: true });
  assert.match(publiee.corps.lien, /^https:\/\/discord\.com\/channels\//);
  assert.deepEqual(faux.dans('annonces').at(-1)!.notifies, ['Membre']);
  assert.equal(faux.dans('annonces').at(-1)!.embeds[0].footer.text, 'Annonce de chef');

  assert.match((await envoyer({ titre: '' })).corps.erreur, /Il manque le titre/);
  assert.match((await envoyer({ quand: '2020-01-01T00:00:00Z' })).corps.erreur, /date à venir/);
  assert.match((await envoyer({ quand: 'demain' })).corps.erreur, /date à venir/);
  assert.match((await envoyer({ quand: '2099-01-01T00:00:00Z' })).corps.erreur, /Un an/);
  assert.match((await envoyer({ salon: faux.salon('Atelier').id })).corps.erreur, /Je ne peux pas écrire/);
  const quand = new Date(Date.now() + 3600_000).toISOString();
  assert.match((await envoyer({ quand, chaqueSemaine: true })).corps.message, /programmé/);
  const [prevue] = (await chef.lire('/annonces')).corps.programmees;
  assert.deepEqual([prevue.titre, prevue.lieu, prevue.par, prevue.chaqueSemaine, prevue.quand], ['Rencontre', 'annonces', 'chef', true, quand]);
  assert.match((await chef.demander('DELETE', `/annonces/${prevue.id}`)).corps.message, /ne partira pas/);
  assert.deepEqual((await chef.lire('/annonces')).corps.programmees, []);
});

test('les commandes de l’équipe : proposées aussitôt dans Discord', async () => {
  const chef = await entrer(qui.chef);
  const site = { nom: 'site', description: 'Le site', texte: 'https://eldia.example' };
  assert.deepEqual((await chef.demander('PUT', '/commandes', { commandes: [site] })).corps.commandes, [site]);
  assert.equal((await faux.commande(qui.alice, 'site')).etats[0]!.content, site.texte);
  assert.match((await chef.demander('PUT', '/commandes', { commandes: [{ ...site, nom: 'bannir' }] })).corps.erreur, /existe déjà/);

  // Discord refuse : la liste d'avant reste la bonne.
  faux.panne = (appel) => (appel.startsWith('PUT') && appel.endsWith('/commands') ? [400, 50035, 'Invalid Form Body'] : undefined);
  const rate = await chef.demander('PUT', '/commandes', { commandes: [] }).finally(() => (faux.panne = undefined));
  assert.equal(rate.statut, 502);
  assert.deepEqual((await chef.lire('/commandes')).corps.commandes, [site]);
});

/* ------------------------------------------------------- Salons et journal */

test('les salons : fermer, ralentir, rouvrir, et compléter le plan', async () => {
  const chef = await entrer(qui.chef);
  const id = faux.salon('idées').id;
  const agir = (action: string, corps: Json = {}) => chef.demander('POST', `/salons/${id}/${action}`, corps);
  assert.match((await agir('fermer', { raison: 'Pause' })).corps.message, /#idées est fermé/);
  assert.equal(faux.peut(qui.alice, 'idées', P.SendMessages), false);
  await agir('ralentir', { attente: 60 });
  const vu = async () => (await chef.lire('/salons')).corps.categories.flatMap((c: Json) => c.salons).find((s: Json) => s.id === id);
  assert.deepEqual([(await vu()).ferme, (await vu()).attente], [true, 60]);
  await agir('rouvrir');
  await agir('ralentir', { attente: 0 });
  assert.deepEqual([(await vu()).ferme, (await vu()).attente], [false, 0]);
  assert.equal((await agir('exploser')).statut, 404);

  assert.deepEqual((await chef.lire('/salons')).corps.manque, []);
  assert.match((await chef.demander('POST', '/plan', {})).corps.message, /Tout est en place/);
});

test('un salon que la personne ne voit pas dans Discord reste caché ici', async () => {
  const chef = await entrer(qui.chef);
  const refuser = (droits: bigint) => ({ id: faux.role('🛠️ Admin').id, type: 0, allow: '0', deny: String(droits) });
  const secret = faux.ajouterSalon('direction', 0, { permission_overwrites: [refuser(P.ViewChannel)] });
  const vitrine = faux.ajouterSalon('vitrine', 0, { permission_overwrites: [refuser(P.SendMessages | P.ManageChannels)] });
  const serveur = essai.rose.guilds.cache.first()!;
  for (const s of [secret, vitrine]) (serveur.channels as unknown as { _add: (s: Json, g: unknown) => void })._add?.(s, serveur);
  for (const s of [secret, vitrine]) (essai.rose.channels as unknown as { _add: (s: Json, g: unknown) => void })._add(s, serveur);

  for (const page of ['/salons', '/annonces', '/reglages']) {
    assert.ok(!JSON.stringify((await chef.lire(page)).corps).includes('direction'), page);
  }
  const noms = (await chef.lire('/annonces')).corps.salons.map((s: Json) => s.nom);
  assert.ok(noms.includes('général') && !noms.includes('vitrine'), 'lisible, mais pas pour y écrire');
  for (const s of [secret, vitrine]) {
    assert.equal((await chef.demander('POST', `/salons/${s.id}/fermer`, {})).statut, 400);
    assert.equal((await chef.demander('POST', '/annonces', { titre: 'x', texte: 'x', salon: s.id })).statut, 400);
  }
  for (const s of [secret, vitrine]) faux.salons.delete(s.id);
  for (const s of [secret, vitrine]) serveur.channels.cache.delete(s.id);
});

test('le journal et la vue d’ensemble : des noms, pas des codes', async () => {
  const mod = await entrer(qui.mod);
  const { lignes, existe } = (await mod.lire('/journal')).corps;
  assert.ok(existe);
  const avertissement = lignes.find((l: Json) => l.titre === 'Avertissement n° 1');
  assert.deepEqual(avertissement.champs.slice(0, 2), [{ nom: 'Personne', valeur: '@alice (alice)' }, { nom: 'Par', valeur: '@mod' }]);
  assert.ok(!/<[@#]/.test(JSON.stringify(lignes)));

  const { membres, jours, alertes, rose } = (await mod.lire('/apercu')).corps;
  assert.equal(jours.length, 30);
  assert.ok(jours.at(-1).arrivees >= 4);
  assert.ok(membres.attendent >= 1, 'des personnes n’ont pas encore accepté les règles');
  assert.equal(membres.bots, 1);
  assert.deepEqual(alertes, []);
  assert.equal(rose.causer, false);
});

test('l’aperçu dit quand Rose est placée trop bas, et seulement si cela la gêne', async () => {
  const mod = await entrer(qui.mod);
  const serveur = essai.rose.guilds.cache.first()!;
  const ajouter = (nom: string, droits: bigint[] = []) => {
    const r = faux.ajouterRole(nom, droits, { position: 99 });
    (serveur.roles as unknown as { _add: (r: Json) => void })._add(r);
    return r.id as string;
  };
  const alertes = async () => (await mod.lire('/apercu')).corps.alertes as string[];
  const porter = async (personne: string, nom: string, id: string) => {
    faux.donner(personne, nom);
    await jusqua(() => serveur.members.cache.get(personne)?.roles.cache.has(id), `le rôle ${nom}`);
  };
  // Un rôle sans personne, ou porté par quelqu'un que personne ne peut modérer.
  ajouter('Autre bot');
  await porter(qui.chef, 'Fondation', ajouter('Fondation', [P.Administrator]));
  assert.deepEqual(await alertes(), []);

  await porter(qui.bora, 'Anciens', ajouter('Anciens'));
  const membre = serveur.roles.cache.get(faux.role('Membre').id)!;
  const place = membre.rawPosition;
  membre.rawPosition = 99;
  const vues = await alertes();
  membre.rawPosition = place;
  assert.equal(vues.length, 2);
  assert.match(vues[0]!, /^Je ne peux plus donner Membre : mon rôle est placé trop bas\./);
  assert.match(vues[1]!, /^Je ne peux pas modérer les personnes qui ont l'un de ces rôles : .*Anciens.*\. Ils sont au-dessus du mien\. .*glisser Rose plus haut\.$/);
  assert.match((await alertes())[0]!, /^Je ne peux pas modérer les personnes qui ont le rôle Anciens : il est au-dessus du mien\./);
  for (const nom of ['Fondation', 'Anciens']) faux.retirer(nom === 'Anciens' ? qui.bora : qui.chef, nom);
  await jusqua(() => serveur.members.cache.get(qui.chef)?.roles.cache.size === 2, 'les rôles rendus');
});

test('trop de demandes : on attend', async () => {
  const mod = await entrer(qui.mod);
  const statuts = await Promise.all(Array.from({ length: 300 }, () => mod.lire('/moi').then((r) => r.statut)));
  assert.ok(statuts.includes(429));
  assert.ok(statuts.includes(200));
});
