# Studio de direction — *The Hanging Tree*

Application web pédagogique pour s’entraîner à diriger l’arrangement de *The Hanging Tree* interprété par l’Orchestre du Nouveau Monde.

## Organisation des fichiers

Le projet a été réorganisé en plusieurs fichiers pour améliorer la lisibilité et la maintenabilité. L’unique fichier `index.html` de plus de 3 500 lignes a été découpé en 19 fichiers modulaires :

```
Chef.fe_Orchestre/
├── index.html                # Studio de direction (battue, orchestre, exercices)
├── lecteur.html              # Lecteur de partition MusicXML + MIDI
├── README.md
├── scores/
│   ├── hanging-tree.musicxml # Conducteur complet converti depuis le PDF (62 mesures, 29 pupitres)
│   ├── hanging-tree.mxl      # Même partition, format compressé
│   ├── hanging-tree.mid      # MIDI fourni avec le conducteur
│   └── demo.musicxml         # Partition de démonstration (16 mesures)
├── tools/pdf-to-musicxml/    # Scripts de conversion PDF MuseScore -> MusicXML
├── css/
│   ├── 01-variables.css      # Variables CSS (couleurs, espacements), reset, boutons communs
│   ├── 02-header.css         # Header, barre de transport, pilules de section, curseur de mesure
│   ├── 03-hands.css          # Panneau des deux mains, canvas de battue, prompteur
│   ├── 04-score.css          # Conducteur annoté et lignes de mesure
│   ├── 05-modals.css         # Modales de base (backdrop, boîte, guide 4/4)
│   ├── 06-detail.css         # Modale détail et modale exercice
│   ├── 07-orchestra.css      # Section orchestre / simulation des pupitres
│   ├── 08-toast.css          # Toast de notification et médias queries finales
│   ├── 09-tablet-conductor.css # Vue tablette portrait, fenêtre de conducteur et PDF réel
│   └── 10-reader.css         # Lecteur de partition (tablette portrait)
└── js/
    ├── state.js              # État global (state, exercise, simulation)
    ├── refs.js               # Références DOM, initDOMRefs(), showToast()
    ├── data.js               # Données de la partition (62 mesures, pupitres, cues, accords)
    ├── audio.js              # Moteur audio Web Audio API (synthé, métronome, MP3/WAV)
    ├── playback.js           # Contrôle de lecture, timing, animationLoop
    ├── ui.js                 # Rendu interface (pilules, liste des mesures, détail)
    ├── canvas.js             # Dessin animé de la battue à 4 temps (main droite)
    ├── simulation.js         # Simulation des pupitres d'orchestre (répétition)
    ├── exercise.js           # Exercice de battue en temps réel
    ├── main.js               # Initialisation et event listeners
    └── reader/
        ├── score-model.js    # Analyse du MusicXML : pupitres, notes sonores, nuances, entrées
        ├── engine.js         # Moteur audio : sons d'instruments, percussions, planificateur
        ├── midi-export.js    # Génération d'un fichier MIDI standard depuis la partition
        ├── reader.js         # Interface : conducteur qui défile, mesures, pupitres à lancer
        └── library.js        # Catalogue local des morceaux et familles audio prévues
├── vendor/                   # Bibliothèques locales (aucun CDN requis à l'exécution)
│   ├── opensheetmusicdisplay.min.js
│   ├── osmd-audio-player.min.js
│   └── jszip.min.js
```

### Rôle de chaque dossier

- **`css/`** : toutes les feuilles de styles, découpées par zone fonctionnelle (header, mains, score, modales, orchestre, toast). Les numéros préfixés garantissent l'ordre de chargement.
- **`js/`** : tous les scripts JavaScript, organisés par responsabilité. L'ordre de chargement dans `index.html` respecte les dépendances entre modules.

## Lancer l’application

- Version publiée : <https://cecilesauder.github.io/Chef.fe_Orchestre/>

Ouvrez simplement `index.html` dans un navigateur moderne. Aucun serveur n'est requis.

## Fonctionnalités

### Lecteur de conducteur (`lecteur.html`) — tablette en portrait

Le lecteur ouvre par défaut **le vrai conducteur** (`scores/hanging-tree.mxl`) et joue **un son généré depuis les notes de la partition** (même contenu que le fichier MIDI fourni ou téléchargé).

