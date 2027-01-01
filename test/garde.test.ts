import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PermissionFlagsBits as P } from 'discord.js';
import { juger, type Passage } from '../src/garde.ts';
import { lireReglages } from '../src/reglages.ts';
import { type Essai, FauxDiscord, installerPlan, type Json, jusqua, lancer } from './faux-discord.ts';

let essai: Essai;
let faux: FauxDiscord;
let mod = '';

before(async () => {
  faux = new FauxDiscord();
  essai = await lancer(faux);
  await installerPlan(faux);
  mod = (await venir('mod', '🛡️ Modérateur')).id;
});
after(() => essai.fermer());

/** Un membre arrivé depuis longtemps, que Rose connaît. */
async function venir(nom: string, role = 'Membre'): Promise<{ id: string }> {
  const id = faux.arriver(nom).user.id;
  faux.donner(id, role);
  const cache = essai.rose.guilds.cache.first()!.members.cache;
  await jusqua(() => cache.get(id)?.roles.cache.size === 2, `l'arrivée de ${nom}`);
  return { id };
}
const sourdine = (id: string) => Date.parse(faux.membres.get(id)!.communication_disabled_until ?? '') - Date.now();
const deLui = (id: string) => [...faux.messages.values()].flat().filter((m) => m.author.id === id);
const alerte = (titre: string, id: string) =>
  jusqua(() => faux.dans('modération').find((m) => m.embeds[0]?.title === titre && JSON.stringify(m).includes(id)), titre);
const regler = (changer: (r: Json) => void) => essai.memoire.modifier(faux.guilde, (d) => changer(d.reglages));

/* --------------------------------------------------------------- Juger */

test('juger : ce qui est du spam, et ce qui n’en est pas', () => {
  const { rafale, copies } = lireReglages({});
  const suite = (nombre: number, ecart: number, fait: (i: number) => Partial<Passage> = () => ({})): Passage[] =>
    Array.from({ length: nombre }, (_, i) => ({ id: `${i}`, salon: 'a', empreinte: '', date: i * ecart, ...fait(i) }));
  const verdict = (recents: Passage[]) => juger(recents, { rafale, copies })?.raison ?? null;

  assert.equal(verdict([]), null);
  assert.equal(verdict(suite(7, 1000)), 'rafale', '7 messages en 6 secondes');
  assert.equal(verdict(suite(6, 1000)), null, '6 messages, c’est permis');
  assert.equal(verdict(suite(12, 1500)), null, 'une personne bavarde n’est pas un robot');

  const pareil = { empreinte: 'gagnez du nitro gratuit' };
  assert.equal(verdict(suite(3, 5000, (i) => ({ ...pareil, salon: `s${i}` }))), 'copies');
  assert.equal(verdict(suite(2, 5000, (i) => ({ ...pareil, salon: `s${i}` }))), null, 'deux salons : une question posée au bon endroit');
  assert.equal(verdict(suite(3, 40_000, (i) => ({ ...pareil, salon: `s${i}` }))), null, 'en plus d’une minute');
  assert.equal(verdict(suite(3, 5000, (i) => ({ empreinte: `texte ${i}`, salon: `s${i}` }))), null, 'des messages différents');
  assert.equal(verdict(suite(5, 5000, () => pareil)), 'copies', 'cinq fois dans le même salon');
  assert.equal(verdict(suite(4, 5000, () => pareil)), null);

  const eteint = { rafale: { ...rafale, actif: false }, copies: { ...copies, actif: false } };
  assert.equal(juger(suite(30, 10, () => pareil), eteint), null);
});

/* ------------------------------------------------------------ Messages */

