import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { PermissionFlagsBits as P } from 'discord.js';
import { lireAdresse } from '../src/commandes/communaute.ts';
import { type Essai, FauxDiscord, identifiant, installerPlan, type Json, jusqua, lancer } from './faux-discord.ts';

let essai: Essai;
let faux: FauxDiscord;
const qui: Record<'alice' | 'bora' | 'mod' | 'mod2' | 'chef', string> = { alice: '', bora: '', mod: '', mod2: '', chef: '' };

before(async () => {
  faux = new FauxDiscord();
  essai = await lancer(faux);
  await installerPlan(faux);
  // Ici tout va trop vite pour des humains. La garde a ses propres essais.
  essai.memoire.modifier(faux.guilde, ({ reglages }) => {
    for (const cle of ['rafale', 'copies', 'raid'] as const) reglages[cle].actif = false;
  });
  for (const nom of ['alice', 'bora', 'mod', 'mod2', 'chef'] as const) {
    qui[nom] = faux.arriver(nom).user.id;
    await faux.prochain('arrivées', Object.values(qui).filter(Boolean).length - 1);
  }
  for (const nom of ['alice', 'bora'] as const) faux.donner(qui[nom], 'Membre');
  for (const nom of ['mod', 'mod2'] as const) faux.donner(qui[nom], '🛡️ Modérateur');
  faux.donner(qui.chef, '🛠️ Admin');
  // Laisser Rose recevoir ces changements.
  const cache = essai.rose.guilds.cache.first()!.members.cache;
  await jusqua(() => cache.get(qui.chef)?.roles.cache.size === 2, 'les rôles de départ');
});
after(() => essai.fermer());

const journal = () => faux.dans('journal').length;
const roles = (personne: string) => faux.membres.get(personne)!.roles.map((id: string) => faux.roles.get(id)!.name);
const dernier = (r: { etats: Json[] }) => r.etats.at(-1)!;
const enPanne = (methode: string, chemin: string): FauxDiscord['panne'] => (appel) =>
  appel.startsWith(methode) && appel.includes(chemin) ? [500, 0, 'Internal Server Error'] : undefined;
/** Vide ce que Rose garde en mémoire, pour qu'elle redemande à Discord. */
const oublierMessages = () =>
  essai.rose.guilds.cache.first()!.channels.cache.forEach((s) => s.isTextBased() && s.messages.cache.clear());

/* ---------------------------------------------------------------- Accueil */

