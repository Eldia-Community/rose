<p align="center">
  <img src="images/rose.svg" width="128" alt="Le logo de Rose : l'emblème d'Eldia, où une rose remplace le E">
</p>

<h1 align="center">Rose</h1>

<p align="center">
  Le bot Discord d'<a href="https://github.com/Eldia-Community">Eldia Community</a>.<br>
  Elle accueille les nouveaux, garde le serveur, présente les projets et cause avec tout le monde.<br>
  L'équipe la règle depuis un tableau de bord.
</p>

<p align="center">
  <a href="https://github.com/Eldia-Community/rose/actions/workflows/essais.yml"><img src="https://github.com/Eldia-Community/rose/actions/workflows/essais.yml/badge.svg" alt="Essais"></a>
</p>

*Rose is the Discord bot of Eldia Community. Issues and pull requests in English are welcome.*

## Causer avec elle

Dites son nom dans un salon, ou écrivez-lui en privé :

- « Rose, ça va ? »
- « Rose, c'est quoi une closure en JavaScript ? »
- « Rose, les projets »

Elle suit la discussion : pendant 3 minutes après sa réponse, inutile de redire son nom. Elle se tait dès que quelqu'un d'autre prend la parole, ou quand on lui dit « chut ». Elle tutoie les personnes qui la tutoient, et répond aussi en anglais, en swahili et en lingala.

## Ce qu'elle fait

| Pour qui | Commande | Effet |
| --- | --- | --- |
| Tout le monde | `/projet` | Présenter un projet, avec un fil pour en discuter |
| | `/roles` | Choisir ses domaines (Frontend, Mobile, Jeux vidéo…) et ses langages (Python, PHP…) |
| | `/github` | Relier son compte GitHub, ou voir celui d'un membre |
| | `/ticket` | Parler en privé avec l'équipe |
| | `/aide` | Voir ce que Rose sait faire |
| | « Profil GitHub » | Clic droit ou appui long sur une personne, puis Applications |
| | « Signaler à l'équipe » | Clic droit ou appui long sur un message, puis Applications |
| Modérateurs | `/tableau` | Ouvrir le tableau de bord |
| | `/avertir`, `/avertissements` | Donner, voir ou retirer un avertissement |
| | `/sourdine` | Empêcher un membre d'écrire, de 10 minutes à 1 semaine |
| | `/expulser` | Faire sortir un membre, qui pourra revenir |
| | `/nettoyer` | Supprimer les derniers messages d'un salon |
| Admins | `/bannir`, `/debannir` | Empêcher une personne de revenir, ou lever l'interdiction |
| | `/annonce` | Publier une annonce, avec ou sans notification |
| | `/salon` | Fermer, rouvrir ou ralentir un salon |
| | `/modele installer` | Créer les rôles et les salons qui manquent |
| | `/modele lien` | Obtenir un lien qui crée un serveur identique |

Un nouveau membre ne voit que l'accueil. Quand il accepte le code de conduite, les autres salons s'ouvrent et Rose lui envoie un message de bienvenue en privé. Ce message est annoncé au-dessus du bouton « J'accepte », car Discord interdit aux bots d'écrire à quelqu'un sans son accord.

<p align="center">
  <img src="images/accueil.png" width="420" alt="Le message de Rose dans le salon des règles : le code de conduite, puis le bouton J'accepte">
</p>

Chaque décision de l'équipe est notée dans le salon privé `journal`, avec son auteur et sa raison, même quand elle est prise sans passer par Rose.

## Les comptes GitHub

`/github` donne à chacun un lien personnel, valable 10 minutes. La personne confirme sur GitHub, et son profil est relié à son compte Discord. Les membres le voient avec `/github` ou par un clic droit sur son nom, et Rose la cite dans les nouvelles de GitHub.

Rose lit seulement le profil public. Elle rend aussitôt son accès à GitHub, et ne garde que l'identifiant et le nom du compte. Le bouton « Délier mon compte » les efface.

Pour l'activer, hébergez Rose, puis créez une [application GitHub](https://github.com/settings/apps/new) :

1. Dans **Callback URL**, écrivez l'adresse du tableau de bord suivie de `/github/retour`.
2. Décochez **Active** sous **Webhook**, et ne demandez aucune permission.
3. Choisissez **Any account** : sinon, seuls les membres de votre organisation GitHub pourraient relier leur compte.
4. Une fois l'application créée, copiez son **Client ID** dans `GITHUB_CLIENT_ID`. Cliquez sur **Generate a new client secret** et copiez le secret dans `GITHUB_CLIENT_SECRET`.

## Ce qu'elle surveille seule

