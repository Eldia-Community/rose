/**
 * Ce que l'équipe règle depuis le tableau de bord. Une valeur absente ou
 * impossible reprend celle d'origine : un réglage abîmé n'arrête pas Rose.
 */
type Lire<T> = (valeur: unknown) => T;

const choix =
  (defaut: boolean): Lire<boolean> =>
  (v) =>
    typeof v === 'boolean' ? v : defaut;

const nombre =
  (min: number, max: number, defaut: number): Lire<number> =>
  (v) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : defaut;

const texte =
  (max: number, defaut: string): Lire<string> =>
  (v) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : defaut;

/** Des identifiants Discord, sans doublon. */
const identifiants =
  (max: number): Lire<string[]> =>
  (v) =>
    Array.isArray(v) ? [...new Set(v.filter((id) => typeof id === 'string' && /^\d{15,21}$/.test(id)))].slice(0, max) : [];

const objet =
  <C extends Record<string, Lire<unknown>>>(champs: C): Lire<{ [K in keyof C]: ReturnType<C[K]> }> =>
  (v) => {
    const source = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(champs).map(([cle, lire]) => [cle, lire(source[cle])])) as {
      [K in keyof C]: ReturnType<C[K]>;
    };
  };

const UN_JOUR = 24 * 60;

export const lireReglages = objet({
  accueil: objet({
    public: choix(true),
    message: texte(
      1000,
      "Bienvenue {membre} ! Lisez {regles} et acceptez le code de conduite : les autres salons s'ouvriront.",
    ),
    prive: choix(true),
    messagePrive: texte(
      1500,
      [
        "Bienvenue chez {serveur}, {membre} ! C'est moi, Rose, le bot du serveur.",
        '',
        'Pour bien commencer :',
        '- dites bonjour dans {general} ;',
        '- un blocage dans votre code ? Il y a du monde dans {entraide} ;',
        '- montrez ce que vous construisez avec `/projet`, dans un salon du serveur.',
        '',
        'Et pour causer, répondez-moi ici : pas besoin de dire mon nom.',
      ].join('\n'),
    ),
  }),
  /** Trop de messages d'un coup. */
  rafale: objet({
    actif: choix(true),
    messages: nombre(4, 30, 7),
    secondes: nombre(2, 60, 7),
    minutes: nombre(1, 7 * UN_JOUR, 10),
  }),
  /** Le même message dans plusieurs salons : souvent un compte piraté. */
  copies: objet({ actif: choix(true), salons: nombre(2, 10, 3), minutes: nombre(1, 7 * UN_JOUR, 60) }),
  /** Trop d'arrivées d'un coup. Discord n'accepte pas une pause de plus de 24 heures. */
  raid: objet({
    actif: choix(true),
    arrivees: nombre(4, 100, 10),
    secondes: nombre(10, 600, 60),
    minutes: nombre(5, UN_JOUR, 60),
  }),
  /** Un compte Discord créé il y a peu : noté, jamais sanctionné. */
  comptes: objet({ actif: choix(true), jours: nombre(1, 90, 7) }),
  /** Ce que Rose fait seule quand les avertissements s'accumulent. */
  sourdine: objet({ actif: choix(true), avertissements: nombre(2, 20, 3), heures: nombre(1, 28 * 24, 24) }),
  expulsion: objet({ actif: choix(false), avertissements: nombre(2, 20, 5) }),
  journal: objet({ equipe: choix(true), messages: choix(false) }),
  github: objet({ actif: choix(false) }),
  /** Sans salon choisi, Rose cause partout. */
  causer: objet({ actif: choix(true), salons: identifiants(50) }),
});

export type Reglages = ReturnType<typeof lireReglages>;

/** Remplace {membre}, {serveur}… par leur valeur. Un mot inconnu reste tel quel. */
export function completer(modele: string, valeurs: Readonly<Record<string, string>>): string {
  return modele.replace(/\{(\w+)\}/g, (tel, nom: string) => (Object.hasOwn(valeurs, nom) ? valeurs[nom]! : tel));
}