test('une arrivée : bienvenue, règles, rôle Membre, domaines et langages', async () => {
  const deja = faux.dans('arrivées').length;
  const dina = faux.arriver('dina').user.id;
  const bienvenue = await faux.prochain('arrivées', deja);
  assert.match(bienvenue.content, new RegExp(`^Bienvenue <@${dina}> ! Lisez <#${faux.salon('règles').id}>`));
  assert.deepEqual(bienvenue.notifies, [dina]);
  assert.equal(faux.peut(dina, 'général', P.ViewChannel), false);
  const ecritA = (personne: string) => faux.prives.filter((m) => m.a === personne);
  assert.match(JSON.stringify(faux.dans('règles')[0]!.embeds), /message de bienvenue en privé/, 'le message privé est annoncé avant le clic');
  assert.equal(ecritA(dina).length, 0, 'et rien ne part sans son accord');

  const accord = await faux.clic(dina, faux.dans('règles')[0]!, 'regles:accepter');
  assert.ok(accord.ephemere);
  assert.match(dernier(accord).content, /bienvenue chez Eldia[^]*Je vous ai aussi écrit en privé\./);
  assert.match(ecritA(dina)[0]!.texte, new RegExp(`^Bienvenue chez Eldia Community, dina ![^]*<#${faux.salon('général').id}>[^]*répondez-moi ici`));
  assert.doesNotMatch(dernier(accord).content, /Montrer tous les salons/);
  assert.deepEqual(roles(dina), ['Membre']);
  assert.ok(faux.peut(dina, 'général', P.SendMessages));

  const choix = await faux.clic(dina, dernier(accord), 'roles:domaines', ['frontend', 'linux']);
  assert.deepEqual(roles(dina), ['Membre', '🎨 Frontend', '🐧 Linux']);
  assert.match(dernier(choix).content, /^Vos domaines : <@&\d+>, <@&\d+>\.$/);
  const langages = await faux.clic(dina, dernier(choix), 'roles:langages', ['python']);
  assert.deepEqual(roles(dina), ['Membre', '🎨 Frontend', '🐧 Linux', 'Python'], 'un menu ne touche pas à l’autre');
  assert.match(dernier(langages).content, /^Vos domaines : <@&\d+>, <@&\d+>\.\nVos langages : <@&\d+>\.$/);

  // Le menu suivant se souvient du choix, et décocher retire le rôle.
  await faux.clic(dina, dernier(langages), 'roles:domaines', ['frontend']);
  assert.deepEqual(roles(dina), ['Membre', '🎨 Frontend', 'Python']);
  const menus = dernier(await faux.commande(dina, 'roles'));
  const coches = menus.components.flatMap((l: Json) => l.components[0].options).filter((o: Json) => o.default).map((o: Json) => o.value);
  assert.deepEqual(coches, ['frontend', 'python']);
  await faux.clic(dina, menus, 'roles:langages', []);
  assert.match(dernier(await faux.clic(dina, menus, 'roles:domaines', [])).content, /aucun rôle/);
  assert.deepEqual(roles(dina), ['Membre']);

  assert.match(dernier(await faux.clic(dina, faux.dans('règles')[0]!, 'regles:accepter')).content, /déjà accepté/);
  assert.equal(ecritA(dina).length, 1, 'un seul message privé');

  const discret = faux.arriver('discret').user.id;
  faux.sansPrives.add(discret);
  const entree = dernier(await faux.clic(discret, faux.dans('règles')[0]!, 'regles:accepter')).content;
  assert.match(entree, /Les salons sont ouverts/);
  assert.doesNotMatch(entree, /en privé/, 'ses messages privés sont fermés');
  faux.sansPrives.clear();

  // Qui est passé par les questions d'accueil de Discord ne voit pas tous les salons.
  const ancien = faux.ajouterMembre('ancien');
  ancien.flags = 1 << 1;
  assert.match(dernier(await faux.clic(ancien.user.id, faux.dans('règles')[0]!, 'regles:accepter')).content, /« Montrer tous les salons »/);
});

test('un rôle au choix qui donne du pouvoir n’est jamais proposé', async () => {
  const design = faux.role('🖌️ Design');
  const avant = design.permissions;
  const role = essai.rose.guilds.cache.first()!.roles.cache.get(design.id)!;
  design.permissions = String(P.ManageChannels);
  (role as { permissions: unknown }).permissions = new (role.permissions.constructor as new (b: bigint) => unknown)(P.ManageChannels);
  try {
    const menu = dernier(await faux.commande(qui.alice, 'roles')).components[0].components[0];
    assert.deepEqual(menu.options.map((o: Json) => o.value), ['frontend', 'backend', 'fullstack', 'mobile', 'jeux', 'linux']);
    // Même en trichant sur la valeur ou sur le menu envoyés.
    for (const id of ['roles:domaines', 'roles:undefined', 'roles:']) {
      await faux.clic(qui.alice, { components: [{ components: [{ type: 3, custom_id: id }] }] }, id, ['design', 'responsable', 'moderation']);
      assert.deepEqual(roles(qui.alice), ['Membre'], id);
    }
  } finally {
    design.permissions = avant;
    (role as { permissions: unknown }).permissions = new (role.permissions.constructor as new (b: bigint) => unknown)(0n);
  }
});

test('un départ est noté dans le journal', async () => {
  const deja = journal();
  const passant = faux.arriver('passant').user.id;
  await jusqua(() => faux.dans('arrivées').some((m) => m.content.includes(passant)), 'la bienvenue');
  faux.partir(passant);
  assert.match((await faux.prochain('journal', deja)).embeds[0].description, /\(passant\) a quitté le serveur/);

  // Sur un grand serveur, Discord n'envoie pas tous les membres : Rose n'a jamais vu celui-ci.
  const discret = faux.ajouterMembre('discret').user.id;
  faux.partir(discret);
  assert.match((await faux.prochain('journal', deja + 1)).embeds[0].description, /\(discret\) a quitté le serveur/);
});

/* ------------------------------------------------------ Projets, annonces */

