# syntax=docker/dockerfile:1
#
# Paprika in one image: the Go server (MCP + HTTP/WS + SQLite), the web app (apps/web), the
# Rust/WASM renderer (crates/render) and its native render sidecar (paprika-render, ADR 0012), which
# draws `render_screenshot` and the raster exports, and the team sync sidecar (crates/sync). No
# browser. See docs/en-US/docker.md.
#
#   docker build -t paprika .
#   docker run --rm -p 127.0.0.1:4777:4777 -v paprika-data:/data paprika
#
# One image on distroless/static (no shell, no package manager, no libc). The `slim` target is
# the same image, kept as a name for builds that still pass --target slim.
#
# linux/amd64 and linux/arm64 (PAP-A-200). Every stage that compiles runs on the build machine
# ($BUILDPLATFORM) and cross-compiles to $TARGETARCH: the WASM and the web app do not depend on the
# target, Go cross-compiles with GOARCH, and the Rust sidecars build for <arch>-unknown-linux-musl
# with the Debian cross gcc. Only the last stage is per target, and it has no RUN, so no emulation:
#   docker buildx build --platform linux/amd64,linux/arm64 .
#
# Every base image is pinned by digest (the tag stays in front of it so Dependabot can bump both);
# downloads are pinned by checksum. Versions that move together (docs/en-US/docker.md): Node 26 +
# pnpm from package.json `packageManager`, Go minor from go.mod, wasm-bindgen from
# crates/render/Cargo.toml (checked below).
# To swap a base image (a mirror, an internal registry), pass the full pinned reference:
#   docker buildx build --build-context ubuntu:26.04@sha256:<digest>=docker-image://<other> .

# ------------------------------------------------------------------ downloads (checksum-pinned)
# wasm-bindgen runs on the build machine, so there is one download per build architecture.
# Must match `wasm-bindgen = "=…"` in crates/render/Cargo.toml; the x86_64 release and checksum are the
# ones of .github/actions/setup-rust-wasm (bump them together).
FROM scratch AS wasm-bindgen-tgz
ARG WASM_BINDGEN_VERSION=0.2.130
ADD --checksum=sha256:9687f3bb551b9f66f37ed32a40d7913a00f7962db653054e56857bc306c3227f \
    https://github.com/wasm-bindgen/wasm-bindgen/releases/download/${WASM_BINDGEN_VERSION}/wasm-bindgen-${WASM_BINDGEN_VERSION}-x86_64-unknown-linux-musl.tar.gz \
    /wasm-bindgen-amd64.tgz
ADD --checksum=sha256:99ffc93ce80081b91632e2b539b782821a8f3439ab0fddc645287462b2f55d3d \
    https://github.com/wasm-bindgen/wasm-bindgen/releases/download/${WASM_BINDGEN_VERSION}/wasm-bindgen-${WASM_BINDGEN_VERSION}-aarch64-unknown-linux-musl.tar.gz \
    /wasm-bindgen-arm64.tgz

FROM scratch AS pnpm-tgz
# Must match `packageManager` in package.json (checked in the `web` stage); the checksum is the
# sha256 of https://registry.npmjs.org/pnpm/-/pnpm-<version>.tgz. Bump the two together.
ARG PNPM_VERSION=10.0.0
ADD --checksum=sha256:43abf6e720fb7bc53c591b0862605c7d323d0a9d2dd33bcac07b062e13cf4948 \
    https://registry.npmjs.org/pnpm/-/pnpm-${PNPM_VERSION}.tgz /pnpm.tgz

# ------------------------------------------------------------------ WASM renderer (crates/render)
FROM --platform=$BUILDPLATFORM rust:1.100-slim-trixie@sha256:391b75c3f92c9be38199a8c5b93a4e05394f1b33e288aac99f327706f918a578 AS wasm
ARG BUILDARCH
ARG WASM_BINDGEN_VERSION=0.2.130
ARG SOURCE_DATE_EPOCH=0
ENV SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH} \
    CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="-C target-feature=+simd128 --remap-path-prefix=/usr/local/cargo=/cargo --remap-path-prefix=/src=/src"
RUN --mount=type=bind,from=wasm-bindgen-tgz,source=/,target=/tmp/wasm-bindgen \
    tar -xzf "/tmp/wasm-bindgen/wasm-bindgen-${BUILDARCH}.tgz" -C /usr/local/bin --strip-components=1 --wildcards \
      "wasm-bindgen-${WASM_BINDGEN_VERSION}-*-unknown-linux-musl/wasm-bindgen" \
 && rustup target add wasm32-unknown-unknown