- **Le spam.** 7 messages en 7 secondes : Rose les efface et coupe la parole à la personne pendant 10 minutes.
- **Les comptes piratés.** Le même message dans 3 salons en une minute : elle l'efface, coupe la parole pendant une heure et appelle l'équipe, qui peut annuler d'un clic.
- **Les raids.** 10 arrivées en une minute : elle met les invitations en pause pendant une heure et appelle l'équipe.
- **Les avertissements.** Au troisième, elle coupe la parole pendant 24 heures.
- **Les comptes récents.** Un compte Discord de moins de 7 jours est noté dans le journal, sans être puni.

Ces nombres se changent dans le tableau de bord, et chaque surveillance s'y éteint. L'équipe n'est jamais concernée. Rose ne prend seule que des mesures qui s'annulent : elle n'expulse après plusieurs avertissements que si l'équipe le demande.

Le spam reconnu par Discord, les mentions en masse, les mots interdits et les invitations vers d'autres serveurs sont bloqués par Discord lui-même, même quand Rose est éteinte.

## Le tableau de bord

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/tableau-sombre.png">
    <img src="images/tableau-clair.png" width="760" alt="L'aperçu du tableau de bord : ce qui attend l'équipe, les chiffres de la semaine, les messages par jour et les derniers événements">
  </picture>
</p>

Tapez `/tableau` dans Discord : Rose vous donne un lien personnel, qui marche une seule fois pendant 5 minutes. Vous restez ensuite connecté 7 jours, ou jusqu'au prochain redémarrage de Rose. On y trouve :

- l'aperçu du serveur, et ce qui attend l'équipe ;
- les membres : chercher quelqu'un, voir son GitHub, lire ses avertissements, agir, donner un rôle ;
- les annonces, à publier tout de suite, plus tard ou chaque semaine ;
- les salons à fermer ou à ralentir ;
- les commandes que l'équipe écrit elle-même, comme `/site` ;
- les messages de bienvenue, les protections, les salons où Rose cause, et les nouvelles de GitHub.

Chacun n'y fait que ce que son rôle lui permet dans Discord. Retirer un rôle ferme l'accès aussitôt.

Sur un PC, le tableau de bord ne s'ouvre que sur ce PC, à l'adresse <http://localhost:8770>. Pour que toute l'équipe y accède, hébergez Rose : elle utilise l'adresse que donne l'hébergeur, ou celle que vous écrivez dans `ROSE_ADRESSE`.

Vous pouvez aussi ajouter un bouton « Se connecter avec Discord ». Sur la page **OAuth2** de l'application Discord, copiez le **Client Secret** dans `DISCORD_CLIENT_SECRET`, puis ajoutez dans **Redirects** l'adresse du tableau de bord suivie de `/retour`.

## Mettre Rose en route

