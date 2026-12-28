/**
 * ─────────────────────────────────────────────────────────────────────────────
 *  JOURNAL DES MISES À JOUR — MODIFIEZ VOS PATCHS ICI
 * ─────────────────────────────────────────────────────────────────────────────
 *  Pour ajouter une mise à jour :
 *   1. Ajoutez un nouvel objet EN HAUT de PATCH_NOTES.
 *   2. Mettez `current: true` sur cette nouvelle entrée (et retirez-le des autres).
 *   3. Mettez à jour CURRENT_VERSION avec le même numéro (sans le « v »).
 *  Le menu, le badge « Nouveau », la vérification de version et la fenêtre
 *  Changelog (menu + pause) se mettent à jour automatiquement.
 *
 *  CURRENT_VERSION est aussi publié dans version.json au moment du build :
 *  une page déjà ouverte compare ce fichier à sa propre version et prévient
 *  dès qu'une version plus récente est en ligne.
 */
export interface PatchNote {
  version: string;
  date: string;
  codename: string;
  current?: boolean;
  changes: string[];
}

export const CURRENT_VERSION = '1.5.0';

export const PATCH_NOTES: PatchNote[] = [
  {
    version: '1.5.0',
    date: '28 DÉC. 2026',
    codename: 'BLOC CINÉ',
    current: true,
    changes: [
      'Nouveau rendu cinéma : occlusion ambiante dans les creux, ombres douces et étalonnage des couleurs avec grain film.',
      'Le sol et le plateau de la baie 03 deviennent réfléchissants : reflet planaire du sujet, des néons et du bloc, avec flaques et flou par rugosité.',
      'Ciel HDRI procédural d’orage visible par une verrière ouverte dans le plafond : lune, nuages, éclairs lointains et clair de lune.',
      'Textures de béton enrichies par bruit procédural : carte de relief, rugosité et occlusion ambiante générées sur le sol et les murs.',
      'Translucidité : poche de perfusion, fioles en verre coloré et peau du sujet avec rétro-diffusion lumineuse.',
      'Lumière volumétrique : faisceaux poussiéreux sous la lampe chirurgicale et rayon de lune traversant la verrière.',
    ],
  },
  {
    version: '1.4.0',
    date: '25 DÉC. 2026',
    codename: 'SANG-FROID',
    changes: [
      'Le grappin ne couche plus le sujet vivant : il est tiré, résiste et ne chute que si vous le secouez fort.',
      'Chute moins facile : il faut plusieurs coups appuyés, une masse ou un fusil à bout portant pour le déséquilibrer.',
      'Une fracture du genou ou du pied ne le fait plus tomber : il boite et se tient la jambe blessée.',
      'Il ne s’évanouit plus qu’après une perte de sang plus importante (55 % du volume sanguin).',
    ],
  },
  {
    version: '1.3.0',
    date: '24 DÉC. 2026',
    codename: 'RÉACTION VIVANTE',
    changes: [
      'Le sujet ne s’effondre plus au premier coup : il reste debout, se tient la zone blessée et vacille à chaque impact.',
      'Nouvelle jauge d’équilibre : il ne chute que lorsque les coups s’accumulent, qu’un os porteur casse ou qu’il perd trop de sang.',
      'Une fois au sol, un sujet encore vivant se recroqueville sur sa blessure ; la mort le relâche complètement.',
      'Vérification de version réelle : le jeu lit la version en ligne et propose « METTRE À JOUR » dès qu’une nouvelle version est publiée.'
    ],
  },
  {
    version: '1.2.0',
    date: '24 DÉC. 2026',
    codename: 'PROTOCOLE X-RAY',
    changes: [
      'Ajout du Mini-Scanner Militaire X-Ray : bas du corps, squelette complet et artères, avec zoom libre sur chaque zone.',
      'Correction du bug de sang sur le sol : les flaques persistent, s’étendent et se nettoient correctement.',
      'Nouveau HUD de télémétrie : BPM en temps réel, volume sanguin, schéma anatomique et liste des blessures actives.',
    ],
  },
  {
    version: '1.1.0',
    date: '12 NOV. 2026',
    codename: 'ARSENAL TRAUMATIQUE',
    changes: [
      'Ajout de l’arsenal d’armes : Batte, Couteau, Pistolet 9mm, Fusil à pompe, Masse lourde et Hache.',
      'Système de fractures ouvertes : l’os traverse la peau, saigne et désolidarise l’articulation.',
      'Grappin tactile : attrapez, soulevez, secouez et projetez les membres contre les murs.',
      'Projections de sang directionnelles, traînées corporelles et ecchymoses avec gonflement.',
    ],
  },
  {
    version: '1.0.0',
    date: '28 OCT. 2026',
    codename: 'PREMIER CONTACT',
    changes: [
      'Lancement du moteur Ragdoll 3D réaliste : 19 membres, 22 os, 18 articulations motorisées.',
      'Ouverture de la salle d’essai BAY 03 : béton, néons, lampe chirurgicale et sujet 07.',
      'Physique des chocs, chutes et craquements d’os procéduraux.',
    ],
  },
];

export const LATEST_PATCH = PATCH_NOTES.find((p) => p.current) ?? PATCH_NOTES[0];
