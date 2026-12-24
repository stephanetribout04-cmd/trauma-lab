# TRAUMA//LAB

Bac à sable médical et ragdoll 3D — fiction interactive réservée aux adultes (18+).

## Jouer

**En ligne, sur téléphone ou ordinateur : <https://stephanetribout04-cmd.github.io/trauma-lab/>**

## Commandes tactiles

- **1 doigt sur le sujet** : utiliser l'arme sélectionnée.
- **Glisser 1 doigt** : tourner la caméra. **Pincer** : zoomer.
- **Rail de droite** : main / grappin, batte, masse, couteau, hache, pistolet 9 mm, fusil à pompe.
- **SCANNER** : vue X-ray, squelette, artères et télémétrie.
- **SOIGNER / RESET** : réinitialiser le sujet.
- **PAUSE** : pause et mises à jour.

## Développement

```bash
npm ci
npm run dev      # serveur local sur http://localhost:3000
npm run build    # vérification TypeScript + build dans dist/
```

Le site est reconstruit et publié sur GitHub Pages à chaque envoi sur `main` (workflow `.github/workflows/deploy.yml`).
