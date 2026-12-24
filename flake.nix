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
        formatter = treefmt.config.build.wrapper;
        checks = {
          formatting = treefmt.config.build.check self;
          git-hooks = hooks;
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
