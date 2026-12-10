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
