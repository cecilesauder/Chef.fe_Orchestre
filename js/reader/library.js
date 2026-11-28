/* Catalogue local des morceaux du lecteur.
 * Les huit morceaux sans conducteur restent volontairement inactifs.
 * Les familles audio sont des métadonnées pour une future banque locale :
 * elles ne déclenchent aucun téléchargement dans cette version.
 */
window.READER_LIBRARY = [
  {
    id: "20th-century-fox",
    title: "20th Century Fox",
    subtitle: "Conducteur à venir",
    status: "soon",
    audioFamilies: ["Cordes", "Cuivres", "Percussions", "Piano"]
  },
  {
    id: "avengers",
    title: "Avengers",
    subtitle: "Conducteur à venir",
    status: "soon",
    audioFamilies: ["Cordes", "Cuivres", "Percussions", "Piano"]
  },
  {
    id: "marseillaise",
    title: "La Marseillaise",
    subtitle: "Conducteur à venir",
    status: "soon",
    audioFamilies: ["Cordes", "Bois", "Cuivres", "Percussions", "Voix"]
  },
  {
    id: "lestaca",
    title: "L’Estaca",
    subtitle: "Conducteur à venir",
    status: "soon",
    audioFamilies: ["Cordes", "Guitare", "Basse", "Voix", "Percussions"]
  },
  {
    id: "hanging-tree",
    title: "The Hanging Tree",
    subtitle: "Orchestre du Nouveau Monde · Juliette Penin",
    status: "ready",
    score: "scores/hanging-tree.mxl",
    midi: "scores/hanging-tree.mid",
    fileName: "The-Hanging-Tree.mxl",
    audioFamilies: ["Cordes", "Flûtes", "Clarinettes", "Hautbois", "Bassons", "Saxophones", "Cuivres", "Percussions", "Guitare", "Basse", "Voix"]
  },
  {
    id: "bella-ciao",
    title: "Bella Ciao",
    subtitle: "Conducteur à venir",
    status: "soon",
    audioFamilies: ["Cordes", "Guitare", "Basse", "Voix", "Percussions"]
  },
  {
    id: "jai-2-passions",
    title: "J’ai 2 passions",
    subtitle: "Conducteur à venir",
    status: "soon",
    audioFamilies: ["Cordes", "Guitare", "Basse", "Voix", "Percussions"]
  },
  {
    id: "internationale",
    title: "L’Internationale",
    subtitle: "Conducteur à venir",
    status: "soon",
    audioFamilies: ["Cordes", "Bois", "Cuivres", "Percussions", "Voix"]
  },
  {
    id: "el-pueblo-unido",
    title: "El pueblo unido",
    subtitle: "Conducteur à venir",
    status: "soon",
    audioFamilies: ["Cordes", "Guitare", "Basse", "Voix", "Percussions"]
  }
];

window.READER_AUDIO_FAMILIES = [
  "Cordes", "Flûtes", "Clarinettes", "Hautbois", "Bassons", "Saxophones",
  "Cuivres", "Percussions", "Piano", "Guitare", "Basse", "Voix"
];
