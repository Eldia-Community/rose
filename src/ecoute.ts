/** Reconnaître quand on parle à Rose, et de quoi. Rien ne sort d'ici : ce sont de simples comparaisons de mots. */

/** Les sujets d'Eldia, qui ont une réponse exacte. */
export type Info = 'signaler' | 'regles' | 'roles' | 'contribuer' | 'idee' | 'github' | 'projets' | 'qui' | 'aide';
/** Les petites phrases de tous les jours. */
export type Causerie =
  | 'chut'
  | 'blague'
  | 'robot'
  | 'amour'
  | 'reproche'
  | 'compliment'
  | 'ennui'
  | 'cava'
  | 'aurevoir'
  | 'merci'
  | 'salut';
export type Sujet = Info | Causerie;

export interface Compris {
  sujet: Sujet | 'inconnu';
  /** Le message ne dit rien d'autre : une réponse toute prête suffit. */
  seul: boolean;
}

/* ------------------------------------------------------------- Vocabulaire */

// Tout est écrit sans accents, sans apostrophes et sans traits d'union : le texte est simplifié avant.

const SALUTATIONS = 'salut|slt|bonjour|bjr|bonsoir|bsr|coucou|cc|hello|hey|hi|yo|wesh|mbote|jambo|habari';

const INFOS: readonly (readonly [Info, string])[] = [
  // « Signaler un bug » parle de code, pas d'une personne.
  [
    'signaler',
    'signal(?:e|er|ez|es|ee|ement|ements)(?!(?: \\w+){0,2} (?:bugs?|beugs?|erreurs?|issues?|failles?|plantages?))|insult\\w*|harcel\\w*|menac\\w*',
  ],
  ['regles', 'regles?|reglement|code de conduite'],
  ['roles', 'roles?|domaines?'],
  ['contribuer', 'contribu\\w*|participer|participe|pull requests?'],
  ['idee', 'idees?|proposer|besoin'],
  // « Relier mon GitHub », « le GitHub de Bora ». Le mot seul, ou celui d'Eldia, parle des projets.
  [
    'github',
    '(?:(?:de|re)?li(?:e|er|ez)|connect\\w*|associ\\w*)(?: \\w+){0,3} github|(?:mon|son|compte|profil)(?: \\w+)? github|github (?:d|de) (?!(?:l|la|notre|eldia|rose)\\b)\\w+',
  ],
  ['projets', 'projets?|realisations?|github|depots?'],
  ['qui', 'qui es tu|qui etes vous|t es qui|tu es qui|vous etes qui|presente toi|presentez vous'],
  ['aide', 'aide\\w*|help|commandes?|(?:sais tu|tu sais|savez vous|vous savez) faire'],
];

const TU_ES = '(?:tu es|t es|vous etes|es tu|etes vous)';
const CAUSERIES: readonly (readonly [Causerie, string])[] = [
  ['chut', 'chut|tais toi|taisez vous|silence|stop|arrete|arretez|laisse nous|laissez nous'],
  ['blague', 'blagues?|(?:fais|faites) (?:moi|nous) rire'],
  [
    'robot',
    `${TU_ES} (?:un|une)? ?(?:vraie? )?(?:robot|bot|ia|humaine?|personne|fille|femme|machine)|qui (?:t|vous) a (?:cree|fait|code|programme|developpe|invente)\\w*`,
  ],
  ['amour', 'je (?:t|vous) (?:aime|adore|kiffe)|(?:epouse|embrasse) moi|veux tu m epouser'],
  ['reproche', `${TU_ES} (?:trop |vraiment )?(?:nulle?|bete|idiote?|stupide|lente|inutile)|(?:tu|vous) (?:ne )?(?:sers|servez) a rien`],
  [
    'compliment',
    `bravo|felicitations|bien joue|bon travail|gg|${TU_ES} (?:trop |tres |vraiment |la )?(?:belle|forte|geniale|cool|top|drole|gentille|intelligente|meilleure|super)`,
  ],
  ['ennui', 'je m (?:ennuie|emmerde)|on s (?:ennuie|emmerde)'],
  [
    'cava',
    'ca va|cv|ca dit quoi|ca roule|la forme|quoi de neuf|(?:tu vas|vous allez) bien|comment (?:vas tu|tu vas|allez vous|vous allez)|et (?:toi|vous)|how are you|sango nini|habari (?:gani|yako)|t es la|tu es la|vous etes la|tu dors|vous dormez',
  ],
  ['aurevoir', 'au revoir|a plus|a demain|a bientot|a tout a l heure|bonne (?:nuit|journee|soiree)|bye|ciao|tchao|kwaheri|good night'],
  ['merci', 'merci|thanks|thank you|thx|asante|matondo|melesi'],
  ['salut', SALUTATIONS],
];

