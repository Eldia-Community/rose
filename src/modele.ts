/**
 * Le plan du serveur Eldia : rôles, salons, règles et protections.
 *
 * C'est le seul fichier à modifier pour changer ce que Rose installe.
 * Ensuite, relancez Rose puis tapez /modele installer : elle ajoute ce qui
 * manque et ne touche jamais à ce qui existe déjà.
 */
import { AutoModerationRuleTriggerType, PermissionFlagsBits as P } from 'discord.js';

export const ELDIA = {
  nom: 'Eldia Community',
  organisation: 'Eldia-Community',
  /** Le brun de la bannière Eldia. */
  couleur: 0x94694d,
  page: 'https://github.com/Eldia-Community',
  /** Le code de Rose. */
  code: 'https://github.com/Eldia-Community/rose',
  realisations: 'https://github.com/Eldia-Community/.github/blob/main/REALISATIONS.md',
  guide: 'https://github.com/Eldia-Community/.github/blob/main/CONTRIBUTING.md',
  conduite: 'https://github.com/Eldia-Community/.github/blob/main/CODE_OF_CONDUCT.md',
  idee: 'https://github.com/Eldia-Community/.github/issues/new?template=idee.yml',
} as const;

/* ------------------------------------------------------------------ Rôles */

/** Les menus de /roles : chacun y prend les rôles qu'il veut. */
export const MENUS = [
  { cle: 'domaines', titre: 'Vos domaines' },
  { cle: 'langages', titre: 'Vos langages' },
] as const;

export type CleMenu = (typeof MENUS)[number]['cle'];

export interface RolePlan {
  cle: string;
  nom: string;
  /** Sans couleur, le nom du membre garde celle d'un autre de ses rôles. */
  couleur?: number;
  /** Affiché à part dans la liste des membres. */
  separe?: boolean;
  /** Droits sur tout le serveur. Vide : le rôle n'en donne aucun. */
  permissions?: readonly bigint[];
  /** Le menu de /roles où chacun peut prendre ce rôle lui-même. */
  menu?: CleMenu;
  /** Une ligne sous son nom, dans ce menu. */
  detail?: string;
}

const MODERER = [
  P.KickMembers,
  P.ModerateMembers,
  P.ManageMessages,
  P.ManageThreads,
  P.ViewAuditLog,
] as const;

/**
 * Du plus haut au plus bas : Discord garde cet ordre à la création. Un rôle déjà
 * présent sous ce nom, avec ou sans émoji, est repris tel quel.
 */
export const ROLES = [
  {
    cle: 'responsable',
    nom: '🛠️ Admin',
    couleur: 0xa84300,
    separe: true,
    permissions: [...MODERER, P.BanMembers, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.MentionEveryone],
  },
  { cle: 'moderation', nom: '🛡️ Modérateur', couleur: 0xe74c3c, separe: true, permissions: MODERER },
  { cle: 'membre', nom: 'Membre', couleur: 0xe3cdb8, separe: true },

  { cle: 'frontend', nom: '🎨 Frontend', menu: 'domaines', detail: 'Les pages et ce que l’on voit' },
  { cle: 'backend', nom: '⚙️ Backend', menu: 'domaines', detail: 'Serveurs, API et bases de données' },
  { cle: 'fullstack', nom: '🌐 Fullstack', menu: 'domaines', detail: 'Les deux à la fois' },
  { cle: 'mobile', nom: '📱 Mobile', menu: 'domaines', detail: 'Applications Android et iOS' },
  { cle: 'jeux', nom: '🎮 Jeux vidéo', menu: 'domaines', detail: 'Création de jeux' },
  { cle: 'linux', nom: '🐧 Linux', menu: 'domaines', detail: 'Bureau et logiciels libres' },
  { cle: 'design', nom: '🖌️ Design', menu: 'domaines', detail: 'Interfaces, logos et images' },

  { cle: 'javascript', nom: 'JavaScript/TS', menu: 'langages' },
  { cle: 'python', nom: 'Python', menu: 'langages' },
  { cle: 'c', nom: 'C/C++', menu: 'langages' },
  { cle: 'php', nom: 'PHP', menu: 'langages' },
  { cle: 'html', nom: 'HTML/CSS', menu: 'langages' },
  { cle: 'go', nom: 'Go', menu: 'langages' },
] as const satisfies readonly RolePlan[];

/* ----------------------------------------------------------------- Salons */

/** Qui voit la catégorie : tout le monde, les membres, ou l'équipe seule. */
export type Visible = 'tous' | 'membres' | 'equipe';

export interface SalonPlan {
  cle: string;
  nom: string;
  sujet?: string;
  vocal?: true;
  /**
   * Qui peut écrire. Par défaut, tous ceux qui voient le salon.
   * 'equipe' : l'équipe et Rose. 'fils' : pareil, mais chacun répond dans les fils.
   */
  ecriture?: 'equipe' | 'fils';
}

export interface CategoriePlan {
  cle: string;
  nom: string;
  visible: Visible;
  salons: readonly SalonPlan[];
}

