/** Démarrer Rose : npm start */
import { DiscordAPIError } from 'discord.js';
import { Cerveau } from './cerveau.ts';
import { Memoire } from './memoire.ts';
import { creerRose, preparerApplication } from './rose.ts';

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
const rose = creerRose(new Memoire(process.env.ROSE_DONNEES ?? 'donnees'), cle ? new Cerveau(cle) : undefined);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void rose.destroy().finally(() => process.exit(0)));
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