const motif = (mots: string, options = '') => new RegExp(`\\b(?:${mots})\\b`, options);
const SUJETS = [...INFOS, ...CAUSERIES].map(([cle, mots]) => [cle, motif(mots)] as const);
const CLES_INFO: readonly Sujet[] = INFOS.map(([cle]) => cle);
const TOUS = motif([...INFOS, ...CAUSERIES].map(([, mots]) => mots).join('|'), 'g');

/** Les mots qui n'ajoutent rien : « montre-moi les projets, s'il te plaît » ne parle que des projets. */
const VIDES = new Set(
  (
    'rose moi toi vous nous tu te t je j on il elle le la les l un une des de du d au aux a ai as es est et ou c ce ca cet cette ces ' +
    'qu que qui quoi quel quelle quels quelles comment sont sur pour par en y dans mon ma mes ton ta tes votre vos notre nos s se ' +
    'plait stp svp please voir montre montrez donne donnez dis dites affiche affichez explique expliquez raconte racontez parle parlez ' +
    'veux voudrais peux peut pouvez voulez aimerais faire fais faites avoir connaitre savoir sais liste tous tout toutes eldia serveur ' +
    'discord communaute ici alors donc bien oui non oh ah eh he euh bon ok encore aussi juste peu petit petite aujourd hui matin soir ' +
    'beaucoup vraiment trop tres si mdr lol hein chere gens monde autre'
  ).split(' '),
);

/** Ces mots, juste avant ou juste après « rose », parlent de la couleur ou de la fleur. */
const TEINTES =
  'pale|vif|vive|clair|claire|fonce|foncee|bonbon|fluo|pastel|poudre|fuchsia|fushia|gold|saumon|framboise|magenta|neon|sombre|flashy|corail|uni|dore|gris|bleu|rouge|vert|jaune|noir|blanc|violet|orange|marron|beige';
const COULEUR = motif(`${TEINTES}|couleurs?|teintes?`);

/** Après « Rose » sans virgule : la couleur, ou Rose dont on parle à quelqu'un d'autre. */
const PAS_A_ELLE = new RegExp(
  `^(?:${TEINTES}|` +
    'et(?! (?:toi|vous|alors|si|sinon)\\b)|ou(?! (?:est|sont|es|en|puis|je|on|tu|vous|se|trouver)\\b)|pour(?! (?:toi|vous|moi|quoi)\\b)|' +
    'en(?! (?:vrai|fait|tout)\\b)|de(?! quoi\\b)|d(?! (?:ou|accord|apres)\\b)|a(?! (?:demain|plus|bientot|quoi|l aide|ton|votre)\\b)|' +
    'est(?! ce\\b)|des|du|au|aux|avec|sur|sans|comme|dans|plus|moins|trop|tres|aussi|partout|etait|sera|serait|n|ne|m a|l a|s est|nous a|' +
    'va|fait|repond|marche|fonctionne|bug\\w*|beug\\w*|dort|sait|peut|veut|doit|dit|semble)\\b',
);

/** Juste avant « rose » à la fin d'une phrase : « le bouton en rose ? » */
const AVANT_LA_COULEUR = new RegExp(
  `\\b(?:${TEINTES}|en|le|(?<!\\b(?:es|etes) )la|les|l|du|de|des|d|un|une|au|et|ou|ni|plus|moins|tres|trop|assez|couleur|bouton|fond|texte|theme|logo|petite|jolie|belle|ma|ta|sa|cette|ce|est|etait|sera|mis|mets|mettre)$`,
);

