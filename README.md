# Quaderno

App per gli appunti dell'università, pensata per iPad e Apple Pencil.

- **Materie**: organizza gli appunti per materia, ognuna col suo colore.
- **Scrivi a mano**: pagine bianche, a righe, a quadretti o a puntini.
- **Scrivi sui PDF**: importa slide e dispense e annotale.
- **Strumenti**: penna (sente la pressione della Pencil), evidenziatore, gomma, 6 colori, 3 spessori, annulla/ripeti, zoom con due dita.
- **Esporta PDF** con le tue scritte (da salvare su File o condividere).
- **Backup e ripristino** di tutti gli appunti in un unico file.
- Funziona anche **senza internet**, una volta aperta.

## Dove sono i dati

Tutto resta **sull'iPad**, dentro l'app (nessun account, nessun server).
Per questo conviene fare ogni tanto **Backup e ripristino → Crea backup** e salvare il file su iCloud Drive.

## Come si usa sull'iPad

1. Apri l'indirizzo dell'app in **Safari**.
2. Tocca il pulsante **Condividi** → **Aggiungi alla schermata Home**.
3. Apri Quaderno dall'icona nella schermata Home (importante: così iPadOS non cancella i dati).

Con la Pencil scrivi, col dito scorri. Se non hai la Pencil, tocca ☝︎ nella barra per scrivere col dito (e scorri con due dita).

## Prova sul Mac

```bash
cd ~/Desktop/"Web App"/Quaderno && python3 -m http.server 8791
```

poi apri http://localhost:8791

Librerie incluse: [pdf.js](https://mozilla.github.io/pdf.js/) (Apache 2.0) e [pdf-lib](https://pdf-lib.js.org/) (MIT), nella cartella `vendor/`.
