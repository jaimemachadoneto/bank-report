{ pkgs, ... }:
{
  # The shared stacks come from the devbase input in devenv.yaml.
  # This repo builds its own shell without the surrounding workspace.
  # `base link bank-report` regenerates devenv.stacks.nix.
  imports = [
    ./devenv.stacks.nix
  ];

  name = "bank-report";

  base.node.packageManager = "pnpm";

  # node:22-bookworm-slim is the runtime image, and better-sqlite3 ships
  # prebuilds per Node ABI. One Node major everywhere.
  languages.javascript.package = pkgs.nodejs_22;

  packages = with pkgs; [
    # node-gyp fallback if a better-sqlite3 prebuild is ever missing for this
    # platform. Unused on the happy path; cheap insurance.
    python3
    # the CLI, to inspect app.db by hand
    sqlite
    # Playwright's downloaded browsers are not patched for NixOS, so the smoke
    # tests drive this one via PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.
    chromium
  ];

  env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
  env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = "${pkgs.chromium}/bin/chromium";
}
