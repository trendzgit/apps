// Single source of truth for remote model mirrors.
//
// Pinned to commit SHAs, not `@main`, so an upstream change cannot silently change what the game
// loads. The SHAs were resolved with `git ls-remote` and sample files were confirmed to return 200.
// To update: resolve the new commit, re-verify a few files, then change the SHA here (and only here).
// The Node asset scripts import these constants too, so they stay in step with the runtime.

export const KENNEY_LIBRARY_BASE =
  'https://cdn.jsdelivr.net/gh/Hidencod/tge-assets@e5bd31ec8b339b25d66dd5816a21dd517bd1ae87/';

export const NATURE_ASSET_BASE =
  'https://cdn.jsdelivr.net/gh/anandin/the-wild-between@001ecddebd9a5ed64cfadcccde0daf9342397a1b/assets/quaternius-nature/';