export const CATEGORIES = [
  {
    cle: 'accueil',
    nom: 'Accueil',
    visible: 'tous',
    salons: [
      {
        cle: 'regles',
        nom: 'règles',
        sujet: "Le code de conduite d'Eldia. Acceptez-le pour ouvrir les autres salons.",
        ecriture: 'equipe',
      },
      {
        cle: 'annonces',
        nom: 'annonces',
        sujet: 'Les nouvelles de la communauté et de ses projets.',
        ecriture: 'equipe',
      },
      { cle: 'arrivees', nom: 'arrivées', sujet: 'Les personnes qui rejoignent Eldia.', ecriture: 'equipe' },
    ],
  },
  {
    cle: 'communaute',
    nom: 'Communauté',
    visible: 'membres',
    salons: [
      { cle: 'general', nom: 'général', sujet: 'Faire connaissance et parler de tout.' },
      {
        cle: 'entraide',
        nom: 'entraide',
        sujet: "Un blocage ? Collez le message d'erreur et dites ce que vous avez déjà essayé.",
      },
    ],
  },
  {
    cle: 'projets',
    nom: 'Projets',
    visible: 'membres',
    salons: [
      {
        cle: 'realisations',
        nom: 'réalisations',
        sujet: 'Les projets des membres. Présentez le vôtre avec /projet, discutez dans les fils.',
        ecriture: 'fils',
      },
      {
        cle: 'idees',
        nom: 'idées',
        sujet: 'Un problème du quotidien en RDC qu’un logiciel peut régler ? Décrivez-le ici.',
      },
      {
        cle: 'contributions',
        nom: 'contributions',
        sujet: 'Le code ouvert d’Eldia : pull requests à relire, bugs à corriger, tests à faire.',
      },
    ],
  },
  {
    cle: 'vocal',
    nom: 'Vocal',
    visible: 'membres',
    salons: [
      { cle: 'discussion', nom: 'Discussion', vocal: true },
      { cle: 'atelier', nom: 'Atelier', vocal: true },
    ],
  },
  {
    cle: 'equipe',
    nom: 'Équipe',
    visible: 'equipe',
    salons: [
      { cle: 'moderation', nom: 'modération', sujet: 'Les signalements et les décisions de l’équipe.' },
      { cle: 'journal', nom: 'journal', sujet: 'Ce que Rose a fait, pour qui et pourquoi.', ecriture: 'equipe' },
    ],
  },
] as const satisfies readonly CategoriePlan[];

export type CleRole = (typeof ROLES)[number]['cle'];
export type CleCategorie = (typeof CATEGORIES)[number]['cle'];
export type CleSalon = (typeof CATEGORIES)[number]['salons'][number]['cle'];

/* ----------------------------------------------------------------- Règles */

/** Repris du code de conduite publié sur GitHub. */
export const REGLES = {
  titre: 'Code de conduite',
  intro: 'Eldia réunit des personnes de niveaux, de villes et de parcours différents. Ces règles valent partout où la communauté échange.',
  parties: [
    {
      titre: 'Ce qui est attendu de chacun',
      lignes: [
        'Parler aux autres avec respect, surtout en cas de désaccord.',
        'Critiquer le code, jamais la personne.',
        'Laisser chacun poser ses questions, même les plus simples.',
        "Citer l'auteur d'un code, d'une image ou d'une idée que l'on reprend.",
      ],
    },
    {
      titre: 'Ce qui est refusé',
      lignes: [
        'Les insultes, le harcèlement et les avances non désirées.',
        "Les attaques contre l'origine, la langue, la religion, le genre, l'orientation sexuelle, le handicap ou l'apparence.",
        "La publication d'informations privées sans l'accord de la personne.",
        'Les arnaques, le spam et les logiciels malveillants.',
      ],
    },
    {
      titre: 'En cas de problème',
      lignes: [
        "Sur le message concerné : clic droit ou appui long, **Applications**, **Signaler à l'équipe**. Vous pouvez aussi écrire à un responsable en privé.",
      ],
    },
  ],
} as const;

/* ------------------------------------------------------------ Protections */

export interface ProtectionPlan {
  nom: string;
  type: AutoModerationRuleTriggerType.Spam | AutoModerationRuleTriggerType.MentionSpam;
  /** Nombre de mentions autorisées dans un message. */
  mentions?: number;
  /** Montré à la personne dont le message est bloqué (150 caractères au plus). */
  message: string;
}

/** Des règles AutoMod de Discord : elles protègent le serveur même si Rose est éteinte. */
export const PROTECTIONS: readonly ProtectionPlan[] = [
  {
    nom: 'Eldia : spam',
    type: AutoModerationRuleTriggerType.Spam,
    message: "Ce message ressemble à du spam, il n'a pas été envoyé. Si c'est une erreur, prévenez l'équipe.",
  },
  {
    nom: 'Eldia : trop de mentions',
    type: AutoModerationRuleTriggerType.MentionSpam,
    mentions: 6,
    message: "Ce message mentionne trop de personnes à la fois, il n'a pas été envoyé.",
  },
];

/* ---------------------------------------------------- Permissions de Rose */

/**
 * Ce que Rose demande à son arrivée. Discord n'autorise un bot à donner ou à
 * retirer un droit que s'il l'a lui-même : les droits de l'équipe en font partie.
 */
export const PERMISSIONS_ROSE: readonly bigint[] = [
  ...new Set<bigint>([
    P.ViewChannel,
    P.SendMessages,
    P.SendMessagesInThreads,
    P.CreatePublicThreads,
    P.CreatePrivateThreads,
    P.EmbedLinks,
    P.AttachFiles,
    P.ReadMessageHistory,
    ...ROLES.flatMap((role: RolePlan) => role.permissions ?? []),
  ]),
];
