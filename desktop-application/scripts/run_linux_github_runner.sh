#!/usr/bin/env bash

set -euo pipefail

version=${1:-0.1.0}
if [[ ! "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
    echo 'Use a version such as 0.1.0.' >&2
    exit 1
fi
if [[ $(uname -sm) != 'Linux x86_64' ]]; then
    echo 'Use a Linux x64 machine.' >&2
    exit 1
fi

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repository=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
label="sheetmind-linux-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
image=sheetmind-actions-linux:ubuntu22.04

docker build --tag "$image" - < "$script_dir/github-runner.Dockerfile"
registration_token=$(gh api --method POST "repos/$repository/actions/runners/registration-token" --jq .token)
gh workflow run build-desktop.yml --repo "$repository" --ref main \
    -f "version=$version" -f platform=linux -f "runner_label=$label"
echo "Requested Desktop $version on $label in GitHub Actions."

printf '%s\n' "$registration_token" | docker run --rm --init -i --name "$label" \
    --cap-drop ALL --security-opt no-new-privileges --shm-size 256m "$image" \
    bash -c '
        set -euo pipefail
        IFS= read -r token
        ./config.sh --url "$1" --token "$token" --name "$2" --labels "$2" \
            --unattended --ephemeral --disableupdate --no-default-labels
        unset token
        exec ./run.sh
    ' bash "https://github.com/$repository" "$label"
