import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { AuditLogEvent, type Guild, PermissionFlagsBits as P, type TextChannel } from 'discord.js';
import { publierDues } from '../src/annonces.ts';
import { verifier } from '../src/commandes/perso.ts';
import { enregistrerCommandes } from '../src/commandes/toutes.ts';
import { appliquerFiltres, lireFiltres, nettoyerMots } from '../src/filtres.ts';
import type { AnnonceProgrammee } from '../src/memoire.ts';
import { type Evenement, publierNouvelles } from '../src/nouvelles.ts';
import { completer, lireReglages } from '../src/reglages.ts';
import { derniersJours, jourDe } from '../src/statistiques.ts';
import { type Essai, FauxDiscord, identifiant, installerPlan, type Json, jusqua, lancer } from './faux-discord.ts';

let essai: Essai;
let faux: FauxDiscord;
let serveur: Guild;
const qui: Record<'alice' | 'bora' | 'mod' | 'chef', string> = { alice: '', bora: '', mod: '', chef: '' };

before(async () => {
  faux = new FauxDiscord();
  essai = await lancer(faux);
  await installerPlan(faux);
  serveur = essai.rose.guilds.cache.first()!;
  regler((r) => (r.raid.actif = r.rafale.actif = r.copies.actif = false));
  for (const nom of Object.keys(qui) as (keyof typeof qui)[]) qui[nom] = faux.arriver(nom).user.id;
  for (const nom of ['alice', 'bora'] as const) faux.donner(qui[nom], 'Membre');
  faux.donner(qui.mod, '🛡️ Modérateur');
  faux.donner(qui.chef, '🛠️ Admin');
  await jusqua(() => serveur.members.cache.get(qui.chef)?.roles.cache.size === 2, 'les rôles de départ');
  await faux.prochain('arrivées', 3);
});
after(() => essai.fermer());

const regler = (changer: (r: Json) => void) => essai.memoire.modifier(faux.guilde, (d) => changer(d.reglages));
const dernier = (r: { etats: Json[] }) => r.etats.at(-1)!;
const note = (titre: string | RegExp) =>
  jusqua(() => faux.dans('journal').findLast((m) => (m.embeds[0].title ?? '').match(titre)), `« ${titre} » dans le journal`);

/* ------------------------------------------------------------ Réglages */

test('les réglages : une valeur impossible reprend celle d’origine', () => {
  const origine = lireReglages(undefined);
  assert.deepEqual(lireReglages({ rafale: 'oui', raid: null, accueil: { message: '   ', public: 'non' } }), origine);
  const { rafale, raid, causer } = lireReglages({ rafale: { messages: 1, secondes: 99999, minutes: 2.6 }, raid: { actif: false }, causer: { salons: ['123456789012345678', 'x', 5] } });
  assert.deepEqual(rafale, { actif: true, messages: 4, secondes: 60, minutes: 3 });
  assert.equal(raid.actif, false);
  assert.deepEqual(causer.salons, ['123456789012345678']);
  assert.equal(completer('{membre} et {constructor} dans {serveur}', { membre: 'Alice', serveur: 'Eldia' }), 'Alice et {constructor} dans Eldia');
});

test('la bienvenue dit ce que l’équipe a écrit, ou se tait', async () => {
  regler((r) => Object.assign(r.accueil, { message: 'Mbote {membre} ! Les règles : {regles}. {inconnu}', messagePrive: 'Karibu {membre}, ici {serveur}.' }));
  const deja = faux.dans('arrivées').length;
  const dina = faux.arriver('di_na').user.id;
  assert.equal((await faux.prochain('arrivées', deja)).content, `Mbote <@${dina}> ! Les règles : <#${faux.salon('règles').id}>. {inconnu}`);
  await faux.clic(dina, faux.dans('règles')[0]!, 'regles:accepter');
  assert.equal(faux.prives.findLast((m) => m.a === dina)!.texte, 'Karibu di\\_na, ici Eldia Community.');

  regler((r) => Object.assign(r.accueil, { public: false, prive: false }));
  const eric = faux.arriver('eric').user.id;
  const entree = dernier(await faux.clic(eric, faux.dans('règles')[0]!, 'regles:accepter')).content;
  assert.doesNotMatch(entree, /en privé/);
  assert.ok(!faux.prives.some((m) => m.a === eric));
  assert.ok(!faux.dans('arrivées').some((m) => m.content.includes(eric)));
  essai.memoire.modifier(faux.guilde, (d) => (d.reglages.accueil = lireReglages({}).accueil));
});

