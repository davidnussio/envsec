export const bashCompletions = (bin: string): string =>
  `
# Query envsec for dynamic values, against the database given with --db.
# db_val is a local of _envsec_completions.
_envsec_complete() {
    if [[ -n "$db_val" ]]; then
        ${bin} __complete "$@" --db "\${db_val/#\\~/$HOME}" 2>/dev/null
    else
        ${bin} __complete "$@" 2>/dev/null
    fi
}

_envsec_completions() {
    local i word cur prev opts cmd subcmd context_val db_val reply_prefix
    COMPREPLY=()
    cur="\${COMP_WORDS[COMP_CWORD]}"
    prev="\${COMP_WORDS[COMP_CWORD-1]}"
    cmd=""
    subcmd=""
    context_val=""
    db_val=""
    reply_prefix=""

    # --opt=value: bash >= 4 splits it into "--opt" "=" "value" when "=" is
    # in COMP_WORDBREAKS (the default); bash 3.2 keeps one word. Readline
    # only replaces the text after "=" unless "=" was removed from the breaks.
    if [[ "$cur" == "=" ]]; then
        cur=""
    elif [[ "$prev" == "=" ]]; then
        prev="\${COMP_WORDS[COMP_CWORD-2]}"
    elif [[ "$cur" == --*=* ]]; then
        prev="\${cur%%=*}"
        cur="\${cur#*=}"
        if [[ "$COMP_WORDBREAKS" != *=* ]]; then
            reply_prefix="$prev="
        fi
    fi

    # Detect current subcommand, --context and --db values
    for ((i=1; i < COMP_CWORD; i++)); do
        word="\${COMP_WORDS[i]}"
        case "$word" in
            -c|--context|--db)
                if [[ "\${COMP_WORDS[i+1]}" == "=" ]]; then
                    ((i++))
                fi
                if [[ "$word" == "--db" ]]; then
                    db_val="\${COMP_WORDS[i+1]}"
                else
                    context_val="\${COMP_WORDS[i+1]}"
                fi
                ((i++))
                continue
                ;;
            --context=*)
                context_val="\${word#--context=}"
                continue
                ;;
            --db=*)
                db_val="\${word#--db=}"
                continue
                ;;
        esac
        if [[ -z "$cmd" ]]; then
            case "$word" in
                add|get|delete|del|search|list|run|env|env-file|load|rescue|cmd|audit|share|rename|move|copy|secret|file|shell|tui|doctor|trap|alerts)
                    cmd="$word"
                    ;;
            esac
        elif [[ "$cmd" == "cmd" && -z "$subcmd" ]]; then
            case "$word" in
                run|search|list|delete)
                    subcmd="$word"
                    ;;
            esac
        elif [[ "$cmd" == "file" && -z "$subcmd" ]]; then
            case "$word" in
                add|list|export|rm)
                    subcmd="$word"
                    ;;
            esac
        fi
    done

    # Also check ENVSEC_CONTEXT env var
    if [[ -z "$context_val" && -n "$ENVSEC_CONTEXT" ]]; then
        context_val="$ENVSEC_CONTEXT"
    fi

    # Complete --context / -c values with dynamic contexts
    if [[ "$prev" == "-c" || "$prev" == "--context" ]]; then
        local contexts
        contexts="$(_envsec_complete contexts)"
        COMPREPLY=( $(compgen -P "$reply_prefix" -W "$contexts" -- "$cur") )
        return 0
    fi

    # Complete --to / -t values with dynamic contexts (move/copy)
    if [[ "$prev" == "-t" || "$prev" == "--to" ]]; then
        local contexts
        contexts="$(_envsec_complete contexts)"
        COMPREPLY=( $(compgen -P "$reply_prefix" -W "$contexts" -- "$cur") )
        return 0
    fi

    if [[ "$cmd" == "trap" && "$prev" == "--template" ]]; then
        COMPREPLY=( $(compgen -W "aws github stripe postgres" -- "$cur") )
        return 0
    fi

    # Complete --shell / -s values
    if [[ "$prev" == "-s" || "$prev" == "--shell" ]]; then
        COMPREPLY=( $(compgen -P "$reply_prefix" -W "bash zsh fish powershell" -- "$cur") )
        return 0
    fi

    # Complete --completions values
    if [[ "$prev" == "--completions" ]]; then
        COMPREPLY=( $(compgen -P "$reply_prefix" -W "bash zsh fish" -- "$cur") )
        return 0
    fi

    # Complete the output of file export with file paths
    if [[ "$cmd" == "file" && ( "$prev" == "-o" || "$prev" == "--output" ) ]]; then
        COMPREPLY=( $(compgen -P "$reply_prefix" -f -- "$cur") )
        return 0
    fi

    # Complete --db with file paths
    if [[ "$prev" == "--db" ]]; then
        COMPREPLY=( $(compgen -P "$reply_prefix" -f -- "$cur") )
        return 0
    fi

    # If typing an option, complete options
    if [[ "$cur" == -* ]]; then
        case "$cmd" in
            "")
                opts="-c -d -h --context --debug --json --db --completions --help --version add get delete del search list run env env-file load rescue cmd audit share rename move copy secret file shell tui doctor trap alerts"
                ;;
            add)
                opts="-v -e -h --value --expires --help"
                ;;
            get)
                opts="-q -h --quiet --help"
                ;;
            delete|del)
                opts="-y -h --yes --all --help"
                ;;
            search|list)
                opts="-h --help"
                ;;
            trap)
                opts="--template --stdin -h --help"
                ;;
            alerts)
                opts="--remove -h --help"
                ;;
            run)
                opts="-s -n -i -h --save --name --inject --help"
                ;;
            env)
                opts="-s -u -h --shell --unset --help"
                ;;
            env-file)
                opts="-o -h --output --format --help"
                ;;
            load)
                opts="-i -f -h --input --format --force --help"
                ;;
            rescue)
                opts="-i -f -h --import --force --remove-plaintext --no-gitignore --depth --help"
                ;;
            cmd)
                opts="-h --help run search list delete"
                ;;
            audit)
                opts="-w -h --within --help"
                ;;
            share)
                opts="-o -h --encrypt-to --output --help"
                ;;
            rename)
                opts="-f -h --force --help"
                ;;
            move)
                opts="-t -f -y -h --to --force --yes --all --help"
                ;;
            copy)
                opts="-t -f -y -h --to --force --yes --all --help"
                ;;
            secret)
                opts="-l -p -e -a -s -A -h --length --prefix --expires --alphanumeric --special --all-chars --show --help"
                ;;
            file)
                case "$subcmd" in
                    add)
                        opts="-n -f -h --name --kube-context --force --remove-plaintext --help"
                        ;;
                    export)
                        opts="-o -h --output --help"
                        ;;
                    rm)
                        opts="-y -h --yes --help"
                        ;;
                    *)
                        opts="-h --help add list export rm"
                        ;;
                esac
                ;;
            shell)
                opts="-s -q -h --shell --no-inherit --no-files --quiet --help"
                ;;
            tui)
                opts="-h --help"
                ;;
            doctor)
                opts="-h --help"
                ;;
        esac
        COMPREPLY=( $(compgen -W "$opts" -- "$cur") )
        return 0
    fi

    # Positional argument completions
    case "$cmd" in
        "")
            # Top-level: complete subcommands
            COMPREPLY=( $(compgen -W "add get delete del search list run env env-file load rescue cmd audit share rename move copy secret file shell tui doctor trap alerts" -- "$cur") )
            ;;
        get|delete|del|add|secret)
            # Complete secret keys if context is known
            if [[ -n "$context_val" ]]; then
                local keys
                keys="$(_envsec_complete keys "$context_val")"
                COMPREPLY=( $(compgen -W "$keys" -- "$cur") )
            fi
            ;;
        rename|move|copy)
            # Complete secret keys if context is known
            if [[ -n "$context_val" ]]; then
                local keys
                keys="$(_envsec_complete keys "$context_val")"
                COMPREPLY=( $(compgen -W "$keys" -- "$cur") )
            fi
            ;;
        trap)
            if [[ "$prev" == "trap" ]]; then
                COMPREPLY=( $(compgen -W "add rm" -- "$cur") )
            fi
            ;;
        alerts)
            if [[ "$prev" == "alerts" ]]; then
                COMPREPLY=( $(compgen -W "desktop webhook scramble restore test log" -- "$cur") )
            elif [[ "$prev" == "desktop" ]]; then
                COMPREPLY=( $(compgen -W "window banner off" -- "$cur") )
            elif [[ "$prev" == "scramble" ]]; then
                COMPREPLY=( $(compgen -W "on off" -- "$cur") )
            fi
            ;;
        cmd)
            if [[ -z "$subcmd" ]]; then
                COMPREPLY=( $(compgen -W "run search list delete" -- "$cur") )
            elif [[ "$subcmd" == "run" || "$subcmd" == "delete" ]]; then
                local cmds
                cmds="$(_envsec_complete commands)"
                COMPREPLY=( $(compgen -W "$cmds" -- "$cur") )
            fi
            ;;
        file)
            if [[ -z "$subcmd" ]]; then
                COMPREPLY=( $(compgen -W "add list export rm" -- "$cur") )
            elif [[ "$subcmd" == "add" ]]; then
                COMPREPLY=( $(compgen -f -- "$cur") )
            elif [[ "$subcmd" != "list" && -n "$context_val" ]]; then
                # Complete the names of the stored files
                local files
                files="$(_envsec_complete files "$context_val")"
                COMPREPLY=( $(compgen -W "$files" -- "$cur") )
            fi
            ;;
        env-file)
            # Complete file paths
            COMPREPLY=( $(compgen -f -- "$cur") )
            ;;
        load)
            # Complete file paths
            COMPREPLY=( $(compgen -f -- "$cur") )
            ;;
        rescue)
            # Complete directories
            COMPREPLY=( $(compgen -d -- "$cur") )
            ;;
    esac
    return 0
}

# -o nosort needs bash >= 4.4; macOS still ships bash 3.2 as /bin/bash.
complete -F _envsec_completions -o nosort -o bashdefault -o default envsec 2>/dev/null ||
    complete -F _envsec_completions -o bashdefault -o default envsec
`.trimStart();
