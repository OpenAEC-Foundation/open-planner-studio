# How to work in Open Planner Studio

- Code explains itself. Say it with a name, a type or a test. No
  comments: if code needs one to be understood, rewrite the code.
- CI stays small: short to run, little compute. A check earns its place
  by catching a fault that would reach users. Before you add one, find
  one it replaces.
- Main is always releasable: the weekly job ships whatever is on it.
  Unfinished work that users can see stays behind a feature flag.
- A release goes only through the `release` skill. A tag you push
  yourself rolls out to all users and cannot be undone.