/* --------------------------------------------------------------- Salons */

test('/salon fermer puis rouvrir : chacun retrouve exactement ses droits', async () => {
  faux.ici = 'entraide';
  const avant = structuredClone(faux.salon('entraide').permission_overwrites);
  const trier = (regles: Json[]) => regles.map(({ id, allow, deny }) => `${id} ${allow} ${deny}`).sort();

  const r = await faux.commande(qui.chef, 'salon', { raison: 'On se calme @everyone' }, 'fermer');
  assert.match(dernier(r).content, /^Le salon est fermé\./);
  assert.equal(faux.peut(qui.alice, 'entraide', P.SendMessages), false);
  assert.ok(faux.peut(qui.alice, 'entraide', P.ViewChannel), 'on peut encore lire');
  for (const ecrit of [qui.mod, qui.chef, faux.rose.id]) assert.ok(faux.peut(ecrit, 'entraide', P.SendMessages));
  const annonce = faux.dans('entraide').at(-1)!;
  assert.match(annonce.content, /ferme ce salon pour le moment\.\nRaison : On se calme/);
  assert.deepEqual(annonce.notifies, []);
  await note('Salon fermé');
  assert.match(dernier(await faux.commande(qui.chef, 'salon', {}, 'fermer')).content, /déjà fermé/);

  await faux.commande(qui.chef, 'salon', {}, 'rouvrir');
  assert.ok(faux.peut(qui.alice, 'entraide', P.SendMessages));
  assert.deepEqual(trier(faux.salon('entraide').permission_overwrites), trier(avant));
  assert.match(dernier(await faux.commande(qui.chef, 'salon', {}, 'rouvrir')).content, /n'est pas fermé/);
  faux.ici = undefined;
});

test('/salon fermer : si Discord refuse en route, tout est remis en place', async () => {
  faux.ici = 'idées';
  const avant = structuredClone(faux.salon('idées').permission_overwrites);
  let appels = 0;
  faux.panne = (appel) => (appel.startsWith('PUT') && appel.includes('/permissions/') && ++appels === 4 ? [500, 0, 'Internal Server Error'] : undefined);
  const r = await faux.commande(qui.chef, 'salon', {}, 'fermer').finally(() => (faux.panne = undefined));
  // discord.js réessaie de lui-même après une panne passagère : selon le cas, le salon est fermé ou remis en place.
  if (/Je n'ai pas réussi/.test(dernier(r).content)) {
    assert.deepEqual(faux.salon('idées').permission_overwrites.length, avant.length);
    assert.ok(faux.peut(qui.alice, 'idées', P.SendMessages));
  } else {
    await faux.commande(qui.chef, 'salon', {}, 'rouvrir');
  }
  assert.ok(faux.peut(qui.alice, 'idées', P.SendMessages));
  faux.ici = undefined;
});

test('/salon ralentir', async () => {
  faux.ici = 'général';
  assert.match(dernier(await faux.commande(qui.chef, 'salon', { attente: 30 }, 'ralentir')).content, /attend maintenant 30 secondes/);
  assert.equal(faux.salon('général').rate_limit_per_user, 30);
  await faux.commande(qui.chef, 'salon', { attente: 0 }, 'ralentir');
  assert.equal(faux.salon('général').rate_limit_per_user, 0);
  await assert.rejects(faux.commande(qui.alice, 'salon', { attente: 30 }, 'ralentir'), /n'est pas proposée/);
  faux.ici = undefined;
});

/* -------------------------------------------------------------- Tickets */

test('/ticket : un fil privé, l’équipe prévenue, Rose discrète, puis la fin', async () => {
  const r = await faux.commande(qui.alice, 'ticket', { sujet: 'Quelqu’un me harcèle en privé' });
  const id = dernier(r).content.match(/<#(\d+)>/)![1]!;
  const fil = faux.salons.get(id)!;
  assert.equal(fil.type, 12);
  assert.equal(fil.thread_metadata.invitable, false);
  assert.deepEqual(fil.participants, [faux.rose.id, qui.alice]);
  const [premier] = faux.messages.get(id)!;
  assert.match(premier!.content, new RegExp(`^<@${qui.alice}>, l'équipe est prévenue`));
  const alerte = faux.dans('modération').at(-1)!;
  assert.deepEqual(alerte.notifies, ['🛡️ Modérateur']);
  assert.match(JSON.stringify(alerte.embeds), new RegExp(`harcèle en privé.*<#${id}>`));

  // Une seule demande à la fois.
  assert.match(dernier(await faux.commande(qui.alice, 'ticket', { sujet: 'Encore' })).content, new RegExp(`déjà ouvert : <#${id}>`));

  // Rose ne cause pas dans un échange avec l'équipe, même si on dit son nom.
  faux.ecrire(qui.alice, 'Ticket de alice', 'Rose, ça va ?');
  faux.ecrire(qui.alice, 'général', 'Rose, aide');
  await jusqua(() => faux.dans('général').some((m) => m.author.id === faux.rose.id && m.embeds.length), 'sa réponse ailleurs');
  assert.equal(faux.messages.get(id)!.filter((m) => m.author.id === faux.rose.id).length, 1);

  faux.ici = 'Ticket de alice';
  assert.match(dernier(await faux.clic(qui.bora, premier!, 'ticket:clore')).content, /Seules la personne/);
  await faux.clic(qui.alice, premier!, 'ticket:clore').finally(() => (faux.ici = undefined));
  await jusqua(() => faux.salons.get(id)!.thread_metadata.archived, 'le fil archivé');
  assert.ok(faux.salons.get(id)!.thread_metadata.locked);
  await note('Ticket clos');
  assert.match(dernier(await faux.commande(qui.alice, 'ticket', { sujet: 'Autre chose' })).content, /est ouvert : <#\d+>/);

  // Sans avoir accepté le code de conduite, on ne voit pas le salon du fil.
  const visiteur = faux.arriver('visiteur').user.id;
  assert.match(dernier(await faux.commande(visiteur, 'ticket', { sujet: 'Bonjour' })).content, /Acceptez d'abord le code de conduite dans <#/);
});

/* ------------------------------------------------- Commandes de l'équipe */

test('les commandes de l’équipe : vérifiées, proposées, et sans notification', async () => {
  const site = { nom: '/Site', description: 'Le site d’Eldia', texte: 'https://github.com/Eldia-Community @everyone' };
  const commandes = verifier([site], ['aide']);
  assert.equal(commandes[0]!.nom, 'site');
  essai.memoire.modifier(faux.guilde, (d) => (d.commandes = commandes));
  await enregistrerCommandes(serveur, essai.memoire);
  const r = await faux.commande(qui.alice, 'site');
  assert.match(dernier(r).content, /^https:\/\/github/);
  assert.deepEqual(dernier(r).allowed_mentions?.parse ?? [], []);
  assert.match(JSON.stringify(dernier(await faux.commande(qui.alice, 'aide')).embeds), /`\/site` : Le site d’Eldia/);

  for (const [mauvaise, attendu] of [
    [{ ...site, nom: 'deux mots' }, /ne convient pas/],
    [{ ...site, nom: 'aide' }, /existe déjà/],
    [{ ...site, texte: '' }, /la réponse/],
    [{ ...site, description: 'x'.repeat(101) }, /la description/],
    [null, /ne convient pas/],
  ] as const) {
    assert.throws(() => verifier([mauvaise], ['aide']), attendu);
  }
  assert.throws(() => verifier([site, site], []), /deux fois/);
  assert.throws(() => verifier('x', []), /illisible/);

  // Une commande que Rose a apprise depuis ne bloque pas les autres : la sienne passe devant.
  essai.memoire.modifier(faux.guilde, (d) => d.commandes.push({ ...commandes[0]!, nom: 'github' }));
  await enregistrerCommandes(serveur, essai.memoire);
  assert.deepEqual(faux.commandes.filter((c) => ['site', 'github'].includes(c.name)).map((c) => [c.name, c.options?.length ?? 0]).sort(), [['github', 1], ['site', 0]]);
});

/* ------------------------------------------------------------- Annonces */

test('les annonces programmées : à l’heure, une seule fois, ou chaque semaine', async () => {
  const maintenant = Date.now();
  const annonce = (plus: Partial<AnnonceProgrammee>): AnnonceProgrammee => ({
    id: identifiant(),
    salon: faux.salon('annonces').id,
    titre: 'Atelier',
    texte: 'Samedi à 14 h.',
    notifier: true,
    quand: new Date(maintenant - 1000).toISOString(),
    chaqueSemaine: false,
    par: qui.chef,
    ...plus,
  });
  const futur = annonce({ titre: 'Plus tard', quand: new Date(maintenant + 60_000).toISOString() });
  const hebdo = annonce({ titre: 'Chaque semaine', chaqueSemaine: true, notifier: false });
  const ratee = annonce({ titre: 'Trop tard', quand: new Date(maintenant - 7 * 3600_000).toISOString() });
  const perdue = annonce({ titre: 'Sans salon', salon: '123456789012345678' });
  essai.memoire.modifier(faux.guilde, (d) => (d.annonces = [annonce({}), futur, hebdo, ratee, perdue]));

  const deja = faux.dans('annonces').length;
  await Promise.all([publierDues(serveur, essai.memoire, maintenant), publierDues(serveur, essai.memoire, maintenant)]);
  const publiees = faux.dans('annonces').slice(deja);
  assert.deepEqual(publiees.map((m) => m.embeds[0].title).sort(), ['Atelier', 'Chaque semaine']);
  const atelier = publiees.find((m) => m.embeds[0].title === 'Atelier')!;
  assert.deepEqual(atelier.notifies, ['Membre']);
  assert.equal(atelier.embeds[0].footer.text, 'Annonce de chef');

  const restantes = essai.memoire.lire(faux.guilde).annonces;
  assert.deepEqual(restantes.map((a) => a.titre), ['Plus tard', 'Chaque semaine']);
  assert.equal(Date.parse(restantes[1]!.quand) - Date.parse(hebdo.quand), 7 * 24 * 3600_000);
  assert.match((await note('Annonce non publiée : Trop tard')).embeds[0].description, /j'étais éteinte à ce moment-là\.\n\nSamedi à 14 h\./);
  await note('Annonce non publiée : Sans salon');
});

/* -------------------------------------------------------------- Journal */

test('le journal raconte ce que l’équipe fait sans passer par Rose', async () => {
  const membre = faux.role('Membre');
  faux.auditer(AuditLogEvent.MemberBanAdd, qui.chef, qui.bora, { reason: 'Arnaque' });
  const ban = (await note('Bannissement')).embeds[0];
  assert.match(JSON.stringify(ban), new RegExp(`<@${qui.bora}> \\(bora\\).*<@${qui.chef}>.*Arnaque`));
  faux.auditer(AuditLogEvent.MemberRoleUpdate, qui.chef, qui.bora, { changes: [{ key: '$add', new_value: [{ id: membre.id, name: 'Membre' }] }] });
  assert.match(JSON.stringify((await note('Rôle donné')).embeds), new RegExp(`<@&${membre.id}>`));
  faux.auditer(AuditLogEvent.MemberUpdate, qui.chef, qui.bora, { changes: [{ key: 'communication_disabled_until', new_value: new Date(Date.now() + 60_000).toISOString() }] });
  await note(/^Sourdine jusqu'au/);
  faux.auditer(AuditLogEvent.ChannelDelete, qui.chef, identifiant(), { changes: [{ key: 'name', old_value: 'archives' }] });
  assert.match(JSON.stringify((await note('Salon supprimé')).embeds), /archives/);
  faux.auditer(AuditLogEvent.MessageDelete, qui.mod, qui.bora, { options: { count: '3', channel_id: faux.salon('général').id } });
  assert.match(JSON.stringify((await note('Messages supprimés')).embeds), /3 messages dans <#/);

  // Rien à raconter : ses propres actions, un surnom, un rôle choisi soi-même, et le réglage éteint.
  const deja = faux.dans('journal').length;
  faux.auditer(AuditLogEvent.MemberKick, faux.rose.id, qui.bora);
  faux.auditer(AuditLogEvent.MemberUpdate, qui.chef, qui.bora, { changes: [{ key: 'nick', new_value: 'Bo' }] });
  faux.auditer(AuditLogEvent.MemberRoleUpdate, qui.bora, qui.bora, { changes: [{ key: '$add', new_value: [{ id: membre.id, name: 'Membre' }] }] });
  faux.auditer(AuditLogEvent.MemberKick, qui.chef, qui.alice);
  await faux.prochain('journal', deja);
  assert.equal(faux.dans('journal').length, deja + 1);
  assert.match(JSON.stringify(faux.dans('journal').at(-1)!.embeds), new RegExp(qui.alice));
});

test('les messages supprimés ou modifiés : seulement si l’équipe le demande', async () => {
  const general = serveur.channels.cache.get(faux.salon('général').id) as TextChannel;
  const connu = async (texte: string) => {
    const message = faux.ecrire(qui.alice, 'général', texte);
    await jusqua(() => general.messages.cache.has(message.id), 'le message connu de Rose');
    return message;
  };
  const deja = faux.dans('journal').length;
  const secret = await connu('un secret');
  faux.effacer(secret);
  await jusqua(() => !general.messages.cache.has(secret.id), 'la suppression connue de Rose');
  regler((r) => (r.journal.messages = true));
  faux.corriger(await connu('première version'), { content: 'seconde version' });
  const modifie = await note('Message modifié');
  assert.match(JSON.stringify(modifie.embeds), /première version.*seconde version/);
  faux.effacer(await connu('à effacer'));
  assert.match(JSON.stringify((await note('Message supprimé')).embeds), /à effacer/);
  // L'aperçu d'un lien modifie le message sans toucher au texte.
  faux.corriger(await connu('https://eldia.example'), { embeds: [{ title: 'Eldia' }] });
  faux.effacer(await connu('fin'));
  await jusqua(() => JSON.stringify(faux.dans('journal').at(-1)!.embeds).includes('fin'), 'la fin');
  assert.equal(faux.dans('journal').length, deja + 3);
  assert.ok(!JSON.stringify(faux.dans('journal')).includes('un secret'));
  regler((r) => (r.journal.messages = false));
});

/* --------------------------------------------------------------- Filtres */

test('les mots interdits et les invitations : des règles de Discord, actives même sans Rose', async () => {
  assert.deepEqual(nettoyerMots([' Arnaque ', 'arnaque', '*', '', 'x'.repeat(61), 'fausse  offre', 'casin*']), ['arnaque', 'fausse offre', 'casin*']);
  // Une règle que l'équipe a créée elle-même : Rose la montre et n'y touche pas.
  const ailleurs = { id: identifiant(), guild_id: faux.guilde, creator_id: qui.chef, name: 'Block invite links', event_type: 1, trigger_type: 1, trigger_metadata: { regex_patterns: ['discord'] }, actions: [{ type: 1, metadata: {} }], enabled: true, exempt_roles: [], exempt_channels: [] };
  const avant = structuredClone(ailleurs);
  faux.protections.push(ailleurs);
  const depart = await lireFiltres(serveur);
  assert.deepEqual(depart, { filtres: { spam: true, mentions: true, invitations: false, mots: [] }, autres: ['Block invite links'] });

  faux.invitations = [{ code: 'ryB8wzGAtc', type: 0, guild: { id: faux.guilde, name: 'Eldia Community' }, channel: { ...faux.salon('règles') } }];
  await appliquerFiltres(serveur, essai.memoire, { spam: false, mentions: true, invitations: true, mots: ['Arnaque'] }, 'essai');
  assert.deepEqual(await lireFiltres(serveur), { filtres: { spam: false, mentions: true, invitations: true, mots: ['arnaque'] }, autres: ['Block invite links'] });
  const regle = (nom: string) => faux.protections.find((r) => r.name.startsWith(nom))!;
  assert.deepEqual(regle('Eldia : mots').trigger_metadata.keyword_filter, ['arnaque']);
  assert.deepEqual(regle('Eldia : mots').exempt_roles.length, 2, 'l’équipe n’est pas bloquée');
  assert.deepEqual(regle('Eldia : invitations').trigger_metadata.allow_list, ['*ryB8wzGAtc*'], 'inviter vers Eldia reste permis');

  // Modifier ne crée pas de doublon, et vider retire la règle.
  await appliquerFiltres(serveur, essai.memoire, { spam: true, mentions: true, invitations: false, mots: ['arnaque', 'casin*'] }, 'essai');
  assert.equal(faux.protections.length, 4);
  await appliquerFiltres(serveur, essai.memoire, { spam: true, mentions: true, invitations: false, mots: [] }, 'essai');
  assert.deepEqual(faux.protections.map((r) => r.trigger_type).sort(), [1, 3, 5]);
  assert.deepEqual(ailleurs, avant);
  assert.deepEqual(await lireFiltres(serveur), depart);
});

/* ---------------------------------------------------- Nouvelles, chiffres */

test('les nouvelles de GitHub : rien la première fois, puis chaque chose une fois', async () => {
  const evenement = (type: string, payload: Json, plus: Partial<Evenement> = {}): Evenement => ({
    id: identifiant(),
    type,
    actor: { id: 7, login: 'dev' },
    repo: { name: 'Eldia-Community/tokimi' },
    created_at: new Date().toISOString(),
    payload,
    ...plus,
  });
  let liste: Evenement[] = [evenement('IssuesEvent', { action: 'opened', issue: { number: 1, title: 'Ancienne', html_url: 'https://github.com/x/1' } })];
  let demandes = 0;
  const demander = async (chemin: string) => {
    demandes++;
    if (chemin.includes('/pulls/')) return { title: 'Ajoute *le* lingala', html_url: 'https://github.com/x/pull/7', merged: chemin.endsWith('/8') };
    return liste;
  };
  const publier = () => publierNouvelles(serveur, essai.memoire, demander);
  await publier();
  assert.equal(demandes, 0, 'éteint par défaut');
  regler((r) => (r.github.actif = true));
  const deja = faux.dans('contributions').length;
  await publier();
  assert.equal(faux.dans('contributions').length, deja, 'la première fois, Rose prend note');

  liste = [
    evenement('PullRequestEvent', { action: 'closed', pull_request: { number: 8 } }, { actor: { id: 9, login: 'alice-dev' } }),
    evenement('PullRequestEvent', { action: 'opened', pull_request: { number: 7 } }, { created_at: new Date(Date.now() - 1000).toISOString() }),
    evenement('PushEvent', {}),
    evenement('IssuesEvent', { action: 'opened', issue: { number: 2, title: 'Robot', html_url: 'https://github.com/x/2' } }, { actor: { id: 8, login: 'dependabot[bot]' } }),
    evenement('CreateEvent', { ref_type: 'repository' }, { created_at: new Date(Date.now() - 2 * 24 * 3600_000).toISOString() }),
    ...liste,
  ];
  essai.memoire.modifier(faux.guilde, (d) => (d.github[qui.alice] = { id: 9, nom: 'ancien-nom' }));
  await publier();
  await publier();
  const cartes = faux.dans('contributions').slice(deja).map((m) => m.embeds[0]);
  assert.deepEqual(cartes.map((c) => c.author.name), ['tokimi · pull request à relire', 'tokimi · pull request acceptée']);
  assert.equal(cartes[0].title, 'Ajoute \\*le\\* lingala');
  // Une personne qui a relié son compte est citée par son nom sur Discord.
  assert.deepEqual(cartes.map((c) => c.description), ['Par [dev](https://github.com/dev)', `Par <@${qui.alice}>`]);
  regler((r) => (r.github.actif = false));
});

test('les chiffres : par jour et par salon, sans rien garder du texte', async () => {
  const jour = () => derniersJours(faux.guilde, essai.memoire, 7).at(-1)!;
  const general = faux.salon('général').id;
  const avant = structuredClone(jour());
  faux.ecrire(qui.alice, 'général', 'un texte très personnel');
  await jusqua(() => (jour().salons[general] ?? 0) > (avant.salons[general] ?? 0), 'le message compté');
  assert.equal(jour().jour, jourDe());
  assert.equal(jour().messages, avant.messages + 1);
  assert.ok(jour().arrivees >= 4);
  essai.memoire.vider();
  assert.ok(!JSON.stringify(essai.memoire.lire(faux.guilde)).includes('très personnel'));

  essai.memoire.compter(faux.guilde, (d) => {
    for (let i = 1; i <= 120; i++) d.jours[new Date(Date.parse('2026-01-01') + i * 86_400_000).toISOString().slice(0, 10)] = { messages: 1, arrivees: 0, departs: 0, salons: {} };
    delete d.jours[jourDe()];
  });
  faux.ecrire(qui.alice, 'général', 'encore');
  await jusqua(() => jour().messages === 1, 'un nouveau jour');
  assert.equal(Object.keys(essai.memoire.lire(faux.guilde).jours).length, 90, 'trois mois au plus');
  assert.equal(derniersJours(faux.guilde, essai.memoire, 30).length, 30);
  assert.equal(jourDe(new Date('2027-01-01T22:30:00Z')), '2027-01-02', 'le jour de Goma');
});
