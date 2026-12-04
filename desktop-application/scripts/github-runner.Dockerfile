# syntax=docker/dockerfile:1
FROM ubuntu:22.04

ARG RUNNER_VERSION=2.338.2
ARG RUNNER_SHA256=baebf204307bac6193480852732f0aba2ae97b6c5597c244f4d5558390147c40

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install --no-install-recommends -y \
        build-essential ca-certificates curl git libasound2 libatk-bridge2.0-0 libcurl4 \
        libgbm1 libgtk-3-0 libicu70 libkrb5-3 liblttng-ust1 libnss3 libssl3 \
        patchelf python3 tk xauth xvfb xz-utils zlib1g

WORKDIR /runner
RUN curl --fail --silent --show-error --location \
        "https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/actions-runner-linux-x64-${RUNNER_VERSION}.tar.gz" \
        --output runner.tar.gz \
    && echo "${RUNNER_SHA256}  runner.tar.gz" | sha256sum --check \
    && tar -xzf runner.tar.gz \
    && rm runner.tar.gz \
    && useradd --create-home builder \
    && mkdir -p /opt/hostedtoolcache \
    && chown -R builder:builder /runner /opt/hostedtoolcache

ENV AGENT_TOOLSDIRECTORY=/opt/hostedtoolcache
USER builder