test('/projet : carte, image recopiée, fil de discussion, puis retrait', async () => {
  const capture = { id: identifiant(), filename: 'ecran.png', content_type: 'image/png', size: 64, url: `${faux.adresse}/v10/fichiers/ecran.png`, proxy_url: '', width: 10, height: 10 };
  const r = await faux.commande(qui.alice, 'projet', {
    nom: 'Mwanga',
    description: 'Prévient le quartier quand le courant revient. @everyone',
    lien: 'mwanga.cd',
    technologies: 'Flutter, Supabase',
    capture,
  });
  assert.ok(r.ephemere);
  assert.match(dernier(r).content, /^Votre projet est publié : https:\/\/discord\.com\/channels\//);
  const carte = faux.dans('réalisations').at(-1)!;
  assert.equal(carte.embeds[0].title, 'Mwanga');
  assert.equal(carte.embeds[0].url, 'https://mwanga.cd/');
  assert.equal(carte.embeds[0].image.url, 'attachment://capture.png');
  assert.equal(carte.embeds[0].author.name, 'alice');
  assert.deepEqual(faux.fichiers.at(-1), { nom: 'capture.png', octets: 64 });
  assert.deepEqual(carte.notifies, []);
  assert.equal(faux.salons.get(carte.id)!.name, 'Mwanga');

  await faux.clic(qui.alice, dernier(r), 'projet:retirer');
  await jusqua(() => !faux.dans('réalisations').some((m) => m.id === carte.id), 'le retrait');
  assert.equal(faux.salons.has(carte.id), false, 'le fil vide est retiré aussi');

  // Si Discord ne répond pas, Rose ne dit pas que c'est fait.
  const autre = await faux.commande(qui.alice, 'projet', { nom: 'Soko', description: 'Un marché en ligne' });
  oublierMessages();
  faux.panne = enPanne('GET', '/messages/');
  const rate = await faux.clic(qui.alice, dernier(autre), 'projet:retirer').finally(() => (faux.panne = undefined));
  assert.match(dernier(rate).content, /^Je n'ai pas réussi : /);
  assert.equal(faux.dans('réalisations').at(-1)!.embeds[0].title, 'Soko');
});

test('/projet refuse un mauvais lien ou un fichier qui n’est pas une image', async () => {
  const deja = faux.dans('réalisations').length;
  const base = { nom: 'X', description: 'Y' };
  assert.match(dernier(await faux.commande(qui.alice, 'projet', { ...base, lien: 'javascript:alert(1)' })).content, /lien n'est pas valable/);
  const zip = { id: identifiant(), filename: 'a.zip', content_type: 'application/zip', size: 10, url: 'x', proxy_url: 'x' };
  assert.match(dernier(await faux.commande(qui.alice, 'projet', { ...base, capture: zip })).content, /doit être une image/);
  const lourde = { ...zip, filename: 'a.png', content_type: 'image/png', size: 11 * 1024 * 1024 };
  assert.match(dernier(await faux.commande(qui.alice, 'projet', { ...base, capture: lourde })).content, /trop lourde/);
  assert.equal(faux.dans('réalisations').length, deja);
});

test('les adresses web', () => {
  assert.equal(lireAdresse('mwanga.cd'), 'https://mwanga.cd/');
  assert.equal(lireAdresse(' https://github.com/a/b?c=1 '), 'https://github.com/a/b?c=1');
  for (const non of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'bonjour', 'a b.cd', '']) assert.equal(lireAdresse(non), null, non);
});

test('/annonce : formulaire, publication, notification seulement si demandée', async () => {
  for (const [options, attendu] of [[{}, []], [{ notifier: true }, ['Membre']]] as const) {
    const { modal } = await faux.commande(qui.chef, 'annonce', options);
    const r = await faux.remplir(qui.chef, modal!, { titre: 'Rencontre samedi', texte: 'Au campus, 14 h. @everyone' });
    assert.match(dernier(r).content, /^Votre annonce est publiée/);
    const annonce = faux.dans('annonces').at(-1)!;
    assert.equal(annonce.embeds[0].title, 'Rencontre samedi');
    assert.equal(annonce.embeds[0].footer.text, 'Annonce de chef');
    assert.deepEqual(annonce.notifies, attendu);
  }
});

test("les commandes de l'équipe ne sont pas proposées aux membres", async () => {
  for (const nom of ['annonce', 'modele', 'avertir', 'sourdine', 'expulser', 'bannir', 'debannir', 'nettoyer', 'avertissements']) {
    await assert.rejects(faux.commande(qui.alice, nom), /n'est pas proposée/, nom);
  }
  for (const nom of ['bannir', 'modele', 'annonce']) await assert.rejects(faux.commande(qui.mod, nom), /n'est pas proposée/, nom);
  const aide = (r: { etats: Json[] }) => JSON.stringify(dernier(r).embeds);
  assert.doesNotMatch(aide(await faux.commande(qui.alice, 'aide')), /avertir|bannir|Gemini/);
  assert.match(aide(await faux.commande(qui.mod, 'aide')), /avertir/);
  assert.doesNotMatch(aide(await faux.commande(qui.mod, 'aide')), /bannir/);
  assert.match(aide(await faux.commande(qui.chef, 'aide')), /bannir.*modele installer/);
});

/* ------------------------------------------------------------ Signalement */

test("signaler un message : l'équipe est prévenue, avec le nom de la personne", async () => {
  const message = faux.ecrire(qui.bora, 'général', 'un message méchant');
  const { modal } = await faux.menuMessage(qui.alice, "Signaler à l'équipe", message);
  assert.match(JSON.stringify(modal!.components), /L'équipe verra ce message et votre nom/);
  const r = await faux.remplir(qui.alice, modal!, { raison: 'Il insulte un débutant' });
  assert.ok(r.ephemere);
  const alerte = faux.dans('modération').at(-1)!;
  assert.deepEqual(alerte.notifies, ['🛡️ Modérateur']);
  const texte = JSON.stringify(alerte.embeds);
  for (const morceau of ['un message méchant', 'Il insulte un débutant', qui.alice, qui.bora, message.id]) assert.ok(texte.includes(morceau), morceau);

  // Supprimer le message pendant que le formulaire est ouvert ne fait pas disparaître la preuve.
  faux.messages.set(faux.salon('général').id, []);
  oublierMessages();
  await faux.remplir(qui.alice, modal!, {});
  assert.equal(faux.dans('modération').at(-1)!.embeds[0].description, 'un message méchant');

  // Si Rose n'a plus la copie, le signalement part quand même.
  await faux.remplir(qui.mod, modal!, {});
  assert.match(faux.dans('modération').at(-1)!.embeds[0].description, /Je ne peux pas lire ce message/);
});

test('signaler une image sans texte', async () => {
  const fichier = { id: identifiant(), filename: 'x.png', size: 64, url: 'https://cdn.discordapp.com/x', proxy_url: 'https://cdn.discordapp.com/x' };
  const message = { ...faux.ecrire(qui.bora, 'général', ''), attachments: [fichier, { ...fichier, id: identifiant() }] };
  const { modal } = await faux.menuMessage(qui.alice, "Signaler à l'équipe", message);
  await faux.remplir(qui.alice, modal!, {});
  assert.equal(faux.dans('modération').at(-1)!.embeds[0].description, '(2 fichiers joints)');
});

/* ------------------------------------------------------------- Modération */

test('/avertir, /avertissements, puis retrait', async () => {
  const deja = journal();
  const un = await faux.commande(qui.mod, 'avertir', { membre: qui.bora, raison: 'Insultes dans #général' });
  assert.match(dernier(un).content, /1 avertissement\.$/);
  assert.match(dernier(await faux.commande(qui.mod2, 'avertir', { membre: qui.bora, raison: 'Spam' })).content, /2 avertissements\.$/);
  assert.match(faux.prives.at(-1)!.texte, /avertissement sur Eldia Community\.\nRaison : Spam/);
  await faux.prochain('journal', deja + 1);

  const sur = JSON.parse(readFileSync(join(essai.dossier, `${faux.guilde}.json`), 'utf8'));
  assert.deepEqual(sur.avertissements[qui.bora].map((a: Json) => a.raison), ['Insultes dans #général', 'Spam'], 'écrits sur le disque');

  assert.match(dernier(await faux.commande(qui.mod, 'avertissements', { membre: qui.bora })).content, /1\. .*Insultes.*\n2\. .*Spam/);
  await faux.commande(qui.mod, 'avertissements', { membre: qui.bora, retirer: 1 });
  const reste = dernier(await faux.commande(qui.mod, 'avertissements', { membre: qui.bora })).content;
  assert.match(reste, /1\. .*Spam/);
  assert.doesNotMatch(reste, /Insultes/);
  assert.match(dernier(await faux.commande(qui.mod, 'avertissements', { membre: qui.bora, retirer: 9 })).content, /pas d'avertissement n° 9/);
  assert.match(dernier(await faux.commande(qui.mod, 'avertissements', { membre: qui.alice })).content, /aucun avertissement/);
});

test('/sourdine pose et lève, même si les messages privés sont fermés', async () => {
  faux.sansPrives.add(qui.bora);
  const r = await faux.commande(qui.mod, 'sourdine', { membre: qui.bora, duree: 3600, raison: 'Calme' });
  assert.match(dernier(r).content, /ne peut plus écrire jusqu'au <t:\d+:f>\. Je n’ai pas pu lui écrire en privé\.$/);
  const reste = Date.parse(faux.membres.get(qui.bora)!.communication_disabled_until) - Date.now();
  assert.ok(Math.abs(reste - 3600_000) < 5000);
  await faux.commande(qui.mod, 'sourdine', { membre: qui.bora, duree: 0, raison: 'Fini' });
  assert.equal(faux.membres.get(qui.bora)!.communication_disabled_until, null);
  faux.sansPrives.clear();
});

test('personne ne vise plus haut que soi, ni soi-même, ni Rose', async () => {
  const essais: [string, string, RegExp][] = [
    [qui.mod, qui.mod, /viser vous-même/],
    [qui.mod, faux.rose.id, /contre moi-même/],
    [qui.mod, faux.proprietaire, /possède le serveur/],
    [qui.mod, qui.mod2, /rôle égal ou supérieur/],
    [qui.mod, qui.chef, /rôle égal ou supérieur/],
  ];
  const deja = faux.prives.length;
  for (const [auteur, cible, attendu] of essais) {
    for (const commande of ['avertir', 'expulser']) {
      assert.match(dernier(await faux.commande(auteur, commande, { membre: cible, raison: 'x' })).content, attendu);
    }
  }
  assert.equal(faux.prives.length, deja, 'personne n’a reçu de message pour rien');
  assert.ok(faux.membres.has(qui.mod2) && faux.membres.has(qui.chef));
});

test('un membre placé au-dessus de Rose : elle le dit au lieu d’échouer', async () => {
  const amiral = faux.ajouterRole('Amiral', [], { position: 99 });
  const vip = faux.arriver('vip').user.id;
  const serveur = essai.rose.guilds.cache.first()!;
  (serveur.roles as unknown as { _add: (r: Json) => void })._add(amiral);
  faux.donner(vip, 'Amiral');
  await jusqua(() => serveur.members.cache.get(vip)?.roles.cache.has(amiral.id), 'le rôle Amiral');
  for (const commande of ['expulser', 'bannir']) {
    assert.match(dernier(await faux.commande(faux.proprietaire, commande, { membre: vip, raison: 'x' })).content, /Montez « Rose »/);
  }
  assert.match(dernier(await faux.commande(faux.proprietaire, 'sourdine', { membre: vip, duree: 600, raison: 'x' })).content, /Montez « Rose »/);
  assert.ok(faux.membres.has(vip));
  faux.partir(vip);
});

test('/expulser prévient, expulse et note', async () => {
  const cible = faux.arriver('cible').user.id;
  await jusqua(() => faux.dans('arrivées').some((m) => m.content.includes(cible)), 'la bienvenue');
  const r = await faux.commande(qui.mod, 'expulser', { membre: cible, raison: 'Publicité' });
  assert.match(dernier(r).content, /n'est plus sur le serveur\.$/);
  assert.equal(faux.membres.has(cible), false);
  assert.deepEqual(faux.prives.at(-1), { a: cible, texte: "L'équipe vous a fait sortir du serveur Eldia Community. Vous pourrez revenir avec une invitation.\nRaison : Publicité" });
  await jusqua(() => faux.dans('journal').some((m) => m.embeds[0].title === 'Expulsion' && JSON.stringify(m).includes('Publicité')), 'la note');
});

test('/bannir un membre ou un absent, puis /debannir', async () => {
  const cible = faux.arriver('spammeur').user.id;
  await jusqua(() => faux.dans('arrivées').some((m) => m.content.includes(cible)), 'la bienvenue');
  await faux.commande(qui.chef, 'bannir', { membre: cible, raison: 'Arnaque', effacer: 86400 });
  assert.equal(faux.bannis.get(cible)!.secondes, 86400);
  const absent = identifiant();
  assert.match(dernier(await faux.commande(qui.chef, 'bannir', { membre: absent, raison: 'Arnaque' })).content, /ne peut plus revenir\.$/);
  assert.ok(faux.bannis.has(absent));
  await faux.commande(qui.chef, 'debannir', { membre: cible, raison: 'Erreur' });
  assert.equal(faux.bannis.has(cible), false);
  assert.match(dernier(await faux.commande(qui.chef, 'debannir', { membre: cible, raison: 'Erreur' })).content, /n'est pas dans la liste/);

  // Une panne ne doit pas passer pour « cette personne n'est pas bannie ».
  faux.panne = enPanne('GET', '/bans/');
  const rate = await faux.commande(qui.chef, 'debannir', { membre: absent, raison: 'Erreur' }).finally(() => (faux.panne = undefined));
  assert.match(dernier(rate).content, /^Je n'ai pas réussi : /);
});

test('/nettoyer : le bon nombre, la bonne personne, jamais les vieux messages', async () => {
  faux.ici = 'entraide';
  const modele = faux.ecrire(qui.bora, 'entraide', 'x');
  const vieux = { ...modele, id: identifiant(Date.now() - 20 * 24 * 3600 * 1000) };
  faux.dans('entraide').unshift(vieux);
  for (let i = 0; i < 3; i++) faux.ecrire(qui.bora, 'entraide', 'x');
  const dAlice = faux.ecrire(qui.alice, 'entraide', 'une vraie question');
  const epingle = faux.ecrire(qui.bora, 'entraide', 'à garder', { pinned: true });
  const r = await faux.commande(qui.mod, 'nettoyer', { nombre: 10, membre: qui.bora });
  assert.equal(dernier(r).content, '4 messages supprimés. Un autre a plus de 14 jours : Discord ne me laisse pas les supprimer.');
  assert.deepEqual(faux.dans('entraide').map((m) => m.id), [vieux.id, dAlice.id, epingle.id]);
  assert.match(dernier(await faux.commande(qui.mod, 'nettoyer', { nombre: 1, membre: qui.mod })).content, /rien à supprimer/);
  // Un seul message : Discord a une route à part pour ce cas.
  assert.match(dernier(await faux.commande(qui.mod, 'nettoyer', { nombre: 1 })).content, /^1 message supprimé\.$/);
  faux.ici = 'règles';
  assert.match(dernier(await faux.commande(qui.mod, 'nettoyer', { nombre: 100 })).content, /rien à supprimer/, 'le code de conduite reste');
  faux.ici = undefined;
});

test("/nettoyer dans le fil d'un projet : Discord interdit de toucher au premier message", async () => {
  await faux.commande(qui.alice, 'projet', { nom: 'Bokoko', description: 'Un jeu' });
  for (let i = 0; i < 3; i++) faux.ecrire(qui.bora, 'Bokoko', 'hors sujet');
  faux.ici = 'Bokoko';
  const r = await faux.commande(qui.mod, 'nettoyer', { nombre: 50 }).finally(() => (faux.ici = undefined));
  assert.equal(dernier(r).content, '3 messages supprimés.');
  assert.deepEqual(faux.dans('Bokoko').map((m) => m.type), [21]);
});

test('une panne de Discord : Rose l’avoue et continue', async () => {
  faux.panne = enPanne('PUT', '/bans/');
  const r = await faux.commande(qui.chef, 'bannir', { membre: identifiant(), raison: 'x' }).finally(() => (faux.panne = undefined));
  assert.match(dernier(r).content, /^Je n'ai pas réussi : /);
  assert.match(dernier(await faux.commande(qui.alice, 'roles')).content, /Choisissez vos domaines et vos langages/);
});
