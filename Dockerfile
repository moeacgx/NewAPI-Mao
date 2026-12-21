FROM oven/bun:1@sha256:0733e50325078969732ebe3b15ce4c4be5082f18c4ac1a0f0ca4839c2e4e42a7 AS builder

WORKDIR /build/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY ./web ./
COPY ./VERSION /build/VERSION
RUN DISABLE_ESLINT_PLUGIN='true' VITE_REACT_APP_VERSION=$(cat /build/VERSION) bun run build

FROM oven/bun:1@sha256:0733e50325078969732ebe3b15ce4c4be5082f18c4ac1a0f0ca4839c2e4e42a7 AS builder-classic

WORKDIR /build/classic
COPY web/classic/package.json web/classic/bun.lock ./
RUN bun install --frozen-lockfile
COPY ./web/classic ./
COPY web/shared/channel-impact.jsx /build/shared/channel-impact.jsx
COPY web/src/features/supplier-applications/draft-security.ts /build/src/features/supplier-applications/draft-security.ts
COPY ./web/shared /build/shared
COPY ./VERSION /build/VERSION
RUN VITE_REACT_APP_VERSION=$(cat /build/VERSION) bun run build

FROM golang:1.26.1-alpine@sha256:2389ebfa5b7f43eeafbd6be0c3700cc46690ef842ad962f6c5bd6be49ed82039 AS builder2
ENV GO111MODULE=on CGO_ENABLED=0 GOWORK=off

ARG TARGETOS
ARG TARGETARCH
ENV GOOS=${TARGETOS:-linux} GOARCH=${TARGETARCH:-amd64}
ENV GOEXPERIMENT=greenteagc

WORKDIR /build

ADD go.mod go.sum ./
# relaykit is a local submodule referenced via replace; its go.mod must be
# present for go mod download to resolve the main module graph.
ADD relaykit/go.mod ./relaykit/go.mod
ADD relaykit/go.sum ./relaykit/go.sum
RUN go mod download

COPY . .
COPY --from=builder /build/web/dist ./web/dist
COPY --from=builder-classic /build/classic/dist ./web/classic/dist
RUN go build -ldflags "-s -w -X 'github.com/QuantumNous/new-api/common.Version=$(cat VERSION)'" -o new-api

FROM debian:bookworm-slim@sha256:f06537653ac770703bc45b4b113475bd402f451e85223f0f2837acbf89ab020a AS builder-repack
ARG PG_REPACK_VERSION=1.5.3
ARG PG_REPACK_SHA256=9439892c0b7c7575677f61133e5692f3e8cfd5c6688c5db4fb202320c668c745
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential ca-certificates curl libpq-dev libreadline-dev liblz4-dev libzstd-dev postgresql-server-dev-15 zlib1g-dev \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /build
RUN curl -fsSL -o repack.tar.gz "https://github.com/reorg/pg_repack/archive/refs/tags/ver_${PG_REPACK_VERSION}.tar.gz" \
    && echo "${PG_REPACK_SHA256}  repack.tar.gz" | sha256sum -c - \
    && tar -xzf repack.tar.gz \
    && make -C "pg_repack-ver_${PG_REPACK_VERSION}/bin" \
    && mkdir -p /out \
    && install -m 0755 "pg_repack-ver_${PG_REPACK_VERSION}/bin/pg_repack" /out/pg_repack \
    && /out/pg_repack --version

FROM debian:bookworm-slim@sha256:f06537653ac770703bc45b4b113475bd402f451e85223f0f2837acbf89ab020a

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata libasan8 wget libpq5 \
    && rm -rf /var/lib/apt/lists/* \
    && update-ca-certificates

COPY --from=builder2 /build/new-api /
COPY --from=builder-repack /out/pg_repack /usr/local/bin/pg_repack
RUN /usr/local/bin/pg_repack --version
COPY LICENSE NOTICE THIRD-PARTY-LICENSES.md /licenses/
EXPOSE 3000
WORKDIR /data
ENTRYPOINT ["/new-api"]
