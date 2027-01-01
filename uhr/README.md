# Challenge auf der Uhr (Garmin Instinct 2)

Widget mit Vorschau: zeigt den Stand der laufenden Challenge und trägt Sätze ein, auch ohne Handy in der Nähe.

| Taste | Übersicht | Neuer Satz |
|---|---|---|
| START | neuer Satz der gezeigten Übung; auf „Kalorien“ die Nährwerte | speichern |
| UP / DOWN | Übung wechseln | ±1, gehalten in Fünferschritten |
| UP halten | Menü: letzten Satz löschen, abgleichen, neu verbinden | – |
| BACK | schließen | abbrechen |

**Verbinden:** Die Uhr erzeugt einen Zufallscode und öffnet die Sport-App am Handy (`?uhr=CODE`, `uhr.js`). Nach „Uhr verbinden“
liegt unter `watch/{Code}` der Stand, den `sync.js` aktuell hält. Was die Uhr darf, steht in `firestore.rules`.

**Abgleich:** Jeder Vorgang hat eine laufende Nummer (`wseq`). Die Uhr zählt zum Stand der Sport-App nur dazu, was dort laut
`seq` noch fehlt; so zählt nichts doppelt. Ungesendetes bleibt auf der Uhr und geht beim Öffnen oder im Hintergrund raus (alle 5 min).

**Bauen:** `./build.sh <monkeybrains.jar> <developer_key.der>` (Connect IQ SDK, Gerät Instinct 2). Den Schlüssel nie einchecken.
Tests: mit `-t` bauen, dann `monkeydo bin/test.prg instinct2 -t`.
