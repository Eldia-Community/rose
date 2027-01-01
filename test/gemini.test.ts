/** Ce qui part chez Gemini, l'âge, les quotas et les pannes. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TextChannel } from 'discord.js';
import { masquer, raccourcir } from '../src/cerveau.ts';
import { Memoire } from '../src/memoire.ts';
import { PAROLES } from '../src/paroles.ts';
import { type Json, jusqua } from './faux-discord.ts';
import { attendre, cerveau, discuter, dit, google, horloge, QUOTA_DU_JOUR, reponseA, TROP_VITE } from './faux-gemini.ts';

/* ------------------------------------------------- Ce qui part chez Gemini */

test('les données personnelles et les clés sont masquées', () => {
  // Les fausses clés sont assemblées ici pour ne ressembler à aucun vrai secret dans le dépôt.
  const long = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4';
  const secrets = [
    'jean.paul+test@example.com',
    '+243 000 000 000',
    '00243000000000',
    '0000000000',
    '000 000 00 00',
    `ghp_${long}`,
    `AIza${long}`,
    `sk-${long}`,
    `eyJ${long}.${long}.${long}`,
    `${long.slice(0, 24)}.${long.slice(0, 6)}.${long}`,
    'mot de passe : Soleil2026',
    "password = 'motdepasse'",
    'postgres://admin:hunter2@base.cd/app',
  ];
  for (const secret of secrets) {
    const propre = masquer(`Voici ${secret} merci`);
    const sensible = secret.split(/[=:] ?|@base/).at(secret.startsWith('postgres') ? 2 : -1)!.replaceAll("'", '');
    assert.ok(!propre.includes(sensible), `${secret} → ${propre}`);
    assert.match(propre, /^Voici .*merci$/);
  }
  assert.equal(masquer('<@123456789012345678> et <#123456789012345678>'), "@quelqu'un et #salon");
  // Le code ordinaire reste lisible, sinon Gemini ne peut pas aider.
  for (const code of ['const password = req.body.password;', 'type A = { password: string }', 'for (let i = 0; i < 1000; i++)', 'http://localhost:3000/a', 'version 14.29.0', '192.168.1.10']) {
    assert.equal(masquer(code), code);
  }
});

test('une réponse trop longue est coupée proprement', () => {
  const long = `Voici :\n\`\`\`js\n${'const a = 1;\n'.repeat(300)}\`\`\``;
  const court = raccourcir(long);
  assert.ok(court.length <= 2000);
  assert.equal((court.match(/```/g) ?? []).length % 2, 0, 'le bloc de code est refermé');
  assert.equal(raccourcir('court'), 'court');
});

test('sans clé Gemini : les réponses toutes prêtes', async () => {
  await discuter(false, async (faux, parler) => {
    assert.match((await parler('Rose, les règles ?')).content, new RegExp(`Le code de conduite est dans <#${faux.salon('règles').id}>\\.`));
    const projets = (await parler('Rose, les projets')).embeds[0].description as string;
    assert.match(projets, /\*\*\[roque\]\(https:[^)]+\)\*\* \(Rust\) : Chess\.com sous Linux\n\*\*\[XERA1\]/);
    assert.doesNotMatch(projets, /\.github\]|vieux/);
    assert.match((await parler('Rose, explique-moi les promesses en JavaScript')).content, /Je n'ai pas compris/);
    assert.doesNotMatch(JSON.stringify((await parler('Rose, aide')).embeds), /Gemini|bannir/);
    for (const texte of ['Rose, comment contribuer ?', "Rose, j'ai une idée", 'Rose, qui es-tu ?', 'Rose, mes rôles ?', 'Rose, on m’insulte']) {
      assert.deepEqual((await parler(texte)).notifies, [], texte);
    }
    assert.ok(PAROLES.salut.includes((await parler('Salut Rose')).content));
    assert.ok(PAROLES.cava.includes((await parler('ça va Rose ?')).content));
    assert.ok(PAROLES.blague.includes((await parler('Rose, une blague')).content));
    const avant = faux.dans('général').length;
    faux.ecrire(faux.proprietaire, 'général', 'le bouton rose ne marche pas');
    await new Promise((suite) => setTimeout(suite, 100));
    assert.equal(faux.dans('général').length, avant + 1, 'elle se tait quand on ne lui parle pas');
    assert.equal(google.recus.length, 0);
  });
});

