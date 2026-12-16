# Come provare le esche di envsec

Un'esca è un contesto con credenziali finte. Nessuno ha motivo di leggerlo: se qualcuno lo fa, envsec ti avvisa. Per questa prova servono Node.js e pnpm, con le dipendenze del repository già installate. Parti dalla radice del progetto.

## 1. Prova isolata

```bash
pnpm run build
node packages/cli/test/trap-demo.mjs
```

La demo usa un database temporaneo e un portachiavi simulato, che elimina alla fine, e non mostra avvisi reali. Se tutto funziona, l'ultima riga inizia con `Demo passed`.

| Prova | Cosa vedrai | Avviso |
| --- | --- | --- |
| Creazione dell'esca `aws.prod-admin` | Conferma | No |
| `envsec list` | L'esca accanto al contesto vero, senza differenze | No |
| `envsec -c aws.prod-admin list` | I nomi delle due chiavi AWS | No |
| `envsec -c aws.prod-admin get aws.access.key.id` | Un valore finto | Sì |
| `envsec trap rm example.dev` | Errore: non è un'esca | Sì |
| `envsec trap rm aws.prod-admin` | Conferma | Sì |
| `envsec alerts log` | I tre avvisi, dal più recente | No |

## 2. Prova gli avvisi veri

```bash
envsec alerts test
```

Si apre una finestra che resta finché non la chiudi. `sent` significa che il sistema ha accettato la richiesta: controlla di vederla davvero. Su Linux serve `notify-send` con una sessione desktop.

Per ricevere gli avvisi anche fuori dal PC, imposta un webhook compatibile con Slack. envsec chiede l'URL senza mostrarlo:

```bash
envsec alerts webhook
```

È l'unica copia che un malware sul tuo PC non può ritirare. Scegli un servizio che permetta solo di pubblicare, non di cancellare.

## 3. Crea un'esca

```bash
envsec trap add
```

Senza argomenti, envsec chiede il nome: così non resta nella cronologia della shell. Scegli un nome credibile che non usi.

**Annota il nome**, per esempio nel password manager. envsec non elenca le esche: dopo la creazione è identica agli altri contesti, anche per te.

Per rimuoverla serve il nome esatto. Se sbagli, envsec non tocca nulla e ti avvisa:

```bash
envsec trap rm
```

## 4. Altera i segreti veri dopo una lettura

```bash
envsec alerts scramble on
```

Da quel momento, se qualcuno legge un'esca, envsec restituisce valori sbagliati ma credibili anche per i segreti veri dello stesso database. Quelli salvati non cambiano. **Vale anche per le tue applicazioni**, finché non esegui `envsec alerts restore`.

Per vederlo senza toccare i tuoi segreti:

```bash
node packages/cli/test/honeypot-check.mjs
```

```bash
node packages/cli/test/honeypot-check.mjs --read-trap
```

Il primo comando inserisce segreti finti e li stampa. Il secondo legge l'esca e li stampa di nuovo, accanto a quelli salvati. `--restore` ripristina i valori, `--reset` cancella i dati di prova.

## 5. Quando arriva un avviso

- L'ora è in UTC. `envsec alerts log` mostra operazione, contesto, chiave, cartella e fino a cinque processi, dal lettore verso i suoi antenati.
- Un avviso conferma che l'esca è stata letta, non che altri segreti siano stati rubati. Valuta quali credenziali vere erano leggibili in quel momento e, nel dubbio, cambiale.
- Dopo una lettura il nome dell'esca compare negli avvisi: sostituiscila.
- Anche le tue letture fanno scattare l'avviso. Tieni l'esca fuori da `ENVSEC_CONTEXT` e dalle configurazioni delle applicazioni.
- `envsec alerts log` si può modificare, il log di sistema solo da root. Se un avviso è nel secondo ma non nel primo, qualcuno ha manomesso il registro. Su macOS le voci possono durare poco più di un giorno:

```bash
/usr/bin/log show --last 1d --predicate 'process == "logger" AND eventMessage BEGINSWITH "envsec"'
```

## Limiti

- Le esche avvisano. Senza `scramble` non bloccano nulla, e con `scramble` non proteggono ciò che è stato letto prima dell'esca.
- Scattano solo per gli accessi che passano da envsec. Chi legge direttamente il portachiavi non genera avvisi locali e, con il valore in mano, può verificare se è un'esca.
- Per coprire anche quel caso puoi importare una coppia AWS canary con `envsec trap add <nome> --stdin`: è il fornitore ad avvisarti quando viene usata.
