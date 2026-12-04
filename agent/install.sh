#!/bin/bash
# ==============================================================================
# ALLCLEAR AGENT INSTALLER (Idempotent bash script)
# ==============================================================================
# Setup steps:
# 1. Parse command line flags (--url, --token, --server-id, etc.)
# 2. Verify dependencies (python3, openssl, systemd)
# 3. Create low-privilege 'allclear-agent' user and 'allclear' group
# 4. Copy agent script to /usr/local/bin/allclear-agent.py
# 5. Write configuration to /etc/allclear-agent.conf (chmod 600)
# 6. Install and enable systemd service unit
# ==============================================================================

set -e

# Ensure script is run as root
if [ "$EUID" -ne 0 ]; then
    echo -e "[\e[31mAllClear-Error\e[0m] This installer must be run as root. Please run with sudo." >&2
    exit 1
fi

# Defaults
CHECK_INTERVAL=30
CA_BUNDLE=""
PROCESSES_LIST="[]"

# Helper to log messages
log() {
    echo -e "[\e[32mAllClear-Setup\e[0m] $1"
}

log_err() {
    echo -e "[\e[31mAllClear-Error\e[0m] $1" >&2
}

# Parse options
while [[ "$#" -gt 0 ]]; do
    case $1 in
        --url) API_URL="$2"; shift ;;
        --token) TOKEN="$2"; shift ;;
        --server-id) SERVER_ID="$2"; shift ;;
        --interval) CHECK_INTERVAL="$2"; shift ;;
        --ca-bundle) CA_BUNDLE="$2"; shift ;;
        --processes)
            # Convert comma-separated string to JSON array
            IFS=',' read -r -a array <<< "$2"
            PROCESSES_LIST=$(printf '%s\n' "${array[@]}" | jq -R . | jq -s -c .) || {
                # Fallback if jq is not installed
                PROCESSES_LIST="["
                first=true
                for p in "${array[@]}"; do
                    if [ "$first" = true ]; then
                        PROCESSES_LIST="$PROCESSES_LIST\"$p\""
                        first=false
                    else
                        PROCESSES_LIST="$PROCESSES_LIST,\"$p\""
                    fi
                done
                PROCESSES_LIST="$PROCESSES_LIST]"
            }
            shift ;;
        -h|--help)
            echo "Usage: $0 --url <API_URL> --token <TOKEN> --server-id <SERVER_ID> [options]"
            echo ""
            echo "Options:"
            echo "  --interval <seconds>  Metric report interval (default: 30)"
            echo "  --ca-bundle <path>    Local CA bundle file path to verify TLS (for self-signed certs)"
            echo "  --processes <p1,p2>   Comma-separated list of services to monitor uptime"
            exit 0
            ;;
        *) log_err "Unknown parameter: $1"; exit 1 ;;
    esac
    shift
done

# Basic Validation
if [ -z "$API_URL" ] || [ -z "$TOKEN" ] || [ -z "$SERVER_ID" ]; then
    # If parameters not provided, try to read from existing config if available
    if [ -f "/etc/allclear-agent.conf" ] || [ -f "/etc/cloudmon-agent.conf" ]; then
        log "Configuration arguments omitted. Attempting to use existing configuration..."
    else
        log_err "Missing required parameters: --url, --token, and --server-id are mandatory."
        exit 1
    fi
fi

# Ensure python3 is installed
if ! command -v python3 &> /dev/null; then
    log_err "Python 3 is required but not found. Please install python3."
    exit 1
fi

# Ensure systemd is available
if ! command -v systemctl &> /dev/null; then
    log_err "systemd is required to install the agent service."
    exit 1
fi

# 1. Create system group 'allclear'
if ! getent group allclear > /dev/null; then
    log "Creating system group 'allclear'..."
    groupadd -r allclear
else
    log "System group 'allclear' already exists."
fi

# 2. Create system user 'allclear-agent' (low privilege, no shell)
if ! getent passwd allclear-agent > /dev/null; then
    log "Creating system user 'allclear-agent'..."
    useradd -r -s /bin/false -g allclear -c "AllClear Agent User" allclear-agent
else
    log "System user 'allclear-agent' already exists."
fi

# 3. Copy/Deploy the Python Agent script to /usr/local/bin
log "Deploying agent script to /usr/local/bin/allclear-agent.py..."
# If running locally from git monorepo, copy the local file. Otherwise download.
SCRIPT_SOURCE="$(dirname "$0")/agent.py"
if [ -f "$SCRIPT_SOURCE" ]; then
    cp "$SCRIPT_SOURCE" /usr/local/bin/allclear-agent.py
else
    # In production, the portal will host the raw python agent file to curl down
    log_err "Local agent.py not found at $SCRIPT_SOURCE. Please ensure script runs inside the agent/ directory."
    exit 1
fi

chmod 750 /usr/local/bin/allclear-agent.py
chown allclear-agent:allclear /usr/local/bin/allclear-agent.py

# 4. Generate /etc/allclear-agent.conf securely
log "Writing configuration to /etc/allclear-agent.conf..."
# If parameters were not passed, we load existing values
if [ -n "$API_URL" ]; then
    # Generate JSON config
    cat <<EOF > /etc/allclear-agent.conf
{
  "api_url": "$API_URL",
  "token": "$TOKEN",
  "server_id": "$SERVER_ID",
  "check_interval": $CHECK_INTERVAL,
  "ca_bundle": "$CA_BUNDLE",
  "processes": $PROCESSES_LIST
}
EOF
fi

chmod 600 /etc/allclear-agent.conf
chown allclear-agent:allclear /etc/allclear-agent.conf

# 5. Create systemd service unit file
log "Creating systemd service file..."
cat <<EOF > /etc/systemd/system/allclear-agent.service
[Unit]
Description=AllClear Multi-Cloud Observability Agent
After=network.target
Documentation=https://github.com/MelvinjoseC/AllClear-double-meaning-all-clouds-the-all-clear-status-signal-

[Service]
Type=simple
User=allclear-agent
Group=allclear
ExecStart=/usr/bin/python3 /usr/local/bin/allclear-agent.py
Restart=on-failure
RestartSec=15s
# Minimal privilege environment overrides
PrivateTmp=true
ProtectSystem=strict
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF

# 6. Load, enable and start service unit
log "Activating systemd service..."
systemctl daemon-reload
systemctl enable allclear-agent.service
systemctl restart allclear-agent.service

log "\e[32mInstallation completed successfully!\e[0m"
log "The agent is running and will report metrics every ${CHECK_INTERVAL}s."
log "Status check: systemctl status allclear-agent"