/** Les mots qui montrent qu'on s'adresse à quelqu'un. */
const ADRESSE = motif('tu|te|t|toi|ton|ta|tes|vous|votre|vos|you|your');
const INTERPELLE = `${SALUTATIONS}|merci|bravo|bonne (?:nuit|journee|soiree)|au revoir|a plus|a demain|a bientot|bye|ciao|dis|dites|ecoute|ecoutez|eh|he|hep|ok|pardon|desolee?|felicitations|gg|chut|stop|tais toi|taisez vous|ca va|comment ca va|thanks|thank you`;
const SALUE = new RegExp(`^((?:${INTERPELLE})(?: (?:moi|nous|beaucoup|bien|a toi|a vous|ma|chere|la))*)[ ,!]+rose\\b(.*)$`);

/* -------------------------------------------------------------- Comprendre */

export function simplifier(texte: string): string {
  return texte
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/<a?:\w+:\d+>/g, ' ')
    .replace(/<[@#][!&]?\d+>/g, ' ')
    .replace(/['’\-_*`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Dit de quoi on parle à Rose, ou null si le message ne s'adresse pas à elle.
 * « rose » est aussi une couleur et une fleur : « le bouton rose » ne l'appelle
 * pas. `adressee` : on sait déjà que le message est pour elle (mention, réponse,
 * conversation privée).
 */
export function comprendre(message: string, adressee = false): Compris | null {
  const texte = simplifier(message);
  const propos = adressee ? texte : sansSonNom(texte, message);
  return propos === null ? null : lire(propos);
}

/** Le message sans le nom de Rose, ou null s'il ne l'appelle pas. */
function sansSonNom(texte: string, original: string): string | null {
  // « Salut Rose », « Merci beaucoup Rose, et les projets ? »
  const salue = SALUE.exec(texte);
  if (salue) return new RegExp(`^ (?:${TEINTES})\\b`).test(salue[2]!) ? null : `${salue[1]} ${salue[2]}`;

  const debut = /^rose\b(.*)$/.exec(texte);
  if (debut) {
    const suite = debut[1]!;
    const coupe = !suite || /^ ?[,.:;!?…]/.test(suite);
    return coupe || !PAS_A_ELLE.test(suite.trim()) ? suite : null;
  }

  // « Ça va Rose ? », « C'est quoi les règles, Rose ? »
  const fin = /^(.+?)( ?[,.:;!?…])? ?\brose ?[.!?…)]*$/.exec(texte);
  if (!fin) return null;
  const avant = fin[1]!;
  if (AVANT_LA_COULEUR.test(avant) || COULEUR.test(avant)) return null;
  const nommee = /\S\s+Rose\b/.test(original);
  return fin[2]?.includes(',') || nommee || ADRESSE.test(avant) || lire(avant).seul ? avant : null;
}

function lire(propos: string): Compris {
  const trouve = SUJETS.find(([, mots]) => mots.test(propos))?.[0];
  const reste = propos
    .replace(TOUS, ' ')
    .split(/[^a-z0-9]+/)
    .some((mot) => mot && !VIDES.has(mot));
  // « Rose ? » : on l'appelle, sans rien dire de plus.
  if (!trouve) return /[a-z0-9]/.test(propos) ? { sujet: 'inconnu', seul: false } : { sujet: 'salut', seul: true };
  // « Ça va pas, mon code plante » n'est pas un « ça va ? ».
  return reste && !estInfo(trouve) ? { sujet: 'inconnu', seul: false } : { sujet: trouve, seul: !reste };
}

export function estInfo(sujet: Sujet): sujet is Info {
  return CLES_INFO.includes(sujet);
}

/* ------------------------------------------ La suite d'une discussion */

const ACQUIESCE =
  /^(?:ok|okay|oki|dac|d accord|ah (?:ok|d accord|bon)|ah|oh|h?mm+|mdr+|ptdr+|lol+|xd+|(?:ha)+h?|(?:hi)+|(?:he)+|cool|super|nickel|parfait|top|genial|je vois|ca marche|vu|tres bien|entendu|compris|c est note)[ .!…]*$/;

/** « ok », « mdr » : personne n'attend de réponse à ça. */
export function acquiesce(message: string): boolean {
  return ACQUIESCE.test(simplifier(message));
}

/** Un message qui n'a rien à dire à Rose : un lien, un émoji, une commande pour un autre bot (« !rank », « m!play »). */
export function sansParole(message: string): boolean {
  return /^[a-z]{0,2}[!?$%&+;./]\w/i.test(message.trim()) || !/[\p{L}\p{N}?]/u.test(simplifier(message.replace(/https?:\S+/g, ' ')));
}