- **Le conducteur défile** : les 29 portées sont gravées sur une seule ligne continue ; les noms de pupitres restent à gauche et la règle des mesures reste en haut pendant le défilement.
- **Mesure en cours, précédente et suivante** : la mesure jouée est surlignée en jaune, les deux voisines en bleu, le reste est assombri. Une ligne rouge suit la position exacte dans la mesure.
- **Pupitres à lancer** : le tableau de bord du haut liste les entrées des 8 prochaines mesures (avec le temps de l'entrée) ; les portées concernées sont encadrées sur le conducteur (jaune = maintenant, bleu = mesure suivante).
- **Indications** : nuance en cours, paroles, fermates, changements de tempo et textes de la partition.
- **Pupitres** : afficher/masquer des portées (la gravure est refaite), **Muet** et **Solo** par pupitre, préréglages par famille (Bois, Cuivres, Percussions, Guitares & voix, Cordes).
- **Transport** : lecture/pause, mesure précédente/suivante, retour au début, **boucle** sur la mesure en cours, **tempo** par pas de 5 %, zoom, toucher une mesure (ou la règle) pour s'y rendre.
- **Exports** : **MIDI ↓** (fichier `.mid`, transpositions et nuances comprises) et **MXL ↓** (MusicXML compressé).
- **Autres partitions** : bouton **Ouvrir** ou glisser-déposer un `.musicxml` / `.mxl` ; `?demo=1` charge la démonstration, `?score=URL` charge un fichier précis.

Le son vient d'échantillons d'instruments (FluidR3_GM) téléchargés à l'ouverture : **une connexion est nécessaire la première fois**. Les percussions (grosse caisse, caisse claire, cymbale) sont synthétisées. Le fichier chargé reste sur l'appareil.

#### Bibliothèque de morceaux

Le bouton **Morceaux** ouvre un catalogue local prévu pour accueillir les morceaux du projet : 20th Century Fox, Avengers, La Marseillaise, L'Estaca, The Hanging Tree, Bella Ciao, J'ai 2 passions, L'Internationale et El pueblo unido. Pour le moment, seul *The Hanging Tree* dispose d'un conducteur et d'un MIDI dans `scores/`; les huit autres entrées sont préparées mais désactivées en attendant leurs fichiers.

Le catalogue contient également les métadonnées des 12 familles prévues pour une future banque audio locale : cordes, flûtes, clarinettes, hautbois, bassons, saxophones, cuivres, percussions, piano, guitare, basse et voix. Cette étape ne télécharge ni n'intègre de banque audio : elle prépare uniquement l'organisation des morceaux et de leurs familles sonores.

#### D'où vient le conducteur ?

Je n'ai que le PDF du conducteur (MuseScore Studio 4.7.6). Il a été converti en MusicXML par lecture directe de sa gravure vectorielle (voir [`tools/pdf-to-musicxml/`](tools/pdf-to-musicxml/README.md)). C'est une **conversion automatique non officielle** : hauteurs, rythmes, nuances, paroles et liaisons ont été vérifiés visuellement sur plusieurs pages, mais une relecture complète reste à faire. Limites connues : trémolos absents, percussions simplifiées. Si vous disposez du fichier MuseScore (`.mscz`) d'origine, exportez-le en MusicXML : il remplacera avantageusement cette conversion.

> Le chargement des partitions nécessite un serveur HTTP (GitHub Pages, `python3 -m http.server`, etc.) : ouvrir `lecteur.html` par double-clic ne permet pas de lire les fichiers.

- **Battue** : animation de direction à 4 temps, levée de préparation, choix du tempo (70 %, 85 % ou 100 %), métronome et boucle de section.
- **Conducteur tablette** : l’écran principal privilégie une lecture en portrait tablette. La mesure active est agrandie au centre avec la mesure précédente et la suivante, les paroles, la nuance, l’action de direction et les pupitres concernés. Cliquer sur une carte de mesure ou déplacer le curseur pour s’y rendre. Le conducteur PDF réel fourni est disponible dans la section « Ouvrir le conducteur réel ».
- **Orchestre et répétition** : plan de scène affiché à côté du conducteur, avec les 29 pupitres de la partition. La carte distingue les pupitres qui jouent dans la mesure, ceux silencieux sur toute la mesure et ceux à appeler. Faites glisser un pupitre vers la poubelle (ou sélectionnez-le puis appuyez sur Suppr) pour le retirer de l’effectif ; le bouton voisin rétablit tous les pupitres. Les entrées sont annoncées jusqu’à une mesure à l’avance ; touchez ou cliquez les pupitres dorés avant leur départ. Les pupitres retirés sont exclus des objectifs et du score.
- **États des pupitres** : calculés mesure par mesure à partir des notes et silences de la partition ; « joue » signifie qu’il y a des notes dans la mesure, même si elle contient aussi de courts silences. Les appels combinent les entrées après une mesure entière de silence et les repères pédagogiques du conducteur ; ils ne décrivent pas chaque attaque ou nuance de chaque partie.
- **Audio** : clic de métronome et accompagnement synthétisé intégrés. Le bouton **Tester le son** joue un bref signal de vérification. Pour travailler avec l’enregistrement, télécharger le [MP3 de l’ONM](https://drive.google.com/uc?export=download&id=11zXnqzXyFb5kRrhbbxSbqv2-OLB6wqT0), puis le charger avec **MP3/WAV** dans l’application. La [partition PDF](https://drive.google.com/file/d/1L3KpcF_tF96cqktVMI78gtgKVVE-FxXz/view?usp=sharing) est également disponible dans Google Drive.
- **Guide et détails** : rappel des gestes de battue et vue de la nuance, de l’action à préparer et des pupitres à écouter pour la mesure active.
- **Exercice de précision** : taper avec le bouton ou la barre d’espace pour recevoir un retour sur le placement rythmique. L’historique des sessions est conservé dans le navigateur.

## Audio et données locales

L’application ne contient pas l’enregistrement. Les fichiers MP3/WAV sélectionnés sont lus localement dans le navigateur ; ils ne sont pas téléversés. L’audio peut nécessiter un premier clic sur **Tester le son** ou **Démarrer**, selon les réglages du navigateur. Les scores de l’exercice sont enregistrés dans le stockage local du navigateur et peuvent être effacés depuis l’historique.

## Crédits

- Œuvre : *The Hanging Tree*. J.N Howard
- Arrangement : Juliette Penin.
- Partition et enregistrement de référence : Orchestre du Nouveau Monde.

La partition et l’enregistrement sont hébergés sur Google Drive ; vérifier les conditions d’utilisation et de partage auprès de leurs ayants droit.
