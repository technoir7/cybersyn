"""Check the Novita key works and the configured model ids exist. Prints ids, never the key."""
import os
import sys

from openai import OpenAI

WANTED = ["zai-org/glm-5.2", "moonshotai/kimi-k3.1-pro", "deepseek/deepseek-v4.1-flash"]


def main() -> int:
    key = os.environ.get("NOVITA_API_KEY")
    if not key:
        print("NOVITA_API_KEY is not set: run `source scripts/keys.sh`", file=sys.stderr)
        return 1
    client = OpenAI(base_url="https://api.novita.ai/openai", api_key=key)
    ids = sorted(m.id for m in client.models.list().data)
    for want in WANTED:
        print(("ok      " if want in ids else "MISSING ") + want)
    if "-v" in sys.argv:
        print("\n".join(ids))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
