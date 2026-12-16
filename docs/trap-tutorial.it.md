# Come provare le esche di envsec

Alla fine della prova saprai riconoscere la differenza tra un programma che elenca le chiavi e uno che ne legge il valore. Bastano Node.js e pnpm, con le dipendenze del repository già installate. Parti dalla radice del progetto sul branch `codex/local-decoy-traps`.

## 1. Prova isolata in un minuto

```bash
pnpm --filter @envsec/core run build
pnpm --filter @envsec/tui --filter @envsec/sdk run build
pnpm --filter envsec run build
node packages/cli/test/trap-demo.mjs
```

La demo crea un database temporaneo e un portachiavi simulato, entrambi eliminati alla fine. Usa solo dati inventati e disattiva le notifiche di sistema. Esegue la CLI locale, anche se hai una versione diversa installata globalmente.

| Prova eseguita | Cosa vedrai | Evento |
| --- | --- | --- |
| Creazione di `github.private` | Conferma con `hidden` | `admin` |
| `envsec list` | Solo `example.dev` | Nessuno |
| Creazione di `aws.prod-admin` con `--visible` | Conferma con `visible` | `admin` |
| `envsec --json list` | `aws.prod-admin` ed `example.dev`, entrambi con nome e numero di chiavi | Nessuno |
| `envsec -c aws.prod-admin list` | I nomi delle due chiavi AWS | Nessuno |
| `envsec -c aws.prod-admin get aws.access.key.id` | La demo scarta il valore | `read` |
| `envsec trap log` | Ultima lettura, poi le due creazioni | Nessuno |
| `envsec trap remove` per ciascuna esca | Conferma della rimozione | `admin` |

Se tutto funziona, l'ultima riga inizia con `Demo passed`.

## 2. Scegli quanto renderla visibile

**Per l'uso quotidiano scegli la modalità predefinita.** Un'esca nascosta resta fuori da `list`, `search`, JSON standard, selettore dei contesti della TUI e completamento della shell. Puoi gestirla con `trap list`. La consultazione di questo elenco genera un avviso amministrativo. L'opzione `--json` cambia solo il formato.

**Per intercettare un inventario automatico** puoi aggiungere `--visible` alla creazione. In questo caso anche `list` e `search` della CLI mostrano il nome, senza contrassegni, a chiunque li esegua. La TUI e il completamento continuano a ometterlo. Scegli un nome che sai di non usare e che non corrisponda a un progetto reale.

Un bot vede gli stessi risultati che vedi tu. Un agente che si limita a `list` non troverà un'esca nascosta. Nella demo l'agente trova `aws.prod-admin` con un normale `list` perché l'esca è visibile. Per leggere `github.private` dovrebbe già conoscerne il nome, per esempio da un appunto di prova. Solo quando chiede un valore, ad esempio con `get`, `env` o l'SDK, scatta una segnalazione di lettura. Anche una tua lettura volontaria la fa scattare.

## 3. Prova le notifiche vere su macOS o Linux

Il blocco seguente usa la CLI compilata, un database temporaneo e **una sola voce sintetica nel portachiavi di sistema**. Eseguilo per intero in Bash o Zsh, dalla radice del repository. La sottoshell isola le variabili di ambiente. La pulizia rimuove soltanto l'esca della prova. Se il portachiavi rifiuta la rimozione, il database rimane disponibile per riprovare.

```bash
(
  set -eu
  unset ENVSEC_CONTEXT
  demo_dir=$(mktemp -d)
  export ENVSEC_DB="$demo_dir/store.sqlite"
  printf 'Database di prova %s\n' "$ENVSEC_DB"
  prova_envsec() { node packages/cli/dist/main.js "$@"; }
  prova_envsec trap test
  prova_envsec trap add aws.demo-admin --template aws
  trap 'prova_envsec trap remove aws.demo-admin && rm -rf "$demo_dir"' EXIT
  prova_envsec list
  prova_envsec -c aws.demo-admin list
  prova_envsec -c aws.demo-admin get aws.access.key.id > /dev/null
  prova_envsec trap log
)
```

