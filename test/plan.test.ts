import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PermissionFlagsBits as P } from 'discord.js';
import { CATEGORIES, type CategoriePlan, PERMISSIONS_ROSE, ROLES, type RolePlan } from '../src/modele.ts';
import { normaliser } from '../src/serveur.ts';
import { FauxDiscord, installerPlan, jusqua, lancer } from './faux-discord.ts';

const plans: readonly CategoriePlan[] = CATEGORIES;
const salons = plans.flatMap((c) => c.salons);

for (const positionsEgales of [false, true]) {
  test(`installer sur un serveur vide (positions ${positionsEgales ? 'égales' : 'décalées'})`, async () => {
    const { faux, rose, fermer } = await lancer(new FauxDiscord({ positionsEgales }));
    try {
      const apercu = await faux.commande(faux.proprietaire, 'modele', {}, 'installer');
      assert.ok(apercu.ephemere);
      assert.equal(faux.salons.size, 1, "l'aperçu ne crée rien");

      const clic = await faux.clic(faux.proprietaire, apercu.etats[0]!, 'modele:installer');
      const bilan = (await faux.affiche(clic, 2)).content as string;
      assert.match(bilan, /^Créé : 16 rôles, 5 catégories, 12 salons, 2 protections anti-spam\./);
      assert.doesNotMatch(bilan, /pas publié|ne sont pas|arrêtée/);

      // L'ordre des rôles, du plus haut au plus bas, sous celui de Rose.
      const serveur = rose.guilds.cache.first()!;
      const ordre = [...serveur.roles.cache.values()].sort((a, b) => b.comparePositionTo(a)).map((r) => r.name);
      assert.deepEqual(ordre, ['Rose', ...ROLES.map((r) => r.nom), '@everyone']);

      const nouveau = faux.ajouterMembre('nouveau').user.id;
      const membre = faux.ajouterMembre('membre', [faux.role('Membre').id]).user.id;
      const moderation = faux.ajouterMembre('moderation', [faux.role('🛡️ Modérateur').id]).user.id;
      const responsable = faux.ajouterMembre('responsable', [faux.role('🛠️ Admin').id]).user.id;

      for (const categorie of plans) {
        for (const { nom, ecriture, vocal } of categorie.salons) {
          const voit = (qui: string) => faux.peut(qui, nom, P.ViewChannel);
          const ecrit = (qui: string) => faux.peut(qui, nom, P.SendMessages);
          const repond = (qui: string) => faux.peut(qui, nom, P.SendMessagesInThreads);
          const ouvre = (qui: string) => faux.peut(qui, nom, P.CreatePublicThreads);
          const { visible } = categorie;
          assert.equal(voit(nouveau), visible === 'tous', `${nom} vu par un nouveau`);
          assert.equal(voit(membre), visible !== 'equipe', `${nom} vu par un membre`);
          assert.ok(voit(moderation) && voit(responsable), `${nom} vu par l'équipe`);
          assert.ok(ecrit(moderation) && ecrit(responsable), `l'équipe écrit dans ${nom}`);
          assert.ok(ecrit(faux.rose.id) && faux.peut(faux.rose.id, nom, P.EmbedLinks), `Rose écrit dans ${nom}`);
          assert.equal(ecrit(nouveau), false, `un nouveau n'écrit pas dans ${nom}`);
          assert.equal(ecrit(membre), visible === 'membres' && !ecriture, `un membre écrit dans ${nom}`);
          assert.equal(repond(membre), visible === 'membres' && ecriture !== 'equipe', `un membre répond dans ${nom}`);
          if (ecriture) assert.equal(ouvre(membre), false, `un membre n'ouvre pas de fil dans ${nom}`);
          if (vocal) assert.ok(faux.peut(membre, nom, P.Connect | P.Speak), `un membre parle dans ${nom}`);
        }
      }

      // Le message des règles et son bouton.
      const regles = faux.dans('règles');
      assert.equal(regles.length, 1);
      assert.match(JSON.stringify(regles[0]!.embeds), /Critiquer le code, jamais la personne/);
      assert.equal(regles[0]!.components[0].components[0].custom_id, 'regles:accepter');

      // Les protections alertent l'équipe et l'épargnent.
      assert.deepEqual(faux.protections.map((r) => r.trigger_type), [3, 5]);
      for (const regle of faux.protections) {
        assert.equal(regle.enabled, true);
        assert.deepEqual(regle.exempt_roles, [faux.role('🛠️ Admin').id, faux.role('🛡️ Modérateur').id]);
        assert.equal(regle.actions[1].metadata.channel_id, faux.salon('modération').id);
      }

      assert.doesNotMatch(bilan, /au-dessus du mien|existait déjà/);
      assert.ok(faux.rose.avatar, 'Rose a une photo');
      assert.ok(faux.application.icon, 'son application a un logo');
      assert.match(faux.application.description, /Rose, aide/);
      assert.match((await faux.prochain('journal', 0)).embeds[0].description, /Créé : 16 rôles/);
    } finally {
      await fermer();
    }
  });
}

