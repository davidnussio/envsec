export const fishCompletions = (bin: string): string =>
  `
# Disable file completions by default
complete -c envsec -f

# Helper functions

# Query envsec for dynamic values, against the database given with --db.
function __envsec_complete
    set -l db
    set -l args (commandline -opc)
    for i in (seq (count $args))
        switch $args[$i]
            case --db
                set -l next (math $i + 1)
                if test $next -le (count $args)
                    set db $args[$next]
                end
            case '--db=*'
                set db (string replace -- --db= '' $args[$i])
        end
    end
    if test -n "$db"
        ${bin} __complete $argv --db (string replace -r -- '^~' $HOME $db) 2>/dev/null
    else
        ${bin} __complete $argv 2>/dev/null
    end
end

function __envsec_contexts
    __envsec_complete contexts
end

# Query values of the context given with -c, or of the envsec shell.
function __envsec_of_context
    set -l ctx ""
    set -l args (commandline -opc)
    for i in (seq (count $args))
        if test "$args[$i]" = "-c"; or test "$args[$i]" = "--context"
            set -l next (math $i + 1)
            if test $next -le (count $args)
                set ctx $args[$next]
            end
        end
    end
    if test -z "$ctx"; and test -n "$ENVSEC_CONTEXT"
        set ctx $ENVSEC_CONTEXT
    end
    if test -n "$ctx"
        __envsec_complete $argv[1] $ctx
    end
end

function __envsec_keys
    __envsec_of_context keys
end

function __envsec_files
    __envsec_of_context files
end

function __envsec_commands
    __envsec_complete commands
end

# Print the top-level subcommand, skipping global option values: the
# "delete" in "envsec cmd delete" is a cmd subcommand, not envsec delete.
function __envsec_command
    set -l args (commandline -opc)
    set -l skip_value 0
    for arg in $args[2..]
        if test $skip_value -eq 1
            set skip_value 0
            continue
        end
        switch $arg
            case -c --context --db --completions
                set skip_value 1
            case add get delete del search list run env env-file load rescue cmd audit share rename move copy secret file shell tui doctor trap alerts
                echo $arg
                return 0
        end
    end
    return 1
end

function __envsec_needs_command
    not __envsec_command >/dev/null
end

function __envsec_using_command
    set -l cmd (__envsec_command)
    and test "$cmd" = "$argv[1]"
end

function __envsec_cmd_needs_sub
    set -l args (commandline -opc)
    set -l found_cmd 0
    for arg in $args[2..]
        if test "$arg" = "cmd"
            set found_cmd 1
            continue
        end
        if test $found_cmd -eq 1
            switch $arg
                case run search list delete
                    return 1
            end
        end
    end
    return 0
end

function __envsec_cmd_using_sub
    set -l args (commandline -opc)
    set -l found_cmd 0
    for arg in $args[2..]
        if test "$arg" = "cmd"
            set found_cmd 1
            continue
        end
        if test $found_cmd -eq 1; and test "$arg" = "$argv[1]"
            return 0
        end
    end
    return 1
end

# Global options
complete -c envsec -l context -s c -x -a '(__envsec_contexts)' -d 'Context name'
complete -c envsec -l debug -s d -d 'Enable debug logging'
complete -c envsec -l json -d 'Output in JSON format'
complete -c envsec -l db -r -F -d 'Path to SQLite database'
complete -c envsec -l completions -x -a 'bash zsh fish' -d 'Generate completion script'
complete -c envsec -l help -s h -d 'Show help'
complete -c envsec -l version -d 'Show version'

# Subcommands
complete -c envsec -n __envsec_needs_command -a add -d 'Store a secret'
complete -c envsec -n __envsec_needs_command -a get -d 'Retrieve a secret'
complete -c envsec -n __envsec_needs_command -a delete -d 'Remove a secret'
complete -c envsec -n __envsec_needs_command -a del -d 'Remove a secret (alias)'
complete -c envsec -n __envsec_needs_command -a search -d 'Search contexts or secrets'
complete -c envsec -n __envsec_needs_command -a list -d 'List secrets or contexts'
complete -c envsec -n __envsec_needs_command -a run -d 'Execute command with secrets'
complete -c envsec -n __envsec_needs_command -a env -d 'Export secrets as env vars'
complete -c envsec -n __envsec_needs_command -a env-file -d 'Export secrets to .env or JSON file'
complete -c envsec -n __envsec_needs_command -a load -d 'Import from .env or JSON file'
complete -c envsec -n __envsec_needs_command -a rescue -d 'Find .env files and secure their secrets'
complete -c envsec -n __envsec_needs_command -a cmd -d 'Saved command management'
complete -c envsec -n __envsec_needs_command -a audit -d 'Check expired secrets'
complete -c envsec -n __envsec_needs_command -a share -d 'GPG-encrypted export'
complete -c envsec -n __envsec_needs_command -a rename -d 'Rename a secret key'
complete -c envsec -n __envsec_needs_command -a move -d 'Move secrets between contexts'
complete -c envsec -n __envsec_needs_command -a copy -d 'Copy secrets between contexts'
complete -c envsec -n __envsec_needs_command -a secret -d 'Generate a random secret'
complete -c envsec -n __envsec_needs_command -a shell -d 'Spawn shell with secrets'
complete -c envsec -n __envsec_needs_command -a tui -d 'Interactive terminal UI'
complete -c envsec -n __envsec_needs_command -a doctor -d 'Run health checks'

# add
complete -c envsec -n '__envsec_using_command add' -x -a '(__envsec_keys)' -d 'Secret key'
complete -c envsec -n '__envsec_using_command add' -l value -s v -x -d 'Value to store'
complete -c envsec -n '__envsec_using_command add' -l expires -s e -x -d 'Expiry duration'

# get
complete -c envsec -n '__envsec_using_command get' -x -a '(__envsec_keys)' -d 'Secret key'
complete -c envsec -n '__envsec_using_command get' -l quiet -s q -d 'Print only the value'

# delete / del
complete -c envsec -n '__envsec_using_command delete' -x -a '(__envsec_keys)' -d 'Secret key'
complete -c envsec -n '__envsec_using_command delete' -l yes -s y -d 'Skip confirmation'
complete -c envsec -n '__envsec_using_command delete' -l all -d 'Delete all secrets'
complete -c envsec -n '__envsec_using_command del' -x -a '(__envsec_keys)' -d 'Secret key'
complete -c envsec -n '__envsec_using_command del' -l yes -s y -d 'Skip confirmation'
complete -c envsec -n '__envsec_using_command del' -l all -d 'Delete all secrets'

# run
complete -c envsec -n '__envsec_using_command run' -l save -s s -d 'Save command'
complete -c envsec -n '__envsec_using_command run' -l name -s n -x -d 'Command name'
complete -c envsec -n '__envsec_using_command run' -l inject -s i -d 'Inject all secrets as env vars'

# env
complete -c envsec -n '__envsec_using_command env' -l shell -s s -x -a 'bash zsh fish powershell' -d 'Target shell'
complete -c envsec -n '__envsec_using_command env' -l unset -s u -d 'Output unset commands'

# env-file
complete -c envsec -n '__envsec_using_command env-file' -l output -s o -r -F -d 'Output file'
complete -c envsec -n '__envsec_using_command env-file' -l format -r -f -a 'dotenv json' -d 'Output format'

# load
complete -c envsec -n '__envsec_using_command load' -l input -s i -r -F -d 'Input .env or JSON file, - for stdin'
complete -c envsec -n '__envsec_using_command load' -l format -r -f -a 'auto dotenv json' -d 'Input format'
complete -c envsec -n '__envsec_using_command load' -l force -s f -d 'Overwrite existing secrets'

# rescue
complete -c envsec -n '__envsec_using_command rescue' -x -a '(__fish_complete_directories)' -d 'Directory to scan'
complete -c envsec -n '__envsec_using_command rescue' -l import -s i -d 'Import secrets into the keychain'
complete -c envsec -n '__envsec_using_command rescue' -l force -s f -d 'Overwrite existing secrets'
complete -c envsec -n '__envsec_using_command rescue' -l remove-plaintext -d 'Delete .env files once secured'
complete -c envsec -n '__envsec_using_command rescue' -l no-gitignore -d 'Do not update .gitignore'
complete -c envsec -n '__envsec_using_command rescue' -l depth -x -d 'Maximum scan depth'

# audit
complete -c envsec -n '__envsec_using_command audit' -l within -s w -x -d 'Duration window'

# share
complete -c envsec -n '__envsec_using_command share' -l encrypt-to -x -d 'GPG recipient'
complete -c envsec -n '__envsec_using_command share' -l output -s o -r -F -d 'Output file'

# rename
complete -c envsec -n '__envsec_using_command rename' -x -a '(__envsec_keys)' -d 'Secret key'
complete -c envsec -n '__envsec_using_command rename' -l force -s f -d 'Overwrite target if exists'

# move
complete -c envsec -n '__envsec_using_command move' -x -a '(__envsec_keys)' -d 'Secret key pattern'
complete -c envsec -n '__envsec_using_command move' -l to -s t -x -a '(__envsec_contexts)' -d 'Target context'
complete -c envsec -n '__envsec_using_command move' -l force -s f -d 'Overwrite existing secrets'
complete -c envsec -n '__envsec_using_command move' -l yes -s y -d 'Skip confirmation'
complete -c envsec -n '__envsec_using_command move' -l all -d 'Move all secrets'

# copy
complete -c envsec -n '__envsec_using_command copy' -x -a '(__envsec_keys)' -d 'Secret key pattern'
complete -c envsec -n '__envsec_using_command copy' -l to -s t -x -a '(__envsec_contexts)' -d 'Target context'
complete -c envsec -n '__envsec_using_command copy' -l force -s f -d 'Overwrite existing secrets'
complete -c envsec -n '__envsec_using_command copy' -l yes -s y -d 'Skip confirmation'
complete -c envsec -n '__envsec_using_command copy' -l all -d 'Copy all secrets'

# secret
complete -c envsec -n '__envsec_using_command secret' -x -a '(__envsec_keys)' -d 'Secret key'
complete -c envsec -n '__envsec_using_command secret' -l length -s l -x -d 'Secret length'
complete -c envsec -n '__envsec_using_command secret' -l prefix -s p -x -d 'Prefix'
complete -c envsec -n '__envsec_using_command secret' -l expires -s e -x -d 'Expiry duration'
complete -c envsec -n '__envsec_using_command secret' -l alphanumeric -s a -d 'Alphanumeric only'
complete -c envsec -n '__envsec_using_command secret' -l special -s s -d 'Include special characters'
complete -c envsec -n '__envsec_using_command secret' -l all-chars -s A -d 'Printable ASCII except space and backslash'
complete -c envsec -n '__envsec_using_command secret' -l show -d 'Also print the stored value'

# shell
complete -c envsec -n '__envsec_using_command shell' -l shell -s s -x -a 'bash zsh fish powershell' -d 'Shell to spawn'
complete -c envsec -n '__envsec_using_command shell' -l no-inherit -d 'Do not inherit parent env'
complete -c envsec -n '__envsec_using_command shell' -l no-files -d 'Leave out the files of the context'
complete -c envsec -n '__envsec_using_command shell' -l quiet -s q -d 'Suppress banner'

# file
complete -c envsec -n __envsec_needs_command -a file -d 'Credential files for envsec shell'
complete -c envsec -n '__envsec_using_command file; and not __fish_seen_subcommand_from add list export rm' -f -a 'add list export rm'
complete -c envsec -n '__envsec_using_command file; and __fish_seen_subcommand_from add' -F
complete -c envsec -n '__envsec_using_command file; and __fish_seen_subcommand_from add' -l name -s n -x -d 'Name to store it under'
complete -c envsec -n '__envsec_using_command file; and __fish_seen_subcommand_from add' -l kube-context -x -d 'Import only this kubeconfig context'
complete -c envsec -n '__envsec_using_command file; and __fish_seen_subcommand_from add' -l force -s f -d 'Replace a file with the same name'
complete -c envsec -n '__envsec_using_command file; and __fish_seen_subcommand_from add' -l remove-plaintext -d 'Delete the original once stored'
complete -c envsec -n '__envsec_using_command file; and __fish_seen_subcommand_from export rm' -x -a '(__envsec_files)' -d 'Stored file'
complete -c envsec -n '__envsec_using_command file; and __fish_seen_subcommand_from export' -l output -s o -r -F -d 'File to write'
complete -c envsec -n '__envsec_using_command file; and __fish_seen_subcommand_from rm' -l yes -s y -d 'Skip confirmation'

# trap: the name is never suggested, \`trap rm\` with a wrong one raises an alert
complete -c envsec -n __envsec_needs_command -a trap -d 'Create and remove decoy contexts'
complete -c envsec -n '__envsec_using_command trap; and not __fish_seen_subcommand_from add rm' -f -a 'add rm'
complete -c envsec -n '__envsec_using_command trap; and __fish_seen_subcommand_from add' -l template -x -a 'aws github stripe postgres'
complete -c envsec -n '__envsec_using_command trap; and __fish_seen_subcommand_from add' -l stdin -d 'Read AWS canary JSON'

# alerts
complete -c envsec -n __envsec_needs_command -a alerts -d 'Show and change how envsec alerts you'
complete -c envsec -n '__envsec_using_command alerts; and not __fish_seen_subcommand_from desktop webhook scramble restore test log' -f -a 'desktop webhook scramble restore test log'
complete -c envsec -n '__envsec_using_command alerts; and __fish_seen_subcommand_from desktop' -f -a 'window banner off'
complete -c envsec -n '__envsec_using_command alerts; and __fish_seen_subcommand_from scramble' -f -a 'on off'
complete -c envsec -n '__envsec_using_command alerts; and __fish_seen_subcommand_from webhook' -l remove -d 'Remove the webhook'

# cmd subcommands
complete -c envsec -n '__envsec_using_command cmd; and __envsec_cmd_needs_sub' -a run -d 'Run a saved command'
complete -c envsec -n '__envsec_using_command cmd; and __envsec_cmd_needs_sub' -a search -d 'Search saved commands'
complete -c envsec -n '__envsec_using_command cmd; and __envsec_cmd_needs_sub' -a list -d 'List saved commands'
complete -c envsec -n '__envsec_using_command cmd; and __envsec_cmd_needs_sub' -a delete -d 'Delete a saved command'

# cmd run / cmd delete — complete with saved command names
complete -c envsec -n '__envsec_cmd_using_sub run' -x -a '(__envsec_commands)' -d 'Saved command'
complete -c envsec -n '__envsec_cmd_using_sub run' -l quiet -s q -d 'Suppress output'
complete -c envsec -n '__envsec_cmd_using_sub run' -l inject -s i -d 'Inject all secrets as env vars'
complete -c envsec -n '__envsec_cmd_using_sub delete' -x -a '(__envsec_commands)' -d 'Saved command'

# cmd search
complete -c envsec -n '__envsec_cmd_using_sub search' -l name -s n -d 'Search names only'
complete -c envsec -n '__envsec_cmd_using_sub search' -l command -s m -d 'Search commands only'
`.trimStart();
