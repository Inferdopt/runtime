# Woher die Karte ihre Formen hat

`shapes.json` und `postcodes.json` liegen im Bundle; die ruhige Karte braucht zur Laufzeit kein Netz.
`shell/scripts/map-shapes.mjs` schreibt beide neu (Aufruf steht oben im Skript).

| Datei | Inhalt | Quelle | Lizenz | Größe |
|---|---|---|---|---|
| `shapes.json` `states` | 16 Bundesländer, Kürzel (`BY`), Name, Mittelpunkt | Natural Earth 1:10m Admin 1, vereinfacht (0,022°) im Frontend der Plattform, `src/features/map-shapes.json` (`scripts/build-map-shapes.py`), dieselben Formen wie die DotMap aus feat/app-ui-kit | Public Domain | 17 KB |
| `shapes.json` `land` | Die Länder um Deutschland, blass an den Seiten einer breiten Karte, auf den Kasten 3° W–27° O, 41°–61° N geschnitten | Natural Earth 1:50m Admin 0 aus derselben Datei | Public Domain | 4 KB |
| `shapes.json` `postcodes` | 95 PLZ-Gebiete (zweistellig, `80`), Mittelpunkt | OpenStreetMap-Postleitzahlgebiete über [yetzt/postleitzahlen](https://github.com/yetzt/postleitzahlen) Release 2026.02, je Leitregion zusammengelegt, als eigene Topologie vereinfacht (Visvalingam, 0,15 % der Punkte), zwei Nachkommastellen | ODbL 1.0, „© OpenStreetMap-Mitwirkende“ | 29 KB |
| `postcodes.json` | Mittelpunkt jeder fünfstelligen PLZ (10.815) | GeoNames-Postleitzahlen im Frontend der Plattform, `src/features/postcodes-de.json`, auf zwei Nachkommastellen (etwa 1 km) | CC BY 4.0, „GeoNames“ | 224 KB, gzip 58 KB; nur geladen, wenn eine Karte Zeilen nach ihrer PLZ setzt |

`shapes.json` hat zusammen 56 KB, gzip 17 KB, und liegt im Haupt-Bundle.

Unten links auf dem Bild steht klein, was genannt werden muss: „© OpenStreetMap-Mitwirkende“, sobald die Karte
PLZ-Gebiete zeigt, „GeoNames“, sobald sie Zeilen nach ihrer PLZ setzt (`credit` in `GeoMap.tsx`), und auf der
Straßenkarte deren Hinweis (`copy.map.credit`). Die Bundesländer (gemeinfrei) brauchen keinen.
