# AI-5: the n8n the server runs (Plan Eksekusi section 4, "n8n"), built by CI as
# ghcr.io/m0gsy/hydromart-ai:<commit>-n8n and pinned by digest in hydromart-digital's
# infra/aiweb/, like the app. Community edition, one version, pinned by digest: a new n8n is a PR
# here that changes this line (heavy security fixes within 7 days, after a full backup).
#
# The image carries the locked configuration and what git holds: the workflows, the list of
# credentials they may use (never a value) and the scripts that load them (n8n/bin). The server
# adds only its database, N8N_ENCRYPTION_KEY and, for the one-shot setup run, the secrets.
FROM n8nio/n8n:2.50.15@sha256:818ae55aa208b147d2314c5f3c573d3232b110f8f76528a50ba6305c64b8cb3c

# Locked configuration, read by n8n 2.50 at start (names and defaults read from its own
# @n8n/config). Every lock below is held by scripts/check-n8n-workflows.mjs (REQUIRED_ENV and the
# NODES_INCLUDE allowlist), so loosening one fails CI.
#  - Only the nodes a workflow uses are loaded: NODES_INCLUDE is an allowlist, so the Code,
#    command, SSH and file nodes do not exist in this n8n at all, and a workflow naming another
#    node does not import. The lint holds every workflow to the same list.
#  - No public REST API, no community packages, no Python, no access to the environment or to
#    n8n's own files from a workflow.
#  - Nothing phones home: no telemetry, version checks, banners, templates, AI features,
#    license renewal.
#  - Requests from a workflow may not reach private addresses, the box's own included, except
#    the AI web by its name (and every credential is held to its own host as well).
#  - A run that succeeded is not kept: n8n writes it while it works, then soft-deletes it, and
#    the hard delete runs every minute (the default is 15). A run that FAILED is kept about 72
#    hours, to be read in the editor (Plan; owner decision 24 Nov 2026): n8n soft-deletes runs
#    older than that on its hourly sweep and hard-deletes them an hour later, so one is gone
#    within about 74. Such a run holds the webhook's headers (the shared token), the machine
#    token a node received (15 minutes valid) and the event's city and province: they sit in
#    n8n's database, and in a nightly dump taken meanwhile, that long. CI checks both rules.
ENV NODES_INCLUDE='["n8n-nodes-base.webhook","n8n-nodes-base.httpRequest","n8n-nodes-base.scheduleTrigger","n8n-nodes-base.errorTrigger","n8n-nodes-base.if","n8n-nodes-base.stopAndError"]' \
    N8N_PUBLIC_API_DISABLED=true \
    N8N_PUBLIC_API_SWAGGERUI_DISABLED=true \
    N8N_COMMUNITY_PACKAGES_ENABLED=false \
    N8N_VERIFIED_PACKAGES_ENABLED=false \
    N8N_UNVERIFIED_PACKAGES_ENABLED=false \
    N8N_COMMUNITY_PACKAGES_PREVENT_LOADING=true \
    N8N_PYTHON_ENABLED=false \
    N8N_BLOCK_ENV_ACCESS_IN_NODE=true \
    N8N_BLOCK_FILE_ACCESS_TO_N8N_FILES=true \
    N8N_DIAGNOSTICS_ENABLED=false \
    N8N_VERSION_NOTIFICATIONS_ENABLED=false \
    N8N_VERSION_NOTIFICATIONS_WHATS_NEW_ENABLED=false \
    N8N_DYNAMIC_BANNERS_ENABLED=false \
    N8N_TEMPLATES_ENABLED=false \
    N8N_PERSONALIZATION_ENABLED=false \
    N8N_HIRING_BANNER_ENABLED=false \
    N8N_AI_ENABLED=false \
    N8N_INSTANCE_AI_ENABLED=false \
    N8N_MCP_ACCESS_ENABLED=false \
    N8N_LICENSE_AUTO_RENEW_ENABLED=false \
    N8N_SSRF_PROTECTION_ENABLED=true \
    N8N_SSRF_ALLOWED_HOSTNAMES=aiweb \
    EXECUTIONS_DATA_SAVE_ON_SUCCESS=none \
    EXECUTIONS_DATA_SAVE_ON_ERROR=all \
    EXECUTIONS_DATA_SAVE_ON_PROGRESS=false \
    EXECUTIONS_DATA_SAVE_MANUAL_EXECUTIONS=false \
    EXECUTIONS_DATA_PRUNE=true \
    EXECUTIONS_DATA_MAX_AGE=72 \
    EXECUTIONS_DATA_PRUNE_HARD_DELETE_INTERVAL=1 \
    EXECUTIONS_TIMEOUT=60 \
    EXECUTIONS_TIMEOUT_MAX=300 \
    N8N_PROXY_HOPS=0 \
    N8N_LOG_LEVEL=info \
    N8N_LOG_OUTPUT=console \
    GENERIC_TIMEZONE=Asia/Jakarta \
    TZ=Asia/Jakarta

COPY --chown=root:root n8n/credentials.json /opt/hydromart/credentials.json
COPY --chown=root:root n8n/workflows/ /opt/hydromart/workflows/
COPY --chown=root:root n8n/bin/ /opt/hydromart/bin/