test('avec Gemini : question libre, suite de la discussion, rien de personnel envoyé', async () => {
  await discuter(true, async (faux, parler) => {
    google.repondre = () => dit('Une promesse représente un résultat à venir. @everyone');
    const r = await parler('Rose, explique-moi les promesses, mon mail est awa@example.com');
    assert.match(r.content, /^Une promesse représente/);
    assert.match(r.content, /\n-# Réponse écrite avec Gemini \(Google\)\. Ne m’écrivez rien de personnel\.$/);
    assert.doesNotMatch(r.content, /je réfléchis/, 'la réflexion interne reste cachée');
    assert.deepEqual(r.notifies, [], 'Gemini ne peut notifier personne');
    assert.ok(faux.ecrit.length, '« Rose écrit… » est affiché');

    const { corps, cle, modele } = google.recus[0]!;
    assert.equal(modele, 'gemini-3.5-flash-lite', 'le plus rapide d’abord');
    assert.equal(cle, 'cle-de-test');
    assert.equal(corps.contents.at(-1).parts[0].text, 'Rose, explique-moi les promesses, mon mail est [e-mail]');
    assert.doesNotMatch(JSON.stringify(corps), /awa@|personne0/);
    const consigne = corps.systemInstruction.parts[0].text as string;
    for (const morceau of ['#entraide', '/projet', 'ParentEcole', 'CONTRIBUTING.md', 'Critiquer le code', '- roque : Chess.com sous Linux (Rust)']) assert.ok(consigne.includes(morceau), morceau);
    assert.doesNotMatch(consigne, /#modération|#journal/, 'les salons privés ne sont pas cités');

    // Une autre personne répond à son message : elle suit la même discussion, sans qu'on la nomme.
    await attendre();
    google.repondre = () => dit('Avec await.');
    const suite = await parler('et comment attendre le résultat ?', { message_reference: { message_id: r.id } });
    assert.match(suite.content, /^Avec await\./);
    assert.doesNotMatch(JSON.stringify(google.recus[1]!.corps.contents), /Réponse écrite avec Gemini/);
    assert.deepEqual(google.recus[1]!.corps.contents.map((c: Json) => c.role), ['user', 'model', 'user']);
  });
});

test('les sujets connus restent immédiats, et un signalement ne part jamais chez Google', async () => {
  await discuter(true, async (_faux, parler) => {
    for (const texte of ['Rose, c’est quoi les règles ?', 'Rose, les projets', 'Rose, chut']) await parler(texte);
    assert.match((await parler('Rose, un membre m’insulte tous les jours dans le salon et je ne sais plus quoi faire, tu peux m’aider ?')).content, /Signaler à l'équipe/);
    assert.equal(google.recus.length, 0);
    await parler('Rose, comment participer à un projet si je débute tout juste en React ?');
    assert.equal(google.recus.length, 1);
    assert.match(JSON.stringify((await parler('Rose, aide')).embeds), /Google \(Gemini\), sans votre nom/);
    google.repondre = () => dit('Salut, la forme ?');
    assert.match((await parler('Salut Rose')).content, /^Salut, la forme \?/, 'à un adulte, elle répond vraiment');
    google.repondre = () => [500, {}];
    assert.ok(PAROLES.cava.includes((await parler('Rose ça va ?')).content), 'et se débrouille sans Gemini');
  });
});

test('quota épuisé ou modèle surchargé : le suivant prend le relais, puis réponse honnête', async () => {
  await discuter(true, async (faux, parler) => {
    google.repondre = (modele) => (modele === 'gemini-3.5-flash-lite' ? QUOTA_DU_JOUR : modele === 'gemini-3.1-flash-lite' ? [503, {}] : dit('Du secours.'));
    assert.match((await parler('Rose, explique les closures')).content, /^Du secours\./);
    assert.deepEqual(google.recus.map((r) => r.modele), ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen']);
    await parler('Rose, explique les closures');
    assert.equal(google.recus.length, 4, 'les modèles en panne se reposent');
    google.repondre = () => [500, {}];
    assert.match((await parler('Rose, explique les closures')).content, new RegExp(`réessayez plus tard\\. En attendant, demandez dans <#${faux.salon('entraide').id}>`));
    assert.match((await parler('Rose, les règles ?')).content, /code de conduite/, 'le reste marche toujours');
  });
});

test('un modèle saturé revient après 30 secondes, le quota du jour attend 10 minutes', async (t) => {
  const tete = cerveau();
  let maintenant = Date.now();
  t.mock.method(Date, 'now', () => maintenant);
  const demander = async (attente: number) => {
    maintenant += attente;
    const deja = google.recus.length;
    await tete.repondre('Rose, explique les closures');
    return google.recus.slice(deja).map((r) => r.modele);
  };
  const [un, deux, trois] = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'];
  google.repondre = (modele) => (modele === un ? [429, TROP_VITE] : modele === deux ? QUOTA_DU_JOUR : dit('Du secours.'));
  assert.deepEqual(await demander(0), [un, deux, trois]);
  assert.deepEqual(await demander(5_000), [trois]);
  assert.deepEqual(await demander(31_000), [un, trois], 'le quota épuisé attend encore');
  assert.deepEqual(await demander(600_000), [un, deux, trois]);
});

/* -------------------------------------------------------------------- L'âge */

test('la première question libre demande l’âge, une seule fois', async (t) => {
  const avancer = horloge(t);
  await discuter(true, async (faux, _parler, { memoire, dossier }) => {
    const membre = (nom: string): string => faux.ajouterMembre(nom, [faux.role('Membre').id]).user.id;
    const awa = membre('awa');
    const demande = await reponseA(faux, faux.ecrire(awa, 'général', 'Rose, explique les closures'));
    assert.match(demande.content, /réservée aux personnes de 18 ans et plus.*rien de personnel/);
    assert.deepEqual(demande.components[0].components.map((b: Json) => b.label), ["J'ai 18 ans ou plus", 'Non merci']);
    assert.equal(google.recus.length, 0, 'rien ne part chez Google avant sa réponse');

    const intrus = await faux.clic(membre('intrus'), demande, 'gemini:oui');
    assert.ok(intrus.ephemere);
    assert.match(intrus.etats[0]!.content, new RegExp(`revient à <@${awa}>`));
    assert.deepEqual(memoire.lire(faux.guilde).majeurs, []);

    google.repondre = () => dit('Une fonction qui garde ses variables. @everyone');
    await faux.clic(awa, demande, 'gemini:oui');
    await jusqua(() => demande.content.startsWith('Une fonction'), 'la réponse à la place de la demande');
    assert.match(demande.content, /\n-# Réponse écrite avec Gemini/);
    assert.deepEqual([demande.components, demande.notifies], [[], []]);
    assert.deepEqual(google.recus.map((r) => r.corps.contents.at(-1).parts[0].text), ['Rose, explique les closures']);

    // Ensuite elle répond directement, et la discussion continue.
    avancer(4000);
    const suite = await reponseA(faux, faux.ecrire(awa, 'général', 'et en Python ?', { message_reference: { message_id: demande.id } }));
    assert.match(suite.content, /^Une fonction/);
    assert.deepEqual(google.recus[1]!.corps.contents.map((c: Json) => c.role), ['user', 'model', 'user']);

    assert.deepEqual(new Memoire(dossier).lire(faux.guilde).majeurs, [awa], 'retenu après un redémarrage');
    faux.partir(awa);
    await jusqua(() => !memoire.lire(faux.guilde).majeurs.length, "l'oubli après un départ");
  });
});

test('« Non merci » : rien ne part chez Google, et Rose n’insiste pas avant le lendemain', async (t) => {
  const avancer = horloge(t);
  await discuter(true, async (faux, _parler, { memoire }) => {
    const bora = faux.ajouterMembre('bora', [faux.role('Membre').id]).user.id;
    const demander = (texte: string) => {
      avancer(4000);
      return reponseA(faux, faux.ecrire(bora, 'général', texte));
    };
    const demande = await demander('Rose, explique les closures');
    await faux.clic(bora, demande, 'gemini:non');
    assert.match(demande.content, new RegExp(`^D'accord, sans Gemini\\..*demandez dans <#${faux.salon('entraide').id}>\\.$`));
    assert.deepEqual(demande.components, []);

    const encore = await demander('Rose, explique les closures');
    assert.match(encore.content, /^Sans Gemini, .*demain\.$/);
    assert.deepEqual(encore.components, []);
    assert.match((await demander('Rose, les règles ?')).content, /code de conduite/, 'le reste marche toujours');
    avancer(24 * 3600_000);
    assert.match((await demander('Rose, explique les closures')).content, /18 ans et plus/);
    assert.equal(google.recus.length, 0);
    assert.deepEqual(memoire.lire(faux.guilde).majeurs, [], "un refus n'est jamais écrit");
  });
});

test('la question a changé ou disparu avant le clic, ou Gemini est en panne', async () => {
  await discuter(true, async (faux, _parler, { rose }) => {
    const demander = async (nom: string) => {
      const personne = faux.ajouterMembre(nom, [faux.role('Membre').id]).user.id;
      const question = faux.ecrire(personne, 'général', 'Rose, explique les closures');
      return { question, demande: await reponseA(faux, question), accepter: (demande: Json) => faux.clic(personne, demande, 'gemini:oui') };
    };
    const general = rose.guilds.cache.first()!.channels.cache.get(faux.salon('général').id) as TextChannel;

    // Ce qu'on raconte d'un problème avec quelqu'un ne part pas chez Google, même écrit après coup.
    const un = await demander('un');
    faux.corriger(un.question, { content: 'Rose, un membre m’insulte tous les jours et je ne sais plus quoi faire' });
    await jusqua(() => general.messages.cache.get(un.question.id)?.content.includes('insulte'), 'la modification');
    await un.accepter(un.demande);
    await jusqua(() => un.demande.content.includes("Signaler à l'équipe"), 'la réponse habituelle');

    const deux = await demander('deux');
    faux.messages.set(general.id, faux.dans('général').filter((m) => m !== deux.question));
    general.messages.cache.clear();
    await deux.accepter(deux.demande);
    await jusqua(() => deux.demande.content.includes("n'est plus là"), 'la question disparue');
    assert.equal(google.recus.length, 0);

    const trois = await demander('trois');
    google.repondre = () => [500, {}];
    await trois.accepter(trois.demande);
    await jusqua(() => /réessayez plus tard/.test(trois.demande.content), 'l’aveu');
    assert.equal(google.recus.length, 3);
  });
});

/* ------------------------------------------------------------ Les pannes */

test('une clé refusée coupe la conversation libre sans insister', async () => {
  await discuter(true, async (_faux, parler) => {
    google.repondre = () => [400, { error: { details: [{ reason: 'API_KEY_INVALID' }] } }];
    await parler('Rose, explique les closures');
    await parler('Rose, explique les closures');
    assert.equal(google.recus.length, 1);
  });
});

test('un message bloqué par Gemini reçoit un refus poli', async () => {
  await discuter(true, async (_faux, parler) => {
    google.repondre = () => [200, { promptFeedback: { blockReason: 'SAFETY' } }];
    assert.match((await parler('Rose, raconte une horreur')).content, /^Je préfère ne pas répondre à ça\./);
    assert.equal(google.recus.length, 1);
  });
});
