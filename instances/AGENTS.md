# Instance working copies

`instances/` holds local working copies of the deployment repositories of the
instances of `sklein-bibliography-corpus-indexer`.

## Rules

- Each subdirectory of `instances/` is an independent Git and Jujutsu repository
  with its own remote. This repository ignores its content.
- This repository versions only this file, `instances/.gitignore` and
  `instances/.ignore`. Do not add an instance name or instance content to a
  tracked file.
- Discover the local instances with `ls instances/`. Do not keep a list.
- Read the `AGENTS.md` of an instance before working in it. Its deployment rules
  apply, in particular the announce-and-wait rule for `deploy` and `destroy`.
- The remote repository is the source of truth. The local copy is not a backup.
  Do not run `git clean -ffdx` in the source repository.
- The root `mise.toml` declares this directory as a monorepo with
  `config_roots = ["instances/*"]`. From the source repository root, list the
  tasks with `mise tasks --all` and run an instance task with
  `mise //instances/<domain>:<task>`. From inside an instance, a bare task name
  such as `mise run deploy` resolves to the instance task; a task of the source
  repository needs its `//:` path. The instance has its own `mise.toml` and
  `fnox.toml`; the source configuration is still inherited and the instance
  overrides tools and environment variables of the same name.
- `instances/` is local to the current working copy. Other Jujutsu workspaces
  need their own clone, or a symlink to a shared clone.
- `ripgrep` ignores the instances through `instances/.gitignore`. The
  `instances/.ignore` file unignores the direct child directories so that
  `rg --files instances` works. Each instance's own `.gitignore` and `.ignore`
  rules still apply inside.

## Add an instance

Clone the deployment repository into `instances/<domain>/` with its own `.git`
and `.jj` files. For example, run `jj git clone <url> instances/<domain>`, or run
`git clone <url> instances/<domain>` and `jj git init --colocate`.

The instances stay separate repositories because the source repository is public
and the deployment repositories are private. Git submodules do not fit Jujutsu.