test('relancer ne crée rien en double, même après un changement de nom', async () => {
  const { faux, fermer } = await lancer(new FauxDiscord());
  try {
    await installerPlan(faux);
    const avant = [faux.roles.size, faux.salons.size];
    const regles = faux.dans('règles')[0]!.id;
    const bilan = await installerPlan(faux);
    assert.match(bilan, /^Il ne manquait rien\./);
    assert.deepEqual([faux.roles.size, faux.salons.size], avant);
    assert.equal(faux.dans('règles').length, 1, 'le message des règles est mis à jour, pas republié');
    assert.equal(faux.dans('règles')[0]!.id, regles);
    assert.equal(faux.protections.length, 2);
  } finally {
    await fermer();
  }
});

test('sur une machine neuve, sans sa mémoire, Rose retrouve ses salons, ses rôles et son message', async () => {
  const avant = await lancer(new FauxDiscord());
  const { faux } = avant;
  const essais = [avant];
  const relancer = async () => {
    await essais.at(-1)!.rose.destroy();
    faux.commandes = [];
    essais.push(await lancer(faux));
  };
  try {
    await installerPlan(faux);
    const regles = faux.dans('règles')[0]!;
    const texte = JSON.stringify(regles.embeds);

    regles.embeds = [{ ...regles.embeds[0], description: 'Un ancien texte.' }];
    await relancer();
    await jusqua(() => JSON.stringify(regles.embeds) === texte, 'le message des règles à jour');
    const dina = faux.arriver('dina').user.id;
    await faux.clic(dina, regles, 'regles:accepter');
    assert.deepEqual(faux.membres.get(dina)!.roles, [faux.role('Membre').id]);

    await relancer();
    await jusqua(() => essais.at(-1)!.memoire.lire(faux.guilde).messageRegles === regles.id, 'le message des règles retrouvé');
    assert.match(await installerPlan(faux), /^Il ne manquait rien\./);
    assert.equal(faux.dans('règles').length, 1, 'pas de deuxième message');
    const modifications = faux.appels.filter((appel) => /^PATCH \/channels\/\d+\/messages/.test(appel));
    assert.equal(modifications.length, 1, 'un texte inchangé n’est pas modifié');
  } finally {
    for (const essai of essais.reverse()) await essai.fermer();
  }
});

