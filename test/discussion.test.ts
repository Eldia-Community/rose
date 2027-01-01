/** Suivre une discussion, dans un salon ou en privé. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PAROLES } from '../src/paroles.ts';
import { type Json, jusqua } from './faux-discord.ts';
import { attendre, discuter, dit, google, horloge, reponseA } from './faux-gemini.ts';

test('une rafale de messages reçoit deux réponses, pas dix', async () => {
  await discuter(true, async (faux, _parler, { memoire }) => {
    const bavard = faux.ajouterMembre('bavard', [faux.role('Membre').id]).user.id;
    memoire.modifier(faux.guilde, (d) => void d.majeurs.push(bavard));
    for (let i = 0; i < 10; i++) faux.ecrire(bavard, 'général', `Rose, question ${i}`);
    const reponses = () => faux.dans('général').filter((m) => m.author.bot);
    await jusqua(() => reponses().length === 2, 'la réponse au reste');
    await new Promise((suite) => setTimeout(suite, 150));
    assert.equal(reponses().length, 2);
    assert.deepEqual(google.recus.map((r) => r.corps.contents.at(-1).parts[0].text.split('\n').length), [1, 5], 'les derniers messages, ensemble');
  });
});

test('« Rose », puis la question juste après : elle entend les deux', async () => {
  await discuter(true, async (faux, _parler, { memoire }) => {
    const awa = faux.ajouterMembre('awa', [faux.role('Membre').id]).user.id;
    memoire.modifier(faux.guilde, (d) => void d.majeurs.push(awa));
    google.repondre = () => dit('Oui ?');
    faux.ecrire(awa, 'général', 'Rose');
    faux.ecrire(awa, 'général', 'tu connais Rust ?');
    await reponseA(faux, faux.ecrire(awa, 'général', 'j’hésite avec Go'));
    assert.deepEqual(google.recus.map((r) => r.corps.contents.at(-1).parts[0].text), ['Rose', 'tu connais Rust ?\nj’hésite avec Go']);
  });
});

/* ------------------------------------------- La suite d'une discussion */

