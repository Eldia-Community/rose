/** Démarrer Rose : npm start */
import { DiscordAPIError } from 'discord.js';
import { Cerveau } from './cerveau.ts';
import { Liaison } from './liaison.ts';
import { Memoire } from './memoire.ts';
import { creerRose, preparerApplication } from './rose.ts';
import { adressePublique, Tableau } from './web/tableau.ts';

/** Redémarrer n'y changera rien : le service s'arrête au lieu d'insister. */
const CONFIGURATION = 78;

function renoncer(raison: string): never {
  console.error(raison);
  process.exit(CONFIGURATION);
}

const jeton = process.env.DISCORD_TOKEN?.trim();
if (!jeton) renoncer('Il manque le jeton du bot. Écrivez DISCORD_TOKEN=... dans le fichier .env (voir le README).');

const refuse = (erreur: unknown) => erreur instanceof DiscordAPIError && erreur.status === 401;

try {
  await preparerApplication(jeton);
} catch (erreur) {
  if (refuse(erreur)) renoncer('Discord refuse ce jeton. Créez-en un nouveau sur la page Bot de l’application.');
  // La connexion dira si ces autorisations manquent vraiment.
  console.error('Autorisations du bot :', erreur);
}

const cle = process.env.GEMINI_API_KEY?.trim();
console.log(cle ? 'Conversation libre : active, avec Gemini.' : 'Conversation libre : éteinte, il n’y a pas de clé Gemini.');
const memoire = new Memoire(process.env.ROSE_DONNEES ?? 'donnees');
const cerveau = cle ? new Cerveau(cle) : undefined;

// Un hébergeur donne le port à écouter. Sur un PC, le tableau de bord ne s'ouvre que sur ce PC.
const port = Number(process.env.PORT) || 8770;
const adresse = adressePublique(process.env, port);
const identifiant = process.env.GITHUB_CLIENT_ID?.trim();
const secretGithub = process.env.GITHUB_CLIENT_SECRET?.trim();
const liaison = identifiant && secretGithub ? new Liaison({ identifiant, secret: secretGithub, adresse }) : undefined;
console.log(liaison ? 'Comptes GitHub : chacun peut relier le sien.' : 'Comptes GitHub : éteints, il manque l’application GitHub.');
const tableau = new Tableau({ memoire, cerveau, adresse, secret: process.env.DISCORD_CLIENT_SECRET?.trim(), liaison });
const rose = creerRose({ memoire, cerveau, tableau });
try {
  await tableau.ouvrir(rose, port, process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  console.log(`Tableau de bord : ${adresse}`);
} catch (erreur) {
  // Le serveur Discord passe avant : Rose travaille quand même.
  console.error('Le tableau de bord ne s’ouvre pas :', erreur);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    memoire.vider();
    void Promise.allSettled([rose.destroy(), tableau.fermer()]).finally(() => process.exit(0));
  });
}

try {
  await rose.login(jeton);
} catch (erreur) {
  if (erreur instanceof Error && /disallowed intents/i.test(erreur.message)) {
    renoncer(
      'Discord refuse les autorisations de Rose. Sur https://discord.com/developers/applications, ouvrez son application, ' +
        'page Bot, et cochez « Server Members Intent » et « Message Content Intent ».',
    );
  }
  throw erreur;
}
