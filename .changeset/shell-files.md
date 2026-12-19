---
"envsec": minor
---

Experimental: a kubeconfig and SSH keys that exist only inside `envsec shell` (macOS and Linux).

- `envsec -c <context> file add <path>` stores a kubeconfig or an SSH private key, encrypted next to the database. The key of each file is in the OS credential store. `--remove-plaintext` deletes the original once the stored copy is checked.
- `envsec -c <context> shell` then sets `KUBECONFIG` to a generated file without credentials and `SSH_AUTH_SOCK` to an agent that ends with the shell. `--no-files` leaves them out.
- `file list`, `file export` and `file rm` manage the stored files. bash, zsh and fish complete the commands and the names.

It keeps credentials away from scripts that sweep the disk and from ordinary terminals. It is not a vault: a program that knows envsec can open the shell itself.