test('après une réponse, elle suit la discussion sans qu’on redise son nom', async (t) => {
  const avancer = horloge(t);
  await discuter(true, async (faux, _parler, { memoire }) => {
    const [awa, bora] = ['awa', 'bora'].map((nom) => faux.ajouterMembre(nom, [faux.role('Membre').id]).user.id) as [string, string];
    memoire.modifier(faux.guilde, (d) => void d.majeurs.push(awa));
    const dire = (qui: string, texte: string, plus?: Json) => (avancer(4000), faux.ecrire(qui, 'général', texte, plus));
    const silence = async (qui: string, texte: string, plus?: Json) => {
      const message = dire(qui, texte, plus);
      await attendre();
      assert.ok(!faux.dans('général').some((m) => m.author.bot && m.message_reference?.message_id === message.id), `elle se tait : ${texte}`);
    };
    google.repondre = () => dit('Rust est rapide.');
    await reponseA(faux, dire(awa, 'Rose, tu connais Rust ?'));
    await silence(awa, 'ok');
    await silence(awa, '!rank');
    await silence(awa, 'https://tenor.com/chat');
    await silence(bora, 'mdr');
    google.repondre = () => dit('Go est simple. Lequel vous tente ?');
    await reponseA(faux, dire(awa, 'et Go alors ?'));
    assert.deepEqual(google.recus.at(-1)!.corps.contents.map((c: Json) => c.parts[0].text), ['Rose, tu connais Rust ?', 'Rust est rapide.', 'et Go alors ?']);
    assert.match(google.recus.at(-1)!.corps.systemInstruction.parts[0].text, /Tu es dans le salon #général : tout le monde te lit/);
    await reponseA(faux, dire(awa, 'ok'));
    assert.equal(google.recus.length, 3, 'après une question de Rose, « ok » est une réponse');

    // Dès que quelqu'un d'autre parle, ou qu'on parle à quelqu'un d'autre, elle attend qu'on la nomme.
    await silence(awa, `<@${bora}> tu en penses quoi ?`);
    await silence(bora, 'moi je préfère Python');
    await silence(awa, 'ah oui, pourquoi ?');
    await reponseA(faux, dire(awa, 'Rose, et Python ?'));
    avancer(3 * 60_000);
    await silence(awa, 'bon, je vais manger');

    // « Merci » et « chut » terminent la discussion.
    await reponseA(faux, dire(awa, 'merci Rose'));
    await silence(awa, 'quelqu’un a un clavier à vendre ?');
    assert.equal((await reponseA(faux, dire(awa, 'Rose, tais-toi'))).content, PAROLES.chut[0]);
    await silence(awa, 'je plaisante');
  });
});

test('une réponse à une annonce ou à un projet publié par Rose ne lui parle pas', async () => {
  await discuter(true, async (faux) => {
    const awa = faux.ajouterMembre('awa', [faux.role('Membre').id]).user.id;
    await faux.commande(faux.proprietaire, 'projet', { nom: 'Zunga', description: 'Des tontines sans cahier', lien: 'https://zunga-goma.vercel.app' });
    const projet = await jusqua(() => faux.dans('réalisations')[0], 'le projet');
    const message: Json = { ...projet, channel_id: faux.salon('général').id };
    faux.dans('général').push(message);
    const avis = faux.ecrire(awa, 'général', 'super projet !', { message_reference: { message_id: message.id } });
    await attendre();
    assert.ok(!faux.dans('général').some((m) => m.message_reference?.message_id === avis.id));
  });
});

test('sans avoir donné son âge, on peut quand même échanger deux mots', async (t) => {
  const avancer = horloge(t);
  await discuter(true, async (faux) => {
    const awa = faux.ajouterMembre('awa', [faux.role('Membre').id]).user.id;
    const dire = (texte: string) => (avancer(4000), faux.ecrire(awa, 'général', texte));
    assert.ok(PAROLES.salut.includes((await reponseA(faux, dire('Salut Rose'))).content));
    assert.ok(PAROLES.cava.includes((await reponseA(faux, dire('oui et toi ?'))).content));
    assert.match((await reponseA(faux, dire('je construis un site'))).content, /18 ans et plus.*3 minutes dans ce salon/);
    const suite = dire('un site pour vendre des pagnes');
    await attendre();
    assert.ok(!faux.dans('général').some((m) => m.message_reference?.message_id === suite.id), 'elle ne le redemande pas à chaque phrase');
    assert.match((await reponseA(faux, dire('Rose, un site pour vendre des pagnes ?'))).content, /18 ans et plus/);
    assert.equal(google.recus.length, 0);
  });
});

/* ------------------------------------------------------------- En privé */

test('en privé : elle cause sans qu’on la nomme, après la même question d’âge', async (t) => {
  const avancer = horloge(t);
  await discuter(true, async (faux, _parler, { memoire }) => {
    const awa = faux.ajouterMembre('awa', [faux.role('Membre').id]).user.id;
    const dire = async (texte: string, plus?: Json) => {
      avancer(4000);
      const deja = faux.enPrive(awa).length + 1;
      faux.ecrireAuBot(awa, texte, plus);
      return jusqua(() => faux.enPrive(awa)[deja], `la réponse à « ${texte} »`);
    };
    assert.ok(PAROLES.cava.includes((await dire('ça va ?')).content));
    assert.match((await dire('les règles ?')).content, new RegExp(`<#${faux.salon('règles').id}>`));
    const demande = await dire('tu connais Goma ?');
    assert.match(demande.content, /18 ans et plus/);
    assert.doesNotMatch(demande.content, /dans ce salon/);

    google.repondre = () => dit('Oui, au pied du Nyiragongo.');
    await faux.clic(awa, demande, 'gemini:oui');
    await jusqua(() => demande.content.startsWith('Oui, au pied'), 'la réponse à la place de la demande');
    assert.deepEqual([demande.components, memoire.lire(faux.guilde).majeurs], [[], [awa]]);
    assert.match(google.recus[0]!.corps.systemInstruction.parts[0].text, /Tu es en conversation privée avec un membre\.\nNous sommes le .* 20\d\d\. Il est \d\d:\d\d à Goma/);

    const suite = await dire('et le lac ?');
    assert.equal(suite.message_reference, undefined, 'en privé, elle ne cite pas chaque message');
    assert.deepEqual(google.recus[1]!.corps.contents.slice(-3).map((c: Json) => c.parts[0].text), ['tu connais Goma ?', 'Oui, au pied du Nyiragongo.', 'et le lac ?']);
    assert.match((await dire('', { attachments: [{ filename: 'erreur.png' }] })).content, /^Je ne lis que le texte/);

    // Un problème avec quelqu'un : ni le récit, ni sa suite ne partent chez Google, même plus tard.
    assert.match((await dire('un membre me harcèle')).content, /Signaler à l'équipe/);
    assert.match((await dire('ses messages arrivent la nuit')).content, /l'équipe peut agir.*ne part pas chez Google/);
    assert.equal(google.recus.length, 2);
    avancer(3 * 60_000);
    assert.match((await dire('tu connais Rust ?')).content, /^Oui/);
    assert.doesNotMatch(JSON.stringify(google.recus.map((r) => r.corps.contents)), /harcèle|la nuit|erreur\.png/);

    const deja = faux.enPrive(awa).length;
    for (const texte of ['ok', '👍']) faux.ecrireAuBot(awa, texte);
    faux.partir(awa);
    faux.ecrireAuBot(awa, 'tu es encore là ?');
    await attendre();
    assert.equal(faux.enPrive(awa).length, deja + 3, 'elle ne parle qu’avec les membres du serveur');
  });
});

test('une question supprimée pendant que Rose réfléchit reçoit quand même sa réponse', async () => {
  await discuter(true, async (faux, _parler, { memoire }) => {
    const awa = faux.ajouterMembre('awa', [faux.role('Membre').id]).user.id;
    memoire.modifier(faux.guilde, (d) => void d.majeurs.push(awa));
    const question = faux.ecrire(awa, 'général', 'Rose, tu connais Go ?');
    google.repondre = () => {
      faux.messages.set(faux.salon('général').id, faux.dans('général').filter((m) => m !== question));
      return dit('Oui.');
    };
    await jusqua(() => faux.dans('général').some((m) => m.author.bot && m.content.startsWith('Oui.')), 'la réponse');
  });
});
