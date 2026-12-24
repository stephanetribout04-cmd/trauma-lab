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
 */
export interface PatchNote {
  version: string;
  date: string;
  codename: string;
  current?: boolean;
  changes: string[];
}

export const CURRENT_VERSION = '1.2.0';

export const PATCH_NOTES: PatchNote[] = [
  {
    version: '1.2.0',
    date: '24 DÉC. 2026',
    codename: 'PROTOCOLE X-RAY',
    current: true,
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
