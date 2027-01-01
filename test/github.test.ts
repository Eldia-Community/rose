import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Liaison } from '../src/liaison.ts';
import { Tableau } from '../src/web/tableau.ts';
import { type Essai, FauxDiscord, installerPlan, type Json, jusqua, lancer } from './faux-discord.ts';

/** Hébergée, Rose a une adresse publique : ses liens sont alors des boutons. */
const ADRESSE = 'https://rose.cd';
const APPLICATION = { identifiant: 'Iv23-essai', secret: 'secret-github' };

let essai: Essai;
let faux: FauxDiscord;
/** Là où Rose écoute vraiment. */
let ici = '';
const qui: Record<'alice' | 'bora' | 'mod', string> = { alice: '', bora: '', mod: '' };

/* ------------------------------------------------------------ Faux GitHub */

const profil = (id: number, login: string, plus: Json = {}) => ({ id, login, name: null, bio: null, public_repos: 1, followers: 0, ...plus });
const comptes = {
  alice: profil(101, 'alice-dev', { name: 'Alice *K*', bio: 'Du Rust et du café', public_repos: 12, followers: 5 }),
  bora: profil(202, 'bora_dev'),
};
const github = {
  /** Les codes donnés, et la preuve attendue au retour. */
  codes: new Map<string, { compte: Json; defi: string }>(),
  acces: new Map<string, Json>(),
  rendus: 0,
  appels: [] as string[],
  panne: '',
};
const serveurGithub = createServer(async (requete, reponse) => {
  const morceaux: Buffer[] = [];
  for await (const morceau of requete) morceaux.push(morceau as Buffer);
  const corps = morceaux.length ? (JSON.parse(Buffer.concat(morceaux).toString()) as Json) : {};
  const repondre = (statut: number, envoi?: Json) => reponse.writeHead(statut, { 'content-type': 'application/json' }).end(envoi && JSON.stringify(envoi));
  const appel = `${requete.method} ${requete.url}`;
  github.appels.push(appel);
  assert.ok(requete.headers['user-agent'], 'GitHub refuse une demande sans nom');
  if (github.panne && appel.includes(github.panne)) return repondre(500, { message: 'panne' });

  if (appel === 'POST /login/oauth/access_token') {
    const attendu = github.codes.get(corps.code);
    github.codes.delete(corps.code);
    const preuve = createHash('sha256').update(String(corps.code_verifier)).digest('base64url');
    const bon =
      attendu?.defi === preuve &&
      corps.client_id === APPLICATION.identifiant &&
      corps.client_secret === APPLICATION.secret &&
      corps.redirect_uri === `${ADRESSE}/github/retour`;
    if (!bon) return repondre(200, { error: 'bad_verification_code' });
    const acces = randomUUID();
    github.acces.set(acces, attendu.compte);
    return repondre(200, { access_token: acces, token_type: 'bearer', scope: '' });
  }
  if (appel === 'GET /user') {
    const compte = github.acces.get(requete.headers.authorization?.replace('Bearer ', '') ?? '');
    return compte ? repondre(200, compte) : repondre(401, { message: 'Bad credentials' });
  }
  if (appel === `DELETE /applications/${APPLICATION.identifiant}/grant`) {
    const attendu = `Basic ${Buffer.from(`${APPLICATION.identifiant}:${APPLICATION.secret}`).toString('base64')}`;
    if (requete.headers.authorization !== attendu || !github.acces.delete(corps.access_token)) return repondre(404, { message: 'Not Found' });
    github.rendus++;
    return repondre(204);
  }
  const compte = Object.values(comptes).find(({ id }) => appel === `GET /user/${id}`);
  return compte ? repondre(200, compte) : repondre(404, { message: 'Not Found' });
});

