<p align="center">
  <img src="images/rose.svg" width="128" alt="Le logo de Rose : l'emblème d'Eldia, où une rose remplace le E">
</p>

<h1 align="center">Rose</h1>

<p align="center">
  Le bot Discord d'<a href="https://github.com/Eldia-Community">Eldia Community</a>.<br>
  Elle accueille les nouveaux, présente les projets, aide l'équipe à modérer et cause avec tout le monde.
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
| | `/aide` | Voir ce que Rose sait faire |
| | « Signaler à l'équipe » | Clic droit ou appui long sur un message, puis Applications |
| Modérateurs | `/avertir`, `/avertissements` | Donner, voir ou retirer un avertissement |
| | `/sourdine` | Empêcher un membre d'écrire, de 10 minutes à 1 semaine |
| | `/expulser` | Faire sortir un membre, qui pourra revenir |
| | `/nettoyer` | Supprimer les derniers messages d'un salon |
| Admins | `/bannir`, `/debannir` | Empêcher une personne de revenir, ou lever l'interdiction |
| | `/annonce` | Publier une annonce, avec ou sans notification |
| | `/modele installer` | Créer les rôles et les salons qui manquent |
| | `/modele lien` | Obtenir un lien qui crée un serveur identique |

Un nouveau membre ne voit que l'accueil. Quand il accepte le code de conduite, les autres salons s'ouvrent et Rose lui envoie un message de bienvenue en privé. Ce message est annoncé au-dessus du bouton « J'accepte », car Discord interdit aux bots d'écrire à quelqu'un sans son accord.

<p align="center">
  <img src="images/accueil.png" width="420" alt="Le message de Rose dans le salon des règles : le code de conduite, puis le bouton J'accepte">
</p>

Chaque décision de l'équipe est notée dans le salon privé `journal`, avec son auteur et sa raison. Le spam et les mentions en masse sont bloqués par Discord lui-même, même quand Rose est éteinte.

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

Rose ne répond que si la machine qui la fait tourner est allumée. Elle se contente de 100 Mo de mémoire et n'a besoin d'aucun port ouvert.

**Dans un conteneur**, chez un hébergeur ou sur un serveur :

```sh
docker build --tag rose .
docker run --detach --restart unless-stopped --env-file .env --volume rose:/app/donnees rose
```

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

Le dossier `donnees` contient les avertissements, l'emplacement des rôles et des salons, et la liste des personnes qui ont déclaré être majeures. Une personne qui quitte le serveur est retirée de cette liste, et un « Non merci » n'est jamais écrit.

Pour changer de machine, copiez ce dossier. Sans lui, Rose retrouve seule ses rôles, ses salons et son message de règles, mais les avertissements sont perdus et elle redemande l'âge.

Les messages ne sont jamais enregistrés. Pour suivre une discussion, Rose garde les dix derniers échanges en mémoire, une heure au plus.

## Modifier Rose

| Fichier | Rôle |
| --- | --- |
| [`src/modele.ts`](src/modele.ts) | le plan du serveur : rôles, salons, règles et protections |
| [`src/paroles.ts`](src/paroles.ts) | ses petites phrases et ses blagues |
| [`src/ecoute.ts`](src/ecoute.ts) | reconnaître quand on lui parle, et de quoi |
| [`src/conversation.ts`](src/conversation.ts) | suivre une discussion et répondre |
| [`src/cerveau.ts`](src/cerveau.ts) | son caractère, et l'échange avec Gemini |
| [`src/commandes/`](src/commandes) | les commandes |

Après un changement du plan, relancez Rose et tapez `/modele installer` : elle ajoute ce qui manque. Un rôle ou un salon qui existe déjà sous le même nom, avec ou sans émoji, est repris tel quel. Elle ne modifie et ne supprime jamais ce qui existe déjà, sauf son propre message de règles, qu'elle remet à jour à chaque démarrage si son texte a changé.

Avant d'envoyer une modification :

```sh
npm test
npm run types
```

Les essais se font sur un faux Discord qui tourne en local : aucun jeton n'est nécessaire. Ajouter une blague ou une phrase que Rose ne comprend pas est une bonne première contribution. La marche à suivre est dans le [guide d'Eldia](https://github.com/Eldia-Community/.github/blob/main/CONTRIBUTING.md).

## Licence

Rose est publiée sous [licence MIT](LICENSE) : vous pouvez reprendre son code, même pour un autre serveur, en gardant la mention de son auteur.
