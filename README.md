# Outil d'Audit Comptable FEC

Application Next.js pour l'analyse automatisée de fichiers d'écritures comptables au format FEC (Fichier des Écritures Comptables).

## Fonctionnalités

### 1. **Structure du fichier FEC**
- Format CSV avec séparateur `;`
- Dates au format AAAAMMJJ (ex: 20231231)
- 18 colonnes obligatoires : JournalCode, JournalLib, EcritureNum, EcritureDate, CompteNum, CompteLib, CompAuxNum, CompAuxLib, PieceRef, PieceDate, EcritureLib, Debit, Credit, EcritureLet, DateLet, ValidDate, Montantdevise, Idevise

### 2. **Chargement et prévisualisation**
- Import de fichiers CSV en local (aucune donnée envoyée au serveur)
- Prévisualisation des 20 premières lignes
- Chargement dans une base SQLite locale (sql.js)

### 3. **Audit automatisé**
- **200 contrôles SQL différents** pour détecter :
  - Erreurs de cohérence comptable (écritures non équilibrées, montants négatifs)
  - Anomalies de dates (dates futures, week-end, antériorités)
  - Problèmes de comptes (comptes vides, incohérences)
  - Montants suspects (trop élevés, trop ronds, doublons)
  - Anomalies de journaux et pièces justificatives
  - Erreurs de lettrage et devises
  - Contrôles spécifiques comptabilité française (PCG)
  - Détection de fraudes potentielles

### 4. **Indicateur de progression**
- Barre de progression en temps réel
- Affichage du pourcentage d'avancement

### 5. **Résultats détaillés**
- Classification par sévérité (Critique / Moyenne / Faible)
- Vue synthétique avec compteurs
- Vue détaillée par contrôle avec expansion/zoom
- **Export CSV individuel** pour chaque résultat
- Tableau des anomalies avec pagination (100 premières lignes affichées)

## Utilisation

### Installation

```bash
npm install
```

### Développement

```bash
npm run dev
```

Ouvrez [http://localhost:3000](http://localhost:3000) dans votre navigateur.

### Production

```bash
npm run build
npm start
```

## Fichier d'exemple

Un fichier d'exemple `sample_fec.csv` est fourni pour tester l'application.

## Architecture technique

- **Framework** : Next.js 16 avec App Router
- **Styling** : Tailwind CSS 4
- **Base de données** : SQL.js (SQLite en WebAssembly)
- **Langage** : TypeScript
- **Traitement** : 100% côté client (confidentialité totale)

## Contrôles implémentés (200+)

### Cohérence comptable
- Écritures non équilibrées
- Montants négatifs
- Doublons exacts
- Balance générale déséquilibrée

### Dates
- Formats invalides
- Dates futures
- Dates antérieures suspectes
- Écritures week-end
- Validations tardives

### Comptes
- Comptes vides ou incohérents
- Plan comptable français (classes 1-8)
- Fournisseurs débiteurs / Clients créditeurs
- Comptes auxiliaires

### Montants
- Montants suspects (>1M€)
- Montants ronds répétés
- Zéros simultanés
- Débit et crédit simultanés

### Contrôles métier
- Salaires sans charges sociales
- TVA sans base
- Amortissements sans dotation
- Stocks négatifs
- Comptes d'attente utilisés

### Détection de fraude
- Montants juste sous seuils
- Tiers homonymes
- Incohérences tiers/compte
- Séquences suspectes
- Taux de TVA anormaux

## Confidentialité

Toutes les données sont traitées localement dans le navigateur. Aucune donnée n'est envoyée à un serveur externe.

## Licence

Ce projet est fourni à des fins éducatives et d'audit comptable.
