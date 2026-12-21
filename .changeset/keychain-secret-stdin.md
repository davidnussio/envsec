---
"@envsec/core": patch
"envsec": patch
---

Storing a secret on macOS and Windows no longer puts its value in the command line of a child process, where `ps`, Task Manager and other processes running as you could read it while the write ran:

- On macOS the value goes on stdin to `security -i` instead of `security add-generic-password -w <value>`. A secret over about 2.9 KB does not fit on one `security -i` command line: it still goes as an argument, and envsec prints a warning on stderr.
- On Windows the PowerShell script that calls `CredWriteW` reads the value from stdin instead of containing it.
