# Load API keys from the macOS Keychain into this shell. Source it; never print the values.
#   source scripts/keys.sh
_novita="$(security find-generic-password -s novita-api -w 2>/dev/null)" || { echo "keys.sh: no 'novita-api' item in the Keychain" >&2; return 1; }
export NOVITA_API_KEY="$_novita"
# Cognee talks to Novita through its OpenAI-compatible endpoint.
export LLM_PROVIDER="custom"
export LLM_ENDPOINT="https://api.novita.ai/openai"
export LLM_API_KEY="$_novita"
unset _novita
# Snyk Agent Scan (scan_gate) needs a Snyk API token to reach its analysis server.
_snyk="$(security find-generic-password -s snyk-token -w 2>/dev/null)" || { echo "keys.sh: no 'snyk-token' item in the Keychain" >&2; return 1; }
export SNYK_TOKEN="$_snyk"
unset _snyk
