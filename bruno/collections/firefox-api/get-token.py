#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["PyFxA>=0.9.0"]
# ///
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""Mint an FxA token for the Firefox API, save it in .env here.

Usage: uv run get-token.py --env stage --persona some
       uv run get-token.py --env prod --me
       pbpaste | uv run get-token.py --env stage --persona some --paste
See bruno/README.md.
"""

import argparse
import getpass
import json
import os
import subprocess
import sys
from pathlib import Path

from fxa.errors import ClientError, OutOfProtocolError
from fxa.tools.bearer import get_bearer_token

SCOPE = "https://identity.mozilla.com/apps/monitor"
# Firefox Desktop's public client id, all envs.
CLIENT_ID = "5882386c6d801776"
VAULT = "Firefox Monitor Personas"
README = "bruno/README.md#fallback-copy-a-token-from-firefox"
ENV_FILE = Path(__file__).parent / ".env"
PERSONAS_FILE = (
    Path(__file__).resolve().parents[3]
    / "src/app/functions/server/synthetic/personas.json"
)

FXA = {
    "stage": (
        "https://api-accounts.stage.mozaws.net/v1",
        "https://oauth.stage.mozaws.net/v1",
    ),
    "prod": (
        "https://api.accounts.firefox.com/v1",
        "https://oauth.accounts.firefox.com/v1",
    ),
}
# Monitor env to FxA env.
FXA_ENV = {"local": "stage", "dev": "stage", "stage": "stage", "prod": "prod"}


def personas_on(env: str) -> list[str]:
    """Personas on this Monitor env."""
    # local signs in with stage accounts
    env = "stage" if env == "local" else env
    # canary is our monitoring inbox
    return [
        p["slug"]
        for p in json.loads(PERSONAS_FILE.read_text())
        if env in p["envs"] and p["slug"] != "canary"
    ]


def op_fields(title: str, *field_ids: str, vault: str | None) -> list[str] | None:
    """Read 1Password fields by item title."""
    cmd = ["op", "item", "get", title, "--reveal", "--format", "json"]
    if vault:
        cmd += ["--vault", vault]
    out = subprocess.run(cmd, capture_output=True, text=True)
    if out.returncode != 0:
        print(out.stderr.strip(), file=sys.stderr)
        return None
    fields = {f["id"]: f.get("value", "") for f in json.loads(out.stdout)["fields"]}
    return [fields[i] for i in field_ids]


def persona_creds(persona: str, fxa_env: str) -> tuple[str, str]:
    title = f"Monitor persona {persona} (FxA {fxa_env})"
    creds = op_fields(title, "username", "password", vault=VAULT)
    if creds is None:
        sys.exit(f"Could not read {title!r} from 1Password vault {VAULT!r}.")
    return creds[0], creds[1]


def env_file_value(key: str) -> str | None:
    if not ENV_FILE.exists():
        return None
    for line in ENV_FILE.read_text().splitlines():
        if line.startswith(f"{key}="):
            return line.split("=", 1)[1].strip().strip('"') or None
    return None


def my_creds(fxa_env: str) -> tuple[str, str]:
    """Env vars, then your 1Password item, then a prompt."""
    if os.environ.get("FXA_EMAIL") and os.environ.get("FXA_PASSWORD"):
        return os.environ["FXA_EMAIL"], os.environ["FXA_PASSWORD"]
    key = f"FXA_ME_OP_ITEM_{fxa_env.upper()}"
    item = os.environ.get(key) or env_file_value(key)
    if item:
        creds = op_fields(item, "username", "password", vault=None)
        if creds is None:
            sys.exit(f"Could not read 1Password item {item!r} from {key}.")
        return creds[0], creds[1]
    if not sys.stdin.isatty():
        sys.exit(f"Set {key} in the collection's .env to your FxA 1Password item.")
    return input("FxA email: "), getpass.getpass("FxA password: ")


def load_waf_token(fxa_env: str) -> None:
    """PyFxA reads CI_WAF_TOKEN."""
    if os.environ.get("CI_WAF_TOKEN"):
        return
    token = op_fields(f"FxA CI WAF token (FxA {fxa_env})", "credential", vault=VAULT)
    if token:
        os.environ["CI_WAF_TOKEN"] = token[0]
    else:
        print("No WAF token found, FxA may block this login.", file=sys.stderr)


def mint_token(email: str, password: str, fxa_env: str) -> str:
    load_waf_token(fxa_env)
    account_url, oauth_url = FXA[fxa_env]
    try:
        return get_bearer_token(
            email,
            password,
            scopes=[SCOPE],
            client_id=CLIENT_ID,
            account_server_url=account_url,
            oauth_server_url=oauth_url,
            unblock_code=os.environ.get("FXA_UNBLOCK_CODE") or None,
        )
    except OutOfProtocolError as e:
        # WAF blocks arrive as empty 406s.
        sys.exit(f"FxA blocked the login ({e}). Use the fallback: {README}")
    except ClientError as e:
        hint = ""
        if e.errno == 125:
            hint = " Rerun with FXA_UNBLOCK_CODE=<code from the emailed code>."
        sys.exit(f"FxA rejected the login: {e} (errno {e.errno}).{hint}")


def save_token(key: str, token: str) -> None:
    """Set one key in .env, keep the rest."""
    lines = ENV_FILE.read_text().splitlines() if ENV_FILE.exists() else []
    lines = [line for line in lines if not line.startswith(f"{key}=")]
    lines.append(f"{key}={token}")
    fd = os.open(ENV_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write("\n".join(lines) + "\n")
    # O_CREAT mode skips existing files
    os.chmod(ENV_FILE, 0o600)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--env", required=True, choices=FXA_ENV)
    who = parser.add_mutually_exclusive_group(required=True)
    who.add_argument("--persona", help="persona name, e.g. some")
    who.add_argument(
        "--list", action="store_true", help="list this env's personas, then exit"
    )
    who.add_argument(
        "--me", action="store_true", help="your account, see FXA_ME_OP_ITEM_*"
    )
    parser.add_argument(
        "--paste", action="store_true", help="read a token from stdin, skip login"
    )
    parser.add_argument("--print", action="store_true", help="also print the token")
    args = parser.parse_args()

    fxa_env = FXA_ENV[args.env]
    if args.list:
        print("\n".join(personas_on(args.env)))
        return
    if args.persona and args.persona not in personas_on(args.env):
        sys.exit(
            f"No {args.persona!r} persona on {args.env}. "
            f"Choose from: {', '.join(personas_on(args.env))}."
        )
    who_key = "ME" if args.me else args.persona.upper().replace("-", "_")
    key = f"FXA_TOKEN_{fxa_env.upper()}_{who_key}"

    if args.paste:
        token = sys.stdin.read().strip().strip('"')
        if not token:
            sys.exit("No token on stdin.")
    else:
        email, password = my_creds(fxa_env) if args.me else persona_creds(args.persona, fxa_env)
        token = mint_token(email, password, fxa_env)

    save_token(key, token)
    print(f"Wrote {key} to {ENV_FILE}.", file=sys.stderr)
    if args.print:
        print(token)


if __name__ == "__main__":
    main()