`trap test` verifica il percorso di notifica e scrive un evento `test` anche senza esche. `request accepted` indica che lo strumento del sistema ha accettato la richiesta. Controlla anche il Centro Notifiche, i permessi e la modalità Concentrazione. Su Linux serve `notify-send` con una sessione desktop. In una sessione senza interfaccia grafica rimane il registro SQLite.

Il comando `get` restituisce il valore sintetico. Il reindirizzamento lo scarta e l'evento resta nel registro. Cerca una riga con `read`, `get` e `aws.demo-admin/aws.access.key.id`. La creazione e la rimozione producono notifiche amministrative separate.

## 4. Come leggere un avviso

- L'ora è in UTC. Controlla il nome dell'operazione, il contesto, la chiave e la cartella di lavoro.
- PID e PPID identificano il processo e il suo genitore in quel momento. Se il sistema lo permette, su macOS e Linux compaiono fino a cinque nomi di eseguibili, dal lettore verso i suoi antenati. La presenza di un agente nella catena è un indizio da verificare.
- `env` o `run --inject` su un'esca AWS leggono due valori. Troverai due eventi. Per ridurre il rumore, le letture ravvicinate nello stesso client e contesto possono condividere una notifica desktop.
- Nel database scelto restano gli ultimi 500 eventi, anche dopo la rimozione dell'esca. `envsec --json trap log` ne restituisce la versione strutturata. La cartella e i nomi possono contenere informazioni private. Controllali prima di condividere il registro.
- Se non riconosci l'operazione, verifica le attività del processo all'ora indicata e valuta quali credenziali reali potrebbero essere state esposte. Un evento conferma la lettura dell'esca. Da solo non dimostra il furto di altri segreti.

## 5. Attivarla in modo permanente

Dopo la prova, esegui dalla radice del repository solo i comandi che ti servono. Questi usano il database configurato per il tuo utente. Ometti `--visible` se vuoi tenere l'esca fuori dagli elenchi.

```bash
node packages/cli/dist/main.js trap add aws.prod-admin --template aws --visible
node packages/cli/dist/main.js trap list
node packages/cli/dist/main.js trap log
```

Per ritirarla usa `node packages/cli/dist/main.js trap remove aws.prod-admin`. Se hai scelto `--db`, riutilizza lo stesso percorso per tutte le operazioni. Rimuovi l'esca prima di cancellare il database, che contiene il riferimento al portachiavi.

I template disponibili sono `aws`, `github`, `stripe` e `postgres`. I valori sono sintetici. Per una coppia AWS canary già creata puoi passare `trap add aws.demo --template aws --stdin` e fornire via standard input un oggetto JSON con le sole proprietà `AWS_ACCESS_KEY_ID` e `AWS_SECRET_ACCESS_KEY`. **Usa solo credenziali esca.** envsec verifica il formato e non può distinguere una coppia reale. Non invia richieste ad AWS. Il servizio esterno resta responsabile degli eventuali avvisi di utilizzo.

## Limiti da tenere presenti

- Evita i nomi delle esche in `ENVSEC_CONTEXT`, nei contesti combinati dell'SDK e nelle configurazioni di produzione. Se selezioni esplicitamente l'esca per `run --inject`, `shell` o un'esportazione, ottieni i suoi valori sintetici. Nessun valore viene aggiunto automaticamente agli altri contesti.
- L'esca è in sola lettura. Copia, spostamento e rinomina possono registrare la lettura prima del rifiuto. `rescue` mantiene il file originale se il nome coincide con un'esca. `doctor` controlla i contesti ordinari.
- La registrazione locale copre questa versione di envsec e i client aggiornati. Gli accessi diretti al portachiavi e la semplice copia di un file non generano eventi locali. Chi controlla l'account può riconoscere i metadati in SQLite o modificare il registro. Non c'è blocco automatico dei segreti reali.
