# Instance working copies

`instances/` holds local working copies of the deployment repositories of the
instances of `sklein-bibliography-corpus-indexer`.

## Rules

- Each subdirectory of `instances/` is an independent Git and Jujutsu repository
  with its own remote. This repository ignores its content.
- This repository versions only this file, `instances/.gitignore`,
  `instances/.ignore` and `instances/.miserc.toml`. Do not add an instance name
  or instance content to a tracked file.
- Discover the local instances with `ls instances/`. Do not keep a list.
- Read the `AGENTS.md` of an instance before working in it. Its deployment rules
  apply, in particular the announce-and-wait rule for `deploy` and `destroy`.
- The remote repository is the source of truth. The local copy is not a backup.
  Do not run `git clean -ffdx` in the source repository.
- The root `mise.toml` declares this directory as a monorepo with
  `config_roots = ["instances/*"]`. From the source repository root, list the
  tasks with `mise tasks --all` and run an instance task with
  `mise //instances/<domain>:<task>`. `instances/.miserc.toml` hides the source
  repository `mise.toml` and `mise.local.toml` when mise runs inside an
  instance, so the instance uses only its own project configuration, tasks,
  tools and environment there, and the source tasks are not loaded. From the
  source repository root, the `//` path still layers the source configuration
  onto the instance configuration; run the task from inside the instance
  directory instead when the instance must stay isolated.
  `mise -C instances/<domain> ...` also reads `instances/.miserc.toml` with
  mise 2026.12.18 or later; earlier versions do not.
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
