# Conversion PDF → MusicXML (conducteur *The Hanging Tree*)

Ces scripts ont servi à produire `scores/hanging-tree.musicxml` à partir du PDF du conducteur (exporté par MuseScore Studio 4.7.6, 8 pages, 29 portées, 62 mesures). Ce n'est **pas** de la reconnaissance d'image : le PDF de MuseScore contient la gravure sous forme vectorielle (glyphes de la police SMuFL *Bravura* à des positions précises). On lit donc directement ces glyphes.

## Utilisation

```bash
pip install pymupdf lxml
# Placer le PDF dans ce dossier sous le nom score.pdf
python3 dump.py      # PDF -> prims.json (glyphes, textes, traits)
python3 writer.py    # prims.json -> hanging-tree.musicxml
python3 check.py     # contrôles : doublons de notes, durées de mesure
```

| Script | Rôle |
| --- | --- |
| `dump.py` | extrait glyphes, textes et traits vectoriels de chaque page |
| `extract.py`, `notes.py`, `build.py`, `model.py` | reconstruit portées, mesures, notes, silences, liaisons, ligatures |
| `pitch.py` | hauteur à partir de la position sur la portée, clef et armure |
| `extras.py` | nuances, soufflets, paroles, accents, fermates, tempo |
| `writer.py` | écrit le MusicXML (transpositions, programmes MIDI, percussions) |
| `check.py`, `tuba.py`, `dumpm.py` | contrôles et aides au diagnostic |

## Limites connues

- Conversion automatique **non officielle** : une relecture avec la partition est conseillée. Hauteurs, rythmes, armures, nuances, soufflets, paroles et liaisons ont été comparés à l'œil sur plusieurs pages du PDF.
- Trémolos non reconnus ; percussions approximatives (une seule ligne pour *Percussion*) ; sous-titre « Arr. Juliette Penin » non repris.
- Le PDF source appartient à ses ayants droit : il n'est pas inclus dans ce dépôt.