WORKDIR /src/crates/render
# .cargo/config.toml turns on WASM SIMD (`+simd128`): it must be in the layer that compiles the
# dependencies too, or their code would differ from the final build's.
COPY crates/render/.cargo/ .cargo/
COPY crates/render/Cargo.toml crates/render/Cargo.lock crates/render/build.rs ./
RUN want="$(sed -n 's/^wasm-bindgen = "=\([0-9.]*\)".*/\1/p' Cargo.toml)" \
 && [ "$want" = "$WASM_BINDGEN_VERSION" ] \
 || { echo "WASM_BINDGEN_VERSION=$WASM_BINDGEN_VERSION but Cargo.toml pins $want"; exit 1; }
# Dependencies first, against an empty crate: this layer is rebuilt only when Cargo.toml/Cargo.lock
# change, so a source edit recompiles just paprika-render (cargo's `target/` lives in the layer, not in
# a cache mount, so the layer cache of CI restores it too).
RUN mkdir src && : > src/lib.rs \
 && cargo build --locked --release --target wasm32-unknown-unknown \
 && cargo clean --release --target wasm32-unknown-unknown -p paprika-render \
 && rm -rf src
COPY crates/render/src/ src/
RUN touch src/lib.rs \
 && cargo build --locked --release --target wasm32-unknown-unknown \
 && wasm-bindgen --target web --out-dir /out \
      target/wasm32-unknown-unknown/release/paprika_render.wasm

# ------------------------------------------------------------------ team sync sidecar (crates/sync)
# Static musl binary, so it needs no libc next to it (ADR 0004). Symbols stripped and build paths
# remapped through cargo's environment, so crates/sync/Cargo.toml stays as it is.
FROM --platform=$BUILDPLATFORM rust:1.100-slim-trixie@sha256:391b75c3f92c9be38199a8c5b93a4e05394f1b33e288aac99f327706f918a578 AS sync
ARG SOURCE_DATE_EPOCH=0
ENV SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH} \
    CARGO_PROFILE_RELEASE_STRIP=symbols \
    RUSTFLAGS="--remap-path-prefix=/usr/local/cargo=/cargo --remap-path-prefix=/src=/src"