const vraiFetch = globalThis.fetch;
before(async () => {
  const ouvrir = (serveur: typeof serveurGithub) => new Promise<number>((pret) => serveur.listen(0, '127.0.0.1', () => pret((serveur.address() as AddressInfo).port)));
  const chezGithub = `http://127.0.0.1:${await ouvrir(serveurGithub)}`;
  // Aucun essai ne sort de l'ordinateur.
  globalThis.fetch = (adresse, options) => {
    const url = String(adresse).replace(/^https:\/\/(api\.)?github\.com/, chezGithub);
    return url.startsWith('http://127.0.0.1') ? vraiFetch(url, options) : Promise.reject(new Error(`sortie interdite : ${url}`));
  };

  const reserve = createServer();
  const port = await ouvrir(reserve);
  await new Promise((fini) => reserve.close(fini));
  ici = `http://127.0.0.1:${port}`;
  faux = new FauxDiscord();
  let tableau!: Tableau;
  essai = await lancer(faux, undefined, undefined, (memoire) => (tableau = new Tableau({ memoire, adresse: ADRESSE, liaison: new Liaison({ ...APPLICATION, adresse: ADRESSE }) })));
  await installerPlan(faux);
  essai.memoire.modifier(faux.guilde, ({ reglages: r }) => (r.raid.actif = false));
  for (const nom of Object.keys(qui) as (keyof typeof qui)[]) qui[nom] = faux.arriver(nom).user.id;
  for (const nom of ['alice', 'bora'] as const) faux.donner(qui[nom], 'Membre');
  faux.donner(qui.mod, '🛡️ Modérateur');
  await faux.prochain('arrivées', 2);

  const { etats } = await faux.commande(qui.alice, 'github');
  assert.match(etats.at(-1)!.content, /pas relier de compte GitHub pour le moment/, 'sans page à ouvrir, pas de lien');
  await tableau.ouvrir(essai.rose, port, '127.0.0.1');
});
after(async () => {
  await essai.fermer();
  globalThis.fetch = vraiFetch;
  serveurGithub.closeAllConnections();
  serveurGithub.close();
});

/* ---------------------------------------------------- Ce que font les gens */