test('un serveur déjà vivant : rien n’est modifié, les salons existants servent', async () => {
  const faux = new FauxDiscord();
  const annonces = faux.ajouterSalon('📢・annonces', 5);
  const general = faux.ajouterSalon('general');
  faux.ajouterSalon('General', 2);
  const ancienJournal = faux.ajouterSalon('journal');
  faux.ajouterSalon('secret', 0, { permission_overwrites: [{ id: faux.guilde, type: 0, allow: '0', deny: String(P.ViewChannel) }] });
  const membreRole = faux.ajouterRole('membre', [P.ViewChannel]);
  faux.ajouterRole('Design', [P.ManageChannels]);
  faux.ajouterRole('Anciens', [], { position: 9 });
  const copie = JSON.stringify([annonces, general, ancienJournal, [...faux.roles.values()].map(({ position: _, ...r }) => r)]);
  const { fermer } = await lancer(faux);
  try {
    const apercu = (await faux.commande(faux.proprietaire, 'modele', {}, 'installer')).etats[0]!;
    const texte = JSON.stringify(apercu.embeds);
    assert.match(texte, /- #annonces \(déjà là\)/);
    assert.match(texte, /- #général \(déjà là\)/);
    assert.match(texte, /- Membre \(déjà là\)/);
    assert.match(texte, /- \*\*#journal\*\*/, 'un journal public ne convient pas');
    assert.match(texte, /1 salon que je ne vois pas/);
    assert.doesNotMatch(texte, /___hidden___/);

    const bilan = (await faux.affiche(await faux.clic(faux.proprietaire, apercu, 'modele:installer'), 2)).content;
    assert.equal(JSON.stringify([annonces, general, ancienJournal, [...faux.roles.values()].filter((r) => copie.includes(r.id)).map(({ position: _, ...r }) => r)]), copie);
    assert.equal([...faux.roles.values()].filter((r) => r.name.toLowerCase() === 'membre').length, 1);
    assert.match(bilan, /<@&\d+> existait déjà et donne des droits de gestion/, 'Design');
    assert.match(bilan, /Un rôle est placé au-dessus du mien/, 'Anciens');
    // Le rôle existant ouvre bien les nouveaux salons.
    const alice = faux.ajouterMembre('alice', [membreRole.id]).user.id;
    assert.ok(faux.peut(alice, 'entraide', P.SendMessages));

    const journaux = [...faux.salons.values()].filter((s) => s.name === 'journal');
    assert.equal(journaux.length, 2);
    await jusqua(() => faux.messages.get(journaux[1]!.id)!.length, 'la note dans le journal privé');
    assert.equal(faux.messages.get(ancienJournal.id)!.length, 0, 'rien de privé dans le journal public');
  } finally {
    await fermer();
  }
});

test('une panne au milieu : Rose dit où elle s’est arrêtée, puis reprend', async () => {
  const { faux, fermer } = await lancer(new FauxDiscord());
  try {
    faux.panne = (appel, corps) =>
      appel.startsWith('POST') && corps.name === 'entraide' ? [400, 30013, 'Maximum number of guild channels reached (500)'] : undefined;
    const bilan = await installerPlan(faux);
    assert.match(bilan, /Je me suis arrêtée sur le salon « entraide » : le serveur a atteint le nombre maximum de salons\./);
    assert.match(bilan, /relancez `\/modele installer`/);

    faux.panne = undefined;
    assert.match(await installerPlan(faux), /^Créé : 3 catégories, 8 salons, 2 protections anti-spam\./);
    for (const { nom } of salons) faux.salon(nom);
    for (const { nom } of ROLES) faux.role(nom);
  } finally {
    await fermer();
  }
});

test('sans les bonnes permissions, Rose donne le lien qui les rétablit', async () => {
  const { faux, fermer } = await lancer(new FauxDiscord({ permissionsRose: [P.ViewChannel, P.SendMessages] }));
  try {
    const { etats } = await faux.commande(faux.proprietaire, 'modele', {}, 'installer');
    const lien = new URL(/<(https?:[^>]+)>/.exec(etats[0]!.content)![1]!);
    assert.equal(lien.searchParams.get('client_id'), faux.application.id);
    assert.equal(lien.searchParams.get('scope'), 'bot applications.commands');
    const voulues = PERMISSIONS_ROSE.reduce((a, b) => a | b, 0n);
    assert.equal(BigInt(lien.searchParams.get('permissions')!), voulues);
    assert.equal(voulues & P.Administrator, 0n, 'Rose ne demande pas à être administratrice');
    assert.equal(etats[0]!.components.length, 0);
  } finally {
    await fermer();
  }
});

test('si AutoMod refuse, le reste est installé et Rose le dit', async () => {
  const { faux, fermer } = await lancer(new FauxDiscord());
  try {
    faux.panne = (appel) => (appel.includes('auto-moderation') ? [403, 50013, 'Missing Permissions'] : undefined);
    const bilan = await installerPlan(faux);
    assert.match(bilan, /^Créé : 16 rôles, 5 catégories, 12 salons\./);
    assert.match(bilan, /Les protections anti-spam ne sont pas toutes en place/);
    assert.equal(faux.dans('règles').length, 1);
  } finally {
    await fermer();
  }
});

test('/modele lien crée le modèle, puis le met à jour', async () => {
  const { faux, fermer } = await lancer(new FauxDiscord());
  try {
    await installerPlan(faux);
    const premier = await faux.commande(faux.proprietaire, 'modele', {}, 'lien');
    assert.ok(premier.ephemere);
    assert.match(premier.etats[0]!.content, /^Le modèle est prêt : https:\/\/discord\.new\/eLdIa2027/);
    assert.ok(faux.modeles[0]!.serialized_source_guild.channels.includes('réalisations'));

    faux.ajouterSalon('nouveau-salon');
    const second = await faux.commande(faux.proprietaire, 'modele', {}, 'lien');
    assert.match(second.etats[0]!.content, /^Le modèle est à jour : https:\/\/discord\.new\/eLdIa2027/);
    assert.equal(faux.modeles.length, 1);
    assert.ok(faux.modeles[0]!.serialized_source_guild.channels.includes('nouveau-salon'));
  } finally {
    await fermer();
  }
});

test('le plan lui-même tient debout', () => {
  const cles = [...salons.map((s) => s.cle)];
  assert.equal(new Set(cles).size, cles.length, 'deux salons ont la même clé');
  assert.equal(new Set(ROLES.map((r) => r.cle)).size, ROLES.length, 'deux rôles ont la même clé');
  assert.equal(new Set(ROLES.map((r) => normaliser(r.nom))).size, ROLES.length, 'deux rôles seraient confondus');
  for (const role of ROLES as readonly RolePlan[]) {
    if (role.menu) assert.ok(!role.permissions?.length, `${role.nom} est au choix : il ne doit donner aucun droit`);
  }
  const moderer = (ROLES as readonly RolePlan[]).find((r) => r.cle === 'membre');
  assert.ok(!moderer?.permissions?.length, 'Membre ne donne aucun droit de gestion');
});
