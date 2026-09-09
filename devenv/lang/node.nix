{
  pkgs,
  lib,
  config,
  ...
}:
let
  cfg = config.base.node;
  pm = cfg.packageManager;

  # Only npm and pnpm understand --if-present, so guard on package.json instead
  # and keep the script's real exit code. Node is always in this shell.
  guarded =
    script:
    "if node -e 'const s=(require(\"./package.json\").scripts||{});process.exit(s[process.argv[1]]?0:1)' "
    + lib.escapeShellArg script
    + " 2>/dev/null; then ${pm} run "
    + lib.escapeShellArg script
    + "; else echo \"no '${script}' script in package.json\"; fi";
in
{
  imports = [ ../base.nix ];

  options.base.node = {
    packageManager = lib.mkOption {
      type = lib.types.enum [
        "npm"
        "pnpm"
        "yarn"
        "bun"
      ];
      default = "pnpm";
      description = "Package manager for this project. Only the chosen one is added to the shell.";
    };
    typescript = lib.mkEnableOption "TypeScript toolchain" // {
      default = true;
    };
  };

  config = {
    base.stacks = [ "node" ];

    languages.javascript = {
      enable = true;
      npm.enable = pm == "npm";
      pnpm.enable = pm == "pnpm";
      yarn.enable = pm == "yarn";
      bun.enable = pm == "bun";
    };

    languages.typescript.enable = cfg.typescript;

    base.commands = {
      fmt = [ (guarded "format") ];
      lint = [ (guarded "lint") ];
      check = [ (guarded "test") ];
      build = [ (guarded "build") ];
      run = [ (guarded "dev") ];
    };
  };
}