test('une rafale : la parole est coupée, les messages partent, la personne sait pourquoi', async () => {
  const { id } = await venir('bavard');
  for (let i = 0; i < 9; i++) faux.ecrire(id, 'général', `mdr ${i}`);
  await jusqua(() => faux.membres.get(id)!.communication_disabled_until, 'la sourdine');
  assert.ok(Math.abs(sourdine(id) - 10 * 60_000) < 5000);
  await jusqua(() => deLui(id).length === 0, 'le ménage, y compris des messages déjà partis');
  const prive = await jusqua(() => faux.prives.find((m) => m.a === id), 'le message privé');
  assert.match(prive.texte, /ne pouvez plus écrire sur Eldia Community jusqu'au <t:\d+:f>\.\nRaison : 7 messages en 7 secondes$/);
  const note = await jusqua(() => faux.dans('journal').find((m) => /^Sourdine/.test(m.embeds[0].title) && JSON.stringify(m).includes(id)), 'la note');
  assert.match(JSON.stringify(note.embeds), new RegExp(`<@${faux.rose.id}>`), 'le journal dit que Rose a décidé');
  assert.ok(!faux.dans('modération').some((m) => JSON.stringify(m).includes(id)), 'pas de quoi réveiller l’équipe');
});

test('un compte piraté : le même lien partout, l’équipe est prévenue et peut corriger', async () => {
  const { id } = await venir('pirate');
  const piege = 'Nitro gratuit ```ici``` https://discord-cadeau.example';
  for (const salon of ['général', 'entraide', 'idées']) faux.ecrire(id, salon, piege);
  const message = await alerte('Compte peut-être piraté', id);
  assert.deepEqual(message.notifies, ['🛡️ Modérateur']);
  assert.match(message.embeds[0].description, /^```\n[^`]+\n```$/, 'le lien du piège ne se clique pas');
  assert.match(JSON.stringify(message.embeds), /3 salons en une minute.*3 messages en moins\. Sourdine de 1 heure/);
  assert.equal(deLui(id).length, 0);
  assert.match(faux.prives.find((m) => m.a === id)!.texte, /peut-être piraté : changez tout de suite votre mot de passe/);

  const { id: curieux } = await venir('curieux');
  const refus = await faux.clic(curieux, message, 'garde:lever');
  assert.match(refus.etats.at(-1)!.content, /Il faut la permission/);
  assert.ok(sourdine(id) > 0);

  await faux.clic(mod, message, 'garde:lever');
  assert.equal(faux.membres.get(id)!.communication_disabled_until, null);
  const corrigee = await jusqua(() => faux.dans('modération').find((m) => m.id === message.id && !m.components.length), 'la correction');
  assert.match(JSON.stringify(corrigee.embeds), new RegExp(`Sourdine levée par <@${mod}>`));
});

test('une image recopiée partout compte aussi, même sans texte', async () => {
  const { id } = await venir('imagier');
  const attachments = [{ filename: 'gain.png' }];
  for (const salon of ['général', 'entraide', 'idées']) faux.ecrire(id, salon, '', { attachments });
  assert.match((await alerte('Compte peut-être piraté', id)).embeds[0].description, /des fichiers, sans texte/);
});

test('l’équipe peut écrire vite, et chaque protection s’éteint', async () => {
  for (let i = 0; i < 10; i++) faux.ecrire(mod, 'général', `consigne n° ${i} pour tout le monde`);
  const { id } = await venir('rapide');
  regler((r) => (r.rafale.actif = false));
  for (let i = 0; i < 10; i++) faux.ecrire(id, 'général', `ligne ${i}`);
  // Un dernier message, auquel Rose répond : tous les autres sont donc déjà passés.
  const deja = faux.dans('général').length;
  faux.ecrire(id, 'général', 'Rose, aide');
  await faux.prochain('général', deja + 1);
  regler((r) => (r.rafale.actif = true));
  assert.equal(deLui(mod).length, 10);
  assert.equal(deLui(id).length, 11);
  assert.equal(faux.membres.get(id)!.communication_disabled_until, null);
});

test('une personne placée plus haut que Rose : le spam part, et l’équipe est prévenue', async () => {
  const { id } = await venir('grand');
  const haut = faux.ajouterRole('Fondation', [], { position: 99 });
  const serveur = essai.rose.guilds.cache.first()!;
  (serveur.roles as unknown as { _add: (r: Json) => void })._add(haut);
  faux.donner(id, 'Fondation');
  await jusqua(() => serveur.members.cache.get(id)?.roles.cache.has(haut.id), 'le rôle Fondation');
  for (let i = 0; i < 7; i++) faux.ecrire(id, 'général', `hop ${i}`);
  const message = await alerte('Messages en rafale', id);
  assert.match(JSON.stringify(message.embeds), /7 messages en moins\. Je ne peux pas agir sur cette personne.*Montez « Rose »/);
  assert.deepEqual(message.components, []);
});

/* ------------------------------------------------------- Avertissements */

test('au troisième avertissement, la sourdine suit, comme prévu dans les réglages', async () => {
  const { id } = await venir('tetu');
  const avertir = async () => (await faux.commande(mod, 'avertir', { membre: id, raison: 'Insultes' })).etats.at(-1)!.content;
  assert.match(await avertir(), /1 avertissement\.$/);
  await avertir();
  assert.equal(faux.membres.get(id)!.communication_disabled_until, null);
  assert.match(await avertir(), /3 avertissements\. Comme prévu dans les réglages, je lui ai coupé la parole\.$/);
  assert.ok(Math.abs(sourdine(id) - 24 * 3600_000) < 5000);
  assert.match(await avertir(), /4 avertissements\.$/, 'elle ne recommence pas à chaque fois');

  regler((r) => (r.expulsion = { actif: true, avertissements: 5 }));
  assert.match(await avertir(), /je l'ai fait sortir du serveur\.$/);
  assert.equal(faux.membres.has(id), false);
});

/* ------------------------------------------------------------ Arrivées */

test('un compte tout neuf est noté, sans être puni', async () => {
  const neuf = faux.arriver('neuf', 2).user.id;
  const note = await jusqua(() => faux.dans('journal').find((m) => m.embeds[0].title === 'Compte récent'), 'la note');
  assert.match(note.embeds[0].description, new RegExp(`^<@${neuf}> \\(neuf\\) arrive avec un compte Discord créé il y a 2 jours\\.$`));
  assert.ok(faux.membres.has(neuf));
});

test('un raid : les invitations se mettent en pause, et un bouton les rouvre', async () => {
  // Les arrivées des essais précédents comptent aussi : l'alerte part avant la vingtième d'ici.
  regler((r) => Object.assign(r.raid, { arrivees: 20, secondes: 10 }));
  const intrus = Array.from({ length: 20 }, (_, i) => faux.arriver(`intrus${i}`).user.id);
  const message = await alerte('Arrivées en masse', intrus[0]!);
  const reste = Date.parse(faux.pause!) - Date.now();
  assert.ok(Math.abs(reste - 3600_000) < 10_000, `une heure, et non ${reste} ms`);
  assert.match(message.embeds[0].fields[0].value, /^Invitations en pause jusqu'au/);
  assert.match((await faux.clic(mod, message, 'garde:rouvrir')).etats.at(-1)!.content, /« Gérer le serveur »/);
  assert.ok(faux.pause);
  await faux.clic(faux.proprietaire, message, 'garde:rouvrir');
  assert.equal(faux.pause, null);
  await jusqua(() => intrus.every((id) => faux.dans('arrivées').some((m) => m.content.includes(id))), 'toutes les bienvenues', 30_000);
});

test('les droits de Rose suffisent pour tout cela', () => {
  for (const droit of [P.ManageMessages, P.ModerateMembers, P.ManageGuild]) {
    assert.equal(faux.droitsServeur(faux.rose.id) & droit, droit);
  }
});
