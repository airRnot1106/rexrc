{
  inputs = {
    flake-utils.url = "github:numtide/flake-utils";
    git-hooks = {
      url = "github:cachix/git-hooks.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    treefmt-nix = {
      url = "github:numtide/treefmt-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
      git-hooks,
      treefmt-nix,
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
        treefmt = treefmt-nix.lib.evalModule pkgs {
          projectRootFile = "flake.nix";
          programs.nixfmt.enable = true;
          programs.stylua.enable = true;
          programs.shfmt.enable = true;
        };
        orca-bots-test = pkgs.writeShellApplication {
          name = "orca-bots-test";
          runtimeInputs = [
            pkgs.bash
            pkgs.coreutils
            pkgs.gnugrep
          ];
          text = ''
            for case in rex-new rex-kill git-worktree orchestration-send no-close-task; do
              if findings=$(bash bin/check-orca-bots "tests/orca-bots/$case"); then
                echo "check-orca-bots passed tests/orca-bots/$case, which breaks one rule" >&2
                exit 1
              fi
              if [ "$(printf '%s\n' "$findings" | wc -l)" -ne 1 ]; then
                printf 'check-orca-bots should find exactly one problem in tests/orca-bots/%s:\n%s\n' "$case" "$findings" >&2
                exit 1
              fi
            done
            bash bin/check-orca-bots tests/orca-bots/current
            bash bin/check-orca-bots tests/orca-bots/no-rex
          '';
        };
        hooks = git-hooks.lib.${system}.run {
          src = self;
          hooks = {
            treefmt = {
              enable = true;
              package = treefmt.config.build.wrapper;
            };
            luacheck.enable = true;
            shellcheck = {
              enable = true;
              excludes = [ "^\\.envrc$" ];
            };
            orca-bots = {
              enable = true;
              entry = pkgs.lib.getExe orca-bots-test;
              files = "^(bin/check-orca-bots|tests/orca-bots/)";
              pass_filenames = false;
            };
            gitleaks.enable = true;
            jactionlint = {
              enable = true;
              entry = "${pkgs.lib.getExe pkgs.jactionlint} --shellcheck=${pkgs.lib.getExe pkgs.shellcheck}";
              files = "^\\.github/workflows/";
              types = [ "yaml" ];
            };
            rex-config = {
              enable = true;
              entry = "rex config check init.lua";
              always_run = true;
              pass_filenames = false;
            };
          };
        };
      in
      {
        formatter = treefmt.config.build.wrapper;
        checks = {
          formatting = treefmt.config.build.check self;
          # rex is not packaged in Nix, so its hook only runs on real commits.
          # TODO: Once https://github.com/NixOS/nixpkgs/pull/597185 reaches nixpkgs-unstable,
          # allow the unfree rex-server package, run the hook with it, and remove this SKIP.
          # The hook will then check against the Rex version in flake.lock, not Rex.app's.
          git-hooks = hooks.overrideAttrs { SKIP = "rex-config"; };
        };
        devShells.default = pkgs.mkShell {
          inherit (hooks) shellHook;
          packages = [
            treefmt.config.build.wrapper
            pkgs.luaPackages.luacheck
            pkgs.lua-language-server
          ];
        };
      }
    );
}
