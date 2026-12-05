#!/usr/bin/env bash

set -euo pipefail

cd "${1:?Pass the directory containing verified release files}"
tag="v${VERSION:?Pass a release version}"
repo=${GITHUB_REPOSITORY:?GitHub repository is required}
commit=${GITHUB_SHA:?GitHub commit is required}
marker='<!-- sheetmind-managed-release:'
ownership="$marker$commit -->"

assets=(
  "SheetMind-$VERSION-windows-x64-setup.exe"
  "SheetMind-$VERSION-linux-x86_64.AppImage"
  "SheetMind-$VERSION-web-preview-linux-amd64.tar.gz"
  "SheetMind-$VERSION-desktop-preview-linux-amd64.tar.gz"
)
if [[ "$PLATFORM" == all ]]; then
  assets+=("SheetMind-$VERSION-macos-arm64.dmg" "SheetMind-$VERSION-macos-x64.dmg")
fi

for asset in "${assets[@]}"; do
  if [[ ! -s "$asset" ]] || (( $(stat -c %s "$asset") >= 2147483648 )); then
    echo "Missing, empty, or too large for GitHub Releases: $asset" >&2
    exit 1
  fi
done
sha256sum "${assets[@]}" > SHA256SUMS
assets+=(SHA256SUMS)

managed_releases=$(gh api --paginate "repos/$repo/releases?per_page=100" | jq -s 'add // []')
previous_tags=$(jq -r --arg marker "$marker" --arg tag "$tag" '.[] |
  select(.tag_name != $tag and (.draft | not) and (.body // "" | contains($marker))) |
  select(.tag_name | test("^v[0-9]+\\.[0-9]+\\.[0-9]+$")) | .tag_name' <<< "$managed_releases")
highest_tag=$(printf '%s\n%s\n' "$previous_tags" "$tag" | sort -V | tail -n 1)
if [[ "$highest_tag" != "$tag" ]]; then
  echo "A newer SheetMind release already exists: $highest_tag" >&2
  exit 1
fi

release=$(jq -c --arg tag "$tag" '.[] | select(.tag_name == $tag)' <<< "$managed_releases")
if [[ -z "$release" ]]; then
  existing_tag=$(git ls-remote --refs origin "refs/tags/$tag")
  if [[ -n "$existing_tag" ]]; then
    echo "A tag already exists without a workflow-managed release: $tag" >&2
    exit 1
  fi
  gh release create "$tag" --repo "$repo" --target "$commit" --title "SheetMind $VERSION" \
    --draft --notes "Installers and runnable Docker previews for SheetMind $VERSION. Verify the downloads with SHA256SUMS.

$ownership"
  release_id=$(gh release view "$tag" --repo "$repo" --json databaseId --jq .databaseId)
  draft=true
else
  if ! jq -e --arg ownership "$ownership" '(.body // "") | contains($ownership)' <<< "$release" > /dev/null; then
    echo "Release $tag belongs to a different build or was created outside this workflow." >&2
    exit 1
  fi
  release_id=$(jq -r .id <<< "$release")
  draft=$(jq -r .draft <<< "$release")
fi

if [[ "$draft" == true ]]; then
  gh release upload "$tag" --repo "$repo" --clobber "${assets[@]}"
fi

expected=$(sha256sum "${assets[@]}" | awk '{ print $2 " sha256:" $1 }' | LC_ALL=C sort)
uploaded=$(gh api "repos/$repo/releases/$release_id/assets" \
  --jq '.[] | select(.state == "uploaded") | "\(.name) \(.digest)"' | LC_ALL=C sort)
if [[ "$uploaded" != "$expected" ]]; then
  echo "The GitHub release assets do not match the verified files for $tag." >&2
  exit 1
fi

if [[ "$draft" == true ]]; then
  gh release edit "$tag" --repo "$repo" --draft=false --latest
fi

while IFS= read -r previous; do
  if [[ -n "$previous" ]]; then
    gh release delete "$previous" --repo "$repo" --cleanup-tag --yes
  fi
done <<< "$previous_tags"