SHELL ["/bin/bash", "-euo", "pipefail", "-c"]
ARG TARGETARCH
ARG BUILDARCH
# /cargo-target.env names the musl target of $TARGETARCH and, when it differs from the build machine,
# points cargo and the cc crate (ring, blake3) at the Debian cross gcc for it.
# hadolint ignore=DL3008,SC2086
RUN case "$TARGETARCH" in amd64) arch=x86_64 deb=amd64 ;; arm64) arch=aarch64 deb=arm64 ;; *) echo "unsupported TARGETARCH=$TARGETARCH"; exit 1 ;; esac; \
    triple="$arch-unknown-linux-musl"; \
    echo "TRIPLE=$triple" > /cargo-target.env; \
    if [ "$TARGETARCH" = "$BUILDARCH" ]; then \
      pkgs=musl-tools; \
    else \
      gcc="$(echo "$arch" | tr _ -)-linux-gnu-gcc"; \
      pkgs="gcc-$(echo "$arch" | tr _ -)-linux-gnu libc6-dev-$deb-cross"; \
      under="$(echo "$triple" | tr - _)"; \
      upper="$(echo "$under" | tr '[:lower:]' '[:upper:]')"; \
      printf 'export CC_%s=%s\nexport CARGO_TARGET_%s_LINKER=%s\n' "$under" "$gcc" "$upper" "$gcc" >> /cargo-target.env; \
    fi; \
    apt-get update; \
    apt-get install -y --no-install-recommends $pkgs; \
    rm -rf /var/lib/apt/lists/*; \
    rustup target add "$triple"
WORKDIR /src/crates/sync
COPY crates/sync/Cargo.toml crates/sync/Cargo.lock ./
RUN . /cargo-target.env \
 && mkdir src && : > src/lib.rs && echo 'fn main() {}' > src/main.rs \
 && cargo build --locked --release --target "$TRIPLE" \
 && cargo clean --release --target "$TRIPLE" -p paprika-sync \
 && rm -rf src
COPY crates/sync/src/ src/
RUN . /cargo-target.env \
 && touch src/lib.rs src/main.rs \
 && cargo build --locked --release --target "$TRIPLE" \
 && install -D "target/$TRIPLE/release/paprika-sync" /out/paprika-sync

# ------------------------------------------------------------------ render sidecar (crates/render, ADR 0012)
# paprika-render: the vello_cpu painter behind an internal gRPC API on a Unix socket. Static musl
# binary like paprika-sync; build.rs compiles proto/render/v1/render.proto with protox (no protoc).
FROM --platform=$BUILDPLATFORM rust:1.100-slim-trixie@sha256:391b75c3f92c9be38199a8c5b93a4e05394f1b33e288aac99f327706f918a578 AS render
ARG SOURCE_DATE_EPOCH=0
ENV SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH} \
    CARGO_PROFILE_RELEASE_STRIP=symbols \
    RUSTFLAGS="--remap-path-prefix=/usr/local/cargo=/cargo --remap-path-prefix=/src=/src"
SHELL ["/bin/bash", "-euo", "pipefail", "-c"]
ARG TARGETARCH
ARG BUILDARCH
# /cargo-target.env names the musl target of $TARGETARCH and, when it differs from the build machine,
# points cargo and the cc crate (ring, blake3) at the Debian cross gcc for it.
# hadolint ignore=DL3008,SC2086
RUN case "$TARGETARCH" in amd64) arch=x86_64 deb=amd64 ;; arm64) arch=aarch64 deb=arm64 ;; *) echo "unsupported TARGETARCH=$TARGETARCH"; exit 1 ;; esac; \
    triple="$arch-unknown-linux-musl"; \
    echo "TRIPLE=$triple" > /cargo-target.env; \
    if [ "$TARGETARCH" = "$BUILDARCH" ]; then \
      pkgs=musl-tools; \
    else \
      gcc="$(echo "$arch" | tr _ -)-linux-gnu-gcc"; \
      pkgs="gcc-$(echo "$arch" | tr _ -)-linux-gnu libc6-dev-$deb-cross"; \
      under="$(echo "$triple" | tr - _)"; \
      upper="$(echo "$under" | tr '[:lower:]' '[:upper:]')"; \
      printf 'export CC_%s=%s\nexport CARGO_TARGET_%s_LINKER=%s\n' "$under" "$gcc" "$upper" "$gcc" >> /cargo-target.env; \
    fi; \
    apt-get update; \
    apt-get install -y --no-install-recommends $pkgs; \
    rm -rf /var/lib/apt/lists/*; \
    rustup target add "$triple"
COPY proto/ /src/proto/
COPY server/internal/export/fonts/*.ttf /src/server/internal/export/fonts/
WORKDIR /src/crates/render
COPY crates/render/Cargo.toml crates/render/Cargo.lock crates/render/build.rs ./
RUN . /cargo-target.env \
 && mkdir -p src/bin && : > src/lib.rs && echo 'fn main() {}' > src/bin/paprika-render.rs \
 && cargo build --locked --release --features server --bin paprika-render --target "$TRIPLE" \
 && cargo clean --release --target "$TRIPLE" -p paprika-render \
 && rm -rf src
COPY crates/render/src/ src/
RUN . /cargo-target.env \
 && touch src/lib.rs src/bin/paprika-render.rs \
 && cargo build --locked --release --features server --bin paprika-render --target "$TRIPLE" \
 && install -D "target/$TRIPLE/release/paprika-render" /out/paprika-render

# ------------------------------------------------------------------ web app (apps/web + packages/core)
FROM --platform=$BUILDPLATFORM node:26-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS web
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1 npm_config_update_notifier=false
# Node 25+ no longer ships corepack, so pnpm is unpacked directly from the checksum-pinned tarball
# of the `pnpm-tgz` stage (self-contained bundle, no `npm install`), whose version must match
# package.json `packageManager` (checked below). Before any repo file, so it is cached for good.
ARG PNPM_VERSION=10.0.0
RUN --mount=type=bind,from=pnpm-tgz,source=/pnpm.tgz,target=/tmp/pnpm.tgz \
    mkdir -p /pnpm/lib \
 && tar -xzf /tmp/pnpm.tgz -C /pnpm/lib --strip-components=1 \
 && chmod +x /pnpm/lib/bin/pnpm.cjs /pnpm/lib/bin/pnpx.cjs \
 && ln -s /pnpm/lib/bin/pnpm.cjs /pnpm/pnpm \
 && ln -s /pnpm/lib/bin/pnpx.cjs /pnpm/pnpx
WORKDIR /src
# Manifests first, so `pnpm install` stays cached until a dependency changes. No `pnpm fetch` +
# `--offline`: the store is a cache mount, which the layer cache of CI does not restore, so an
# offline install would fail on a cold mount.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/web/package.json apps/web/
RUN [ "pnpm@${PNPM_VERSION}" = "$(node -p 'require("./package.json").packageManager')" ] \
 || { echo "PNPM_VERSION=$PNPM_VERSION but package.json pins $(node -p 'require("./package.json").packageManager')"; exit 1; }
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prefer-offline --ignore-scripts --filter @paprika/web...
COPY packages/core/ packages/core/
COPY apps/web/ apps/web/
COPY --from=wasm /out/ apps/web/src/wasm/
# `vite build` directly: the package's `build` script would try to rebuild the WASM with cargo.
RUN pnpm --filter @paprika/core build \
 && pnpm --filter @paprika/web exec vite build \
 && test -f apps/web/dist/client/_shell.html \
 && test -n "$(find apps/web/dist/client -name '*.wasm' -print -quit)"

# ------------------------------------------------------------------ server (Go)
# The SQLite driver (ncruces/go-sqlite3) is pure Go; `nodynamic` keeps gen2brain webp/avif on WASM so purego does not
# pull libc (the image has none). GOTOOLCHAIN=local: never download a toolchain.
FROM --platform=$BUILDPLATFORM golang:1.27-trixie@sha256:0927a69e8e51ee2a7c8a9eebd81faf0dc9b363f3192a7e84f8c9b41635565f3c AS go-base
ARG TARGETARCH
ENV CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH GOTOOLCHAIN=local GOFLAGS="-mod=readonly -trimpath -buildvcs=false -tags=nodynamic"
WORKDIR /src/server

# Modules first: this layer changes only with go.mod/go.sum.
FROM go-base AS go-mod
COPY server/go.mod server/go.sum ./
RUN go mod download

# The third-party import paths of the server, one per line: the only input of the layer below, so a
# change in server code that adds no dependency leaves that layer cached.
FROM go-mod AS go-deplist
SHELL ["/bin/bash", "-euo", "pipefail", "-c"]
COPY server/ ./
RUN go list -deps -f '{{if and (not .Standard) .Module (not .Module.Main)}}{{.ImportPath}}{{end}}' ./cmd/paprika \
      | sed '/^$/d' | sort -u > /deps.txt

# The compiled dependencies stay in this layer (module and build caches), so only the server's own
# packages are compiled when its code changes.
FROM go-mod AS go-deps
COPY --from=go-deplist /deps.txt /deps.txt
# hadolint ignore=SC2046
RUN go build $(cat /deps.txt)

FROM go-deps AS server
COPY server/ ./
COPY package.json /src/package.json
# The release tag without the leading v (docs/en-US/release.md). A build that does not pass it (docker compose up --build)
# takes the "version" of the root package.json with "+src", so the update notice can still compare it with the releases.
ARG VERSION=dev
# The cache mount starts from the compiled dependencies above and then keeps the server's own
# packages between local builds.
RUN --mount=type=cache,target=/root/.cache/go-build,from=go-deps,source=/root/.cache/go-build \
    v="${VERSION}"; if [ "$v" = dev ]; then v="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' /src/package.json)+src"; fi; \
    go build -ldflags="-s -w -X github.com/paprikaoss/paprika/server/internal/server.Version=${v}" -o /out/paprika ./cmd/paprika \
 && go build -ldflags="-s -w" -o /out/healthcheck ./cmd/paprika-healthcheck \
 && mkdir -p /out/data /out/import

# ------------------------------------------------------------------ the image
FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5 AS slim
ARG VERSION=dev
ARG REVISION=unknown
ARG CREATED=unknown
LABEL org.opencontainers.image.title="Paprika" \
      org.opencontainers.image.description="Paprika design canvas and MCP server with its render sidecar (paprika-render) and the team sync sidecar." \
      org.opencontainers.image.source="https://github.com/paprikaoss/paprika" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.created="${CREATED}" \
      io.modelcontextprotocol.server.name="io.github.paprikaoss/paprika"
COPY --link --chmod=0555 --from=sync /out/paprika-sync /app/paprika-sync
COPY --link --chmod=0555 --from=render /out/paprika-render /app/paprika-render
COPY --link --chmod=0555 --from=server /out/healthcheck /app/healthcheck
COPY --link --from=web /src/apps/web/dist/client/ /app/web/
COPY --link --chmod=0555 --from=server /out/paprika /app/paprika
COPY --link --from=server --chown=65532:65532 --chmod=0700 /out/data /data
COPY --link --from=server --chown=65532:65532 --chmod=0555 /out/import /import
ENV PAPRIKA_DB=/data/paprika.db PAPRIKA_WEB_ROOT=/app/web PAPRIKA_INSTALL=docker PAPRIKA_BIND_INTERNAL=1 PAPRIKA_IMPORT_DIRS=/import
USER 65532:65532
WORKDIR /data
VOLUME ["/data"]
EXPOSE 4777
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["/app/healthcheck"]
ENTRYPOINT ["/app/paprika"]
# 0.0.0.0 inside the container only; publish on loopback (-p 127.0.0.1:4777:4777) or behind HTTPS.
# Login and encryption at rest are always on; run `docker compose exec paprika /app/paprika setup-link` for first setup.
CMD ["serve", "--host", "0.0.0.0", "--port", "4777"]

# ------------------------------------------------------------------ runtime (default): the image above
FROM slim AS runtime
