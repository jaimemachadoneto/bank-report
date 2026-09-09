{
  pkgs,
  lib,
  config,
  ...
}:
let
  cfg = config.base;

  # Every verb always exists, even with nothing wired up for the project's
  # stack, so `check` or `run` is never a "command not found" surprise.
  mkTask = verb: cmds: {
    exec =
      if cmds == [ ] then
        ''
          printf '\033[2mnothing wired up for `%s` in this project\033[0m\n' ${lib.escapeShellArg verb}
        ''
      else
        ''
          set -eu
          ${lib.concatMapStringsSep "\n" (c: ''
            printf '\033[1;34m▸\033[0m %s\n' ${lib.escapeShellArg c}
            ${c}
          '') cmds}
        '';
  };

  taskOption =
    verb: description:
    lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      inherit description;
      example = [ "echo hello" ];
    };
in
{
  options.base = {
    commands = {
      fmt = taskOption "fmt" "Shell commands run by `fmt`: format all code in place.";
      lint = taskOption "lint" "Shell commands run by `lint`: static analysis and type checks.";
      check = taskOption "check" "Shell commands run by `check`: the test suite. Named `check` rather than `test` because `test` is a POSIX shell builtin and would shadow the script.";
      build = taskOption "build" "Shell commands run by `build`: produce build artifacts.";
      run = taskOption "run" "Shell commands run by `run`: start the application.";
    };

    stacks = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Language stacks active in this project. Each language module appends its own name; used by the shell banner and `base list`.";
    };
  };

  config = {
    # Language modules append to base.commands, so a project mixing Go and Node
    # gets both languages' work from one `check`.
    scripts = {
      fmt = mkTask "fmt" cfg.commands.fmt;
      lint = mkTask "lint" cfg.commands.lint;
      check = mkTask "check" cfg.commands.check;
      build = mkTask "build" cfg.commands.build;
      run = mkTask "run" cfg.commands.run;
    };

    # `devenv test` runs the same suite CI does.
    enterTest = lib.mkIf (cfg.commands.check != [ ]) ''
      check
    '';

    env.BASE_STACKS = lib.concatStringsSep "," cfg.stacks;

    enterShell = ''
      # `base` on PATH in every project shell, so `base doctor` or a re-link
      # works without returning to the workspace root. toString keeps this a
      # real filesystem path rather than copying the tree into the nix store.
      case ":$PATH:" in
        *":${toString ./..}/bin:"*) ;;
        *) export PATH="${toString ./..}/bin:$PATH" ;;
      esac

      # Keep the shared Claude config current on entry. This relinks only
      # .claude/, never a devenv file: nothing under .claude is a devenv input
      # or a direnv watch, so it cannot retrigger the shell it runs in. Stack
      # wiring still needs an explicit `base sync`, since devenv.local.nix is
      # a watched input. Set BASE_NO_SYNC=1 to skip.
      if [ -z "''${BASE_NO_SYNC:-}" ] && [ -x "${toString ./..}/bin/base" ]; then
        # devenv does not forward a child process's stdout from enterShell, so
        # capture the report and print it with the shell's own printf.
        base_msg="$("${toString ./..}/bin/base" sync-claude "$DEVENV_ROOT" 2>/dev/null || true)"
        [ -n "$base_msg" ] && printf '%s\n' "$base_msg"
        unset base_msg
      fi

      if [ -n "''${BASE_STACKS:-}" ]; then
        printf '\033[2m%s\033[0m \033[2m·\033[0m \033[2m%s\033[0m\n' \
          "''${DEVENV_ROOT##*/}" "$BASE_STACKS"
      fi
    '';
  };
}
