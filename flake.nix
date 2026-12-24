{
  inputs = {
    flake-utils.url = "github:numtide/flake-utils";
    git-hooks = {
      url = "github:cachix/git-hooks.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    rex-workspaces = {
      url = "github:airRnot1106/rex-workspaces/workspaces-open-base";
      inputs.nixpkgs.follows = "nixpkgs";
    };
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
      rex-workspaces,
      treefmt-nix,
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
        # Node runs the TypeScript as it is, so there is nothing to build: the sources are
        # copied under share and a wrapper points Node at the CLI entry.
        botPage = pkgs.stdenvNoCC.mkDerivation {
          pname = "bot-page";
          version = "0.1.0";
          src = ./bot-page;
          nativeBuildInputs = [ pkgs.makeWrapper ];
          dontBuild = true;
          dontConfigure = true;
          installPhase = ''
            runHook preInstall
            mkdir -p "$out/share/bot-page"
            cp -r src package.json "$out/share/bot-page/"
            if [ -d lua ]; then
              cp -r lua "$out/share/bot-page/"
            fi
            makeWrapper ${pkgs.lib.getExe pkgs.nodejs_24} "$out/bin/bot-page" \
              --add-flags "$out/share/bot-page/src/cli.ts"
            runHook postInstall
          '';
          meta.mainProgram = "bot-page";
        };
        treefmt = treefmt-nix.lib.evalModule pkgs {
          projectRootFile = "flake.nix";
          programs.nixfmt.enable = true;
          programs.stylua.enable = true;
          programs.shfmt.enable = true;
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
            gitleaks.enable = true;
            jactionlint = {
              enable = true;
              entry = "${pkgs.lib.getExe pkgs.jactionlint} --shellcheck=${pkgs.lib.getExe pkgs.shellcheck}";
              files = "^\\.github/workflows/";
              types = [ "yaml" ];
            };
          };
        };
      in
      {
        # init.lua loads the plugin through a result link: nix build .#rex-workspaces -o result
        packages.rex-workspaces = rex-workspaces.packages.${system}.default;
        packages.bot-page = botPage;
        formatter = treefmt.config.build.wrapper;
        checks = {
          formatting = treefmt.config.build.check self;
          git-hooks = hooks;
          bot-page =
            pkgs.runCommand "bot-page-tests"
              {
                nativeBuildInputs = [
                  pkgs.nodejs_24
                  pkgs.sqlite
                  pkgs.luajit
                ];
              }
              ''
                cp -r ${./bot-page} bot-page
                chmod -R u+w bot-page
                cd bot-page
                export HOME="$TMPDIR"
                node --test
                luajit test/markdown.test.lua
                touch "$out"
              '';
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