Il faut [Node.js](https://nodejs.org) 22.18 ou plus récent, et la permission « Gérer le serveur » sur le serveur Discord.

1. Sur la [page des applications Discord](https://discord.com/developers/applications), créez une application nommée « Rose ». Ouvrez sa page **Bot**, cliquez sur **Reset Token** et copiez le jeton.
2. Installez Rose, puis collez le jeton dans le fichier `.env`, après `DISCORD_TOKEN=` :

   ```sh
   git clone https://github.com/Eldia-Community/rose.git
   cd rose
   npm install
   cp .env.exemple .env
   npm start
   ```

3. Rose affiche un lien d'invitation. Ouvrez-le, choisissez le serveur et validez sans rien décocher.
4. Sur le serveur, tapez `/modele installer`. Rose montre ce qu'elle va créer et attend votre accord.
5. Dans les paramètres du serveur, page Rôles, placez « Rose » au-dessus des rôles qu'elle doit donner et des personnes qu'elle doit modérer.
6. Donnez 🛠️ Admin ou 🛡️ Modérateur aux personnes de l'équipe.

Rose active seule les autorisations dont elle a besoin et met son logo en place.

Le jeton donne le contrôle de Rose : ne le publiez jamais, et n'utilisez pas celui du vrai serveur pour vos essais. Une seule Rose doit tourner à la fois avec un même jeton, sinon elle répond en double.

## La laisser allumée

Rose ne répond que si la machine qui la fait tourner est allumée. Elle se contente de 150 Mo de mémoire. Le port ne sert qu'au tableau de bord.

**Dans un conteneur**, chez un hébergeur ou sur un serveur :

```sh
docker build --tag rose .
docker run --detach --restart unless-stopped --env-file .env --volume rose:/app/donnees --publish 8770:8770 rose
```

Choisissez un hébergeur qui laisse un programme tourner sans arrêt, et qui lui donne un disque à monter sur `/app/donnees`. Beaucoup d'offres gratuites endorment le programme quand personne ne visite sa page : Rose disparaîtrait de Discord. Mettez l'adresse en `https`, car on gère le serveur depuis cette page.

**Sur un PC Linux**, [`rose.service`](rose.service) la lance à l'ouverture de la session et la relance après une coupure. Le fichier suppose que le projet est dans `~/Projets/rose`.

```sh
mkdir -p ~/.config/systemd/user
cp rose.service ~/.config/systemd/user/
systemctl --user enable --now rose
journalctl --user -u rose -f
```

## Gemini, et l'âge

Sans [clé Gemini](https://aistudio.google.com/apikey), Rose tient le serveur, connaît Eldia et échange quelques mots. Avec une clé dans `.env`, elle parle de tout. L'offre gratuite suffit : environ 1000 réponses par jour pour tout le serveur, 100 au plus par personne. Quand la limite est atteinte, Rose le dit et continue de gérer le serveur.

Gemini ne fait que parler : il ne peut ni donner un rôle, ni sanctionner, ni supprimer.

Avant d'ajouter une clé, lisez deux points des [conditions de Google](https://ai.google.dev/gemini-api/terms) :

- L'API est interdite dans un service que des moins de 18 ans vont probablement utiliser. Avant la première discussion libre d'une personne, Rose lui demande donc si elle a 18 ans ou plus. Les autres gardent toutes ses autres réponses. C'est une déclaration, pas une vérification : si le serveur s'adresse surtout à des mineurs, laissez la clé vide.
- Avec l'offre gratuite, Google peut relire les messages et s'en servir pour améliorer ses modèles. Avec une clé payante, non. Rose prévient les membres, n'envoie pas leur nom, et masque les e-mails, les numéros et les mots de passe qu'elle reconnaît. Quand on lui parle d'insultes, de harcèlement ou de menaces, rien ne part chez Google.

Créez la clé dans un projet Google à part : le quota gratuit est partagé entre toutes les clés d'un même projet.

## Ce qu'elle garde

Le dossier `donnees` contient :

- les avertissements, et les tickets ouverts ;
- les réglages, les commandes de l'équipe et les annonces programmées ;
- l'emplacement des rôles et des salons, et les droits à rendre aux salons fermés ;
- le nombre de messages par jour et par salon, d'arrivées et de départs, pendant 90 jours ;
- l'identifiant et le nom du compte GitHub de chaque personne qui a relié le sien ;
- la liste des personnes qui ont déclaré être majeures. Un « Non merci » n'est jamais écrit.

Quand une personne quitte le serveur, Rose oublie son compte GitHub et la retire de cette liste.

Pour changer de machine, copiez ce dossier. Sans lui, Rose retrouve seule ses rôles, ses salons et son message de règles, mais tout le reste est perdu.

Le texte des messages n'est jamais enregistré sur son disque. Pour suivre une discussion, Rose garde les dix derniers échanges en mémoire, une heure au plus. Si l'équipe l'active, et seulement dans ce cas, les messages supprimés ou modifiés sont recopiés dans le salon privé `journal` : prévenez alors les membres.

## Modifier Rose

| Fichier | Rôle |
| --- | --- |
| [`src/modele.ts`](src/modele.ts) | le plan du serveur : rôles, salons, règles et protections |
| [`src/paroles.ts`](src/paroles.ts) | ses petites phrases et ses blagues |
| [`src/ecoute.ts`](src/ecoute.ts) | reconnaître quand on lui parle, et de quoi |
| [`src/conversation.ts`](src/conversation.ts) | suivre une discussion et répondre |
| [`src/cerveau.ts`](src/cerveau.ts) | son caractère, et l'échange avec Gemini |
| [`src/commandes/`](src/commandes) | les commandes |
| [`src/liaison.ts`](src/liaison.ts) | relier un compte GitHub à un compte Discord |
| [`src/garde.ts`](src/garde.ts) | le spam, les comptes piratés et les raids |
| [`src/reglages.ts`](src/reglages.ts) | ce que l'équipe peut régler, et les valeurs d'origine |
| [`src/web/`](src/web) | le serveur du tableau de bord : l'entrée, les droits et les actions |
| [`web/`](web) | ses pages, en HTML, CSS et JavaScript, sans bibliothèque |

Après un changement du plan, relancez Rose et tapez `/modele installer` : elle ajoute ce qui manque. Un rôle ou un salon qui existe déjà sous le même nom, avec ou sans émoji, est repris tel quel. Elle ne modifie et ne supprime jamais ce qui existe déjà, sauf son propre message de règles, qu'elle remet à jour à chaque démarrage si son texte a changé.

Avant d'envoyer une modification :

```sh
npm test
npm run types
```

Les essais se font sur un faux Discord et un faux GitHub qui tournent en local : aucun jeton n'est nécessaire. Ajouter une blague ou une phrase que Rose ne comprend pas est une bonne première contribution. La marche à suivre est dans le [guide d'Eldia](https://github.com/Eldia-Community/.github/blob/main/CONTRIBUTING.md).

## Licence

Rose est publiée sous [licence MIT](LICENSE) : vous pouvez reprendre son code, même pour un autre serveur, en gardant la mention de son auteur. La police du tableau de bord, [Rubik](https://github.com/googlefonts/rubik), a sa propre [licence OFL](web/police/OFL.txt).
