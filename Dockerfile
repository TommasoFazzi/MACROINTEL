# Stages: deps → pipeline (GitHub Actions jobs, see .github/workflows/pipeline_image.yml)
#              → app (production backend; last, so a plain `docker build` still builds it)
FROM python:3.12-slim-bookworm AS deps

# System deps for psycopg2, lxml, spaCy + weasyprint (PDF rendering)
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc g++ libpq-dev libxml2-dev libxslt-dev \
    curl ca-certificates git \
    libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz0b \
    libfontconfig1 libglib2.0-0 \
    libcairo2 libgdk-pixbuf-2.0-0 libffi-dev && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python deps (production only, no streamlit/openbb/dev tools)
# BuildKit cache mount: pip cache persists across builds → no re-download on requirements change
COPY requirements-prod.txt .
# torch first, from PyTorch's CPU-only index: the PyPI linux wheel depends on the full CUDA 13
# toolkit (cuDNN, cuBLAS, NCCL, triton… several GB) — dead weight on the GPU-less CAX31, and
# enough to fill the disk mid-build (2026-10-05 "no space left on device"). The version is read
# from requirements-prod.txt so the pin has one source; `torch==X` is then already satisfied by
# `X+cpu`. A dedicated step, not a global --extra-index-url, so no other package resolves there.
RUN --mount=type=cache,target=/root/.cache/pip \
    TORCH_VERSION=$(sed -n 's/^torch==\([^ #]*\).*/\1/p' requirements-prod.txt) && \
    test -n "$TORCH_VERSION" && \
    pip install --index-url https://download.pytorch.org/whl/cpu "torch==${TORCH_VERSION}+cpu" && \
    pip install -r requirements-prod.txt

# Pre-download spaCy model
RUN python -m spacy download xx_ent_wiki_sm

# Pre-download sentence-transformers model into image layer
RUN python -c "from sentence_transformers import SentenceTransformer; \
    SentenceTransformer('paraphrase-multilingual-MiniLM-L12-v2')"

# Pre-download cross-encoder model for report generation
RUN python -c "from sentence_transformers import CrossEncoder; \
    CrossEncoder('cross-encoder/mmarco-mMiniLMv2-L12-H384-v1')"

# Pre-trigger OpenBB auto-build as root so .build.lock is writable at runtime
RUN python -c "from openbb import obb" || true

# ---------------------------------------------------------------------------
# Daily pipeline and market fetch: dependencies, models, browser and tunnel tools.
# No application code: the job checks the repo out. Actions sets HOME=/github/home,
# so models and browser live in fixed paths instead of ~/.cache.
# ---------------------------------------------------------------------------
FROM deps AS pipeline
ENV HF_HOME=/opt/huggingface PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
RUN mv /root/.cache/huggingface /opt/huggingface && \
    apt-get update && apt-get install -y --no-install-recommends \
    openssh-client autossh postgresql-client procps iproute2 && \
    python -m patchright install --with-deps chromium && \
    rm -rf /var/lib/apt/lists/*

# ---------------------------------------------------------------------------
FROM deps AS app

# Copy application code
COPY src/ ./src/
COPY scripts/ ./scripts/
COPY config/ ./config/
COPY migrations/ ./migrations/
COPY templates/ ./templates/
COPY deploy/entrypoint.sh ./deploy/entrypoint.sh

# Non-root user
RUN useradd -m -u 1001 appuser && \
    chmod +x ./deploy/entrypoint.sh && \
    chown -R appuser:appuser /app
USER appuser

EXPOSE 8000

ENTRYPOINT ["./deploy/entrypoint.sh"]