/** Tape /github, et rend la réponse avec le code du lien qu'elle porte. */
async function demanderLien(personne: string) {
  const reponse = await faux.commande(personne, 'github');
  const { content, components } = reponse.etats.at(-1)!;
  assert.match(content, /sauront que c'est le vôtre.*\n.*ne peux rien modifier/);
  const [bouton] = components[0].components;
  assert.equal(bouton.label, 'Relier mon GitHub');
  const code: string = bouton.url.match(/^https:\/\/rose\.cd\/#github=([\w-]{43})$/)[1];
  return { reponse, code };
}

async function api(chemin: string, code: unknown) {
  const reponse = await fetch(`${ici}/api${chemin}`, { method: 'POST', headers: { origin: ADRESSE, 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  const cookie = reponse.headers.getSetCookie()[0];
  return { statut: reponse.status, corps: (await reponse.json()) as Json, cookie };
}

/** Clique sur « Continuer avec GitHub » : l'adresse de GitHub, et ce que le navigateur garde. */
async function partir(code: string) {
  const { statut, corps, cookie } = await api('/github/partir', code);
  assert.equal(statut, 200);
  assert.match(cookie!, /^rose-github=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
  return { vers: new URL(corps.adresse), cookie: cookie!.split(';')[0]! };
}

/** Accepte sur GitHub avec ce compte : l'adresse où GitHub renvoie la personne. */
function accepter(vers: URL, compte: Json): string {
  const lu = Object.fromEntries(vers.searchParams);
  assert.equal(vers.origin + vers.pathname, 'https://github.com/login/oauth/authorize');
  assert.deepEqual([lu.client_id, lu.redirect_uri, lu.code_challenge_method], [APPLICATION.identifiant, `${ADRESSE}/github/retour`, 'S256']);
  const code = randomUUID();
  github.codes.set(code, { compte, defi: lu.code_challenge! });
  return `/github/retour?code=${code}&state=${lu.state}`;
}

async function revenir(chemin: string, cookie = ''): Promise<string> {
  const reponse = await fetch(ici + chemin, { redirect: 'manual', headers: { cookie } });
  assert.equal(reponse.status, 302);
  return reponse.headers.get('location')!;
}

async function relier(personne: string, compte: Json) {
  const { reponse, code } = await demanderLien(personne);
  const { vers, cookie } = await partir(code);
  const ou = await revenir(accepter(vers, compte), cookie);
  return { ou, carte: await faux.affiche(reponse, reponse.etats.length + (ou.startsWith('/#relie') ? 1 : 0)) };
}

const relies = () => essai.memoire.lire(faux.guilde).github;

/* ----------------------------------------------------------------- Relier */

test('/github : du lien personnel à la carte, sans garder aucun accès', async () => {
  const { reponse, code } = await demanderLien(qui.alice);
  assert.ok(reponse.ephemere);

  // La page dit à qui est le lien. La rouvrir ne l'use pas.
  for (let i = 0; i < 2; i++) {
    const { statut, corps } = await api('/github', code);
    assert.equal(statut, 200);
    assert.equal(corps.nom, 'alice');
    assert.match(corps.avatar, /^https:\/\/cdn\.discordapp\.com\//);
    assert.ok(corps.serveur);
  }

  const { vers, cookie } = await partir(code);
  const avant = github.rendus;
  assert.equal(await revenir(accepter(vers, comptes.alice), cookie), '/#relie=alice-dev');
  assert.deepEqual(relies(), { [qui.alice]: { id: 101, nom: 'alice-dev' } }, 'seulement l’identifiant et le nom');
  assert.equal(github.acces.size, 0);
  assert.equal(github.rendus, avant + 1, 'l’accès est rendu aussitôt');

  // La réponse de Discord change toute seule.
  const fait = await faux.affiche(reponse, 2);
  assert.match(fait.content, /est relié/);
  const [carte] = fait.embeds;
  assert.equal(carte.author.name, 'alice');
  assert.equal(carte.title, 'Alice \\*K\\* (alice-dev)');
  assert.equal(carte.url, 'https://github.com/alice-dev');
  assert.equal(carte.description, 'Du Rust et du café');
  assert.equal(carte.footer.text, '12 dépôts publics · 5 abonnés');
  assert.equal(carte.thumbnail.url, 'https://avatars.githubusercontent.com/u/101');
  assert.equal(fait.components[0].components[0].label, 'Délier mon compte');
  assert.ok(!github.appels.includes('GET /user/101'), 'ce que GitHub vient de dire n’est pas redemandé');
});

test('un lien ne sert qu’une fois, et pas plus de dix minutes', async (t) => {
  const { code } = await demanderLien(qui.bora);
  await partir(code);
  for (const mauvais of [code, 'x'.repeat(43), '', undefined, null, 5, {}]) {
    for (const chemin of ['/github', '/github/partir']) {
      const { statut, corps, cookie } = await api(chemin, mauvais);
      assert.deepEqual([statut, cookie], [410, undefined]);
      assert.match(corps.erreur, /\/github dans Discord/);
    }
  }
  const tard = await demanderLien(qui.bora);
  const parti = await partir((await demanderLien(qui.bora)).code);
  const maintenant = Date.now();
  t.mock.method(Date, 'now', () => maintenant + 10 * 60_000 + 1);
  assert.equal((await api('/github', tard.code)).statut, 410);
  assert.equal(await revenir(accepter(parti.vers, comptes.bora), parti.cookie), '/#echec=navigateur');
  assert.equal(relies()[qui.bora], undefined);
});

test('on ne peut pas faire relier le GitHub de quelqu’un d’autre en lui envoyant l’adresse', async () => {
  const { vers, cookie } = await partir((await demanderLien(qui.bora)).code);
  const autre = await partir((await demanderLien(qui.mod)).code);
  const chemin = accepter(vers, comptes.alice);
  // La victime n'a pas le cookie de la personne qui a ouvert le lien.
  for (const sien of ['', 'rose-github=invente', autre.cookie]) assert.equal(await revenir(chemin, sien), '/#echec=navigateur');
  assert.equal(await revenir(chemin.replace(/state=.*/, ''), cookie), '/#echec=navigateur');
  assert.equal(relies()[qui.bora], undefined);
  assert.equal(relies()[qui.mod], undefined);
});

test('un refus ou une panne de GitHub ne relie rien', async () => {
  const essayer = async (suite: (etat: string) => string, compte = comptes.bora) => {
    const { vers, cookie } = await partir((await demanderLien(qui.bora)).code);
    accepter(vers, compte);
    return revenir(`/github/retour?${suite(vers.searchParams.get('state')!)}`, cookie);
  };
  assert.equal(await essayer((etat) => `error=access_denied&state=${etat}`), '/#echec=annule');
  assert.equal(await essayer((etat) => `error=redirect_uri_mismatch&state=${etat}`), '/#echec=github');
  assert.equal(await essayer((etat) => `code=invente&state=${etat}`), '/#echec=github');

  const rendus = github.rendus;
  for (const panne of ['/access_token', 'GET /user']) {
    github.panne = panne;
    const { ou } = await relier(qui.bora, comptes.bora).finally(() => (github.panne = ''));
    assert.equal(ou, '/#echec=github', panne);
  }
  assert.equal(github.rendus, rendus + 1, 'l’accès obtenu est rendu, même après une panne');
  assert.equal(relies()[qui.bora], undefined);
});

/* ------------------------------------------------------------ Voir, délier */

test('les autres voient la carte, par la commande ou par un clic droit', async () => {
  const vue = await faux.commande(qui.bora, 'github', { membre: qui.alice });
  const menu = await faux.menuPersonne(qui.bora, 'Profil GitHub', qui.alice);
  for (const reponse of [vue, menu]) {
    assert.ok(reponse.ephemere);
    const { embeds, components } = reponse.etats.at(-1)!;
    assert.equal(embeds[0].url, 'https://github.com/alice-dev');
    assert.deepEqual(components, [], 'on ne délie pas le compte d’une autre personne');
  }
  const sans = await faux.menuPersonne(qui.alice, 'Profil GitHub', qui.bora);
  assert.equal(sans.etats.at(-1)!.content, "bora n'a pas relié de compte GitHub.");
  assert.deepEqual(sans.etats.at(-1)!.components, []);
  const parti = faux.ajouterMembre('parti').user.id;
  faux.membres.delete(parti);
  assert.match((await faux.commande(qui.alice, 'github', { membre: parti })).etats.at(-1)!.content, /plus sur le serveur/);

  // Un clic droit sur soi, c'est comme /github.
  const soi = await faux.menuPersonne(qui.alice, 'Profil GitHub', qui.alice);
  assert.equal(soi.etats.at(-1)!.components[0].components[0].label, 'Délier mon compte');
});

test('un compte qui change de nom est suivi, et GitHub en panne n’empêche pas de voir la carte', async (t) => {
  const vraie = Date.now;
  let avance = 0;
  t.mock.method(Date, 'now', () => vraie() + avance);
  const voir = async () => (await faux.commande(qui.bora, 'github', { membre: qui.alice })).etats.at(-1)!.embeds[0];
  comptes.alice.login = 'alice-k';
  assert.equal((await voir()).url, 'https://github.com/alice-dev', 'la carte est gardée dix minutes');
  avance = 11 * 60_000;
  assert.equal((await voir()).url, 'https://github.com/alice-k');
  assert.deepEqual(relies()[qui.alice], { id: 101, nom: 'alice-k' });

  avance = 22 * 60_000;
  github.panne = '/user/';
  assert.equal((await voir().finally(() => (github.panne = ''))).title, 'Alice \\*K\\* (alice-k)');
  // Rien en mémoire, et GitHub qui ne répond pas : il reste le nom, l'adresse et la photo.
  essai.memoire.modifier(faux.guilde, (d) => (d.github[qui.mod] = { id: 999, nom: 'mod_x' }));
  const [carte] = (await faux.commande(qui.bora, 'github', { membre: qui.mod })).etats.at(-1)!.embeds;
  assert.deepEqual([carte.title, carte.url, carte.footer], ['mod\\_x', 'https://github.com/mod_x', undefined]);
  essai.memoire.modifier(faux.guilde, (d) => delete d.github[qui.mod]);
});

test('un compte GitHub n’a qu’un membre, qui peut le délier ou partir', async () => {
  const { ou, carte } = await relier(qui.bora, comptes.alice);
  assert.equal(ou, '/#relie=alice-k');
  assert.deepEqual(Object.keys(relies()), [qui.bora], 'la dernière personne qui l’a prouvé');

  const delie = await faux.clic(qui.bora, carte, 'github:delier');
  const suite = delie.etats.at(-1)!;
  assert.match(suite.content, /oublié votre compte/);
  assert.deepEqual(suite.embeds, []);
  assert.match(suite.components[0].components[0].url, /#github=/, 'on peut en relier un autre');
  assert.deepEqual(relies(), {});

  assert.equal((await relier(qui.bora, comptes.bora)).ou, '/#relie=bora_dev');
  const { code } = await demanderLien(qui.alice);
  const { vers, cookie } = await partir(code);
  faux.partir(qui.bora);
  await jusqua(() => !relies()[qui.bora], 'l’oubli après un départ');
  // Une personne partie pendant qu'elle était sur GitHub n'est pas notée.
  const alice = faux.membres.get(qui.alice)!;
  faux.partir(qui.alice);
  await jusqua(() => !essai.rose.guilds.cache.first()!.members.cache.has(qui.alice), 'le départ d’alice');
  assert.equal(await revenir(accepter(vers, comptes.alice), cookie), '/#echec=parti');
  assert.deepEqual(relies(), {});
  faux.membres.set(qui.alice, alice);
});

/* --------------------------------------------------------- Partout ailleurs */

test('le compte relié se voit dans le tableau de bord et sur la carte d’un projet', async () => {
  assert.equal((await relier(qui.alice, comptes.alice)).ou, '/#relie=alice-k');
  await faux.commande(qui.alice, 'projet', { nom: 'Mwanga', description: 'Prévient quand le courant revient' });
  assert.equal(faux.dans('réalisations').at(-1)!.embeds[0].author.url, 'https://github.com/alice-k');

  const lien = (await faux.commande(qui.mod, 'tableau')).etats[0]!.components[0].components[0].url as string;
  const entree = await api('/entrer', lien.split('#code=')[1]);
  const membres = (await (await fetch(`${ici}/api/membres`, { headers: { cookie: entree.cookie!.split(';')[0]! } })).json()) as Json;
  const vu = (id: string) => membres.membres.find((m: Json) => m.id === id).github;
  assert.deepEqual([vu(qui.alice), vu(qui.mod)], ['alice-k', null]);
});

test('Rose le propose aux nouveaux, une fois les règles acceptées', async () => {
  const nouveau = faux.arriver('nouveau').user.id;
  const regles = faux.dans('règles').find((m) => m.components.length)!;
  const { etats } = await faux.clic(nouveau, regles, 'regles:accepter');
  assert.match(etats.at(-1)!.content, /Reliez-le avec `\/github`/);
  const encore = await faux.clic(nouveau, regles, 'regles:accepter');
  assert.doesNotMatch(encore.etats.at(-1)!.content, /GitHub/);
});
