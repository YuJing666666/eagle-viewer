"""CSS hygiene gate enforced by `make check`.

Prevents incremental CSS bloat across the active overlay stylesheets by enforcing:
1. Per-file `!important` ratchet ceilings (may only go down, never up).
2. Unique `@media` breakpoint blocks per overlay file (no appending duplicate media queries).
3. No exact duplicate `(media, selector, property)` overrides within the same overlay file.
4. No newly introduced unreferenced class selectors in `eagle-native.css` / `studio.css`.
"""

from __future__ import annotations

from collections import Counter
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]
WEB_DIR = ROOT / "app" / "web"

# Ratchet ceilings: lower these numbers whenever further CSS cleanup lands.
IMPORTANT_BUDGETS = {
    "eagle-native.css": 1564,
    "studio.css": 594,
    "discovery.css": 19,
}
BASE_IMPORTANT_BUDGET = 36

OVERLAY_FILES = ("eagle-native.css", "studio.css", "discovery.css")
DEAD_CLASS_CHECK_FILES = ("eagle-native.css", "studio.css")


def strip_comments(text: str) -> str:
    return re.sub(r"/\*.*?\*/", "", text, flags=re.S)


def norm_ws(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip())


def split_selectors(sel_text: str) -> list[str]:
    out: list[str] = []
    cur: list[str] = []
    dp = db = 0
    for ch in sel_text:
        if ch == "(":
            dp += 1
        elif ch == ")":
            dp = max(0, dp - 1)
        elif ch == "[":
            db += 1
        elif ch == "]":
            db = max(0, db - 1)
        if ch == "," and dp == 0 and db == 0:
            s = norm_ws("".join(cur))
            if s:
                out.append(s)
            cur = []
        else:
            cur.append(ch)
    s = norm_ws("".join(cur))
    if s:
        out.append(s)
    return out


def parse_rules(text: str) -> tuple[list[str], list[tuple[str, list[str], list[str]]]]:
    """Return (media_conditions, [(media, selectors, prop_names)])."""
    clean = strip_comments(text)
    n = len(clean)
    medias: list[str] = []
    rules: list[tuple[str, list[str], list[str]]] = []

    def parse_block(pos: int, media: str) -> int:
        while pos < n:
            while pos < n and clean[pos].isspace():
                pos += 1
            if pos >= n:
                break
            if clean[pos] == "}":
                return pos + 1
            brace = clean.find("{", pos)
            semi = clean.find(";", pos)
            if semi != -1 and (brace == -1 or semi < brace):
                pos = semi + 1
                continue
            if brace == -1:
                break
            header = norm_ws(clean[pos:brace])
            if header.startswith("@media"):
                medias.append(header)
                pos = parse_block(brace + 1, header)
            elif header.startswith("@supports"):
                pos = parse_block(brace + 1, f"{media} {header}".strip())
            elif header.startswith("@"):
                depth = 1
                p = brace + 1
                while p < n and depth > 0:
                    if clean[p] == "{":
                        depth += 1
                    elif clean[p] == "}":
                        depth -= 1
                    p += 1
                pos = p
            else:
                end = clean.find("}", brace + 1)
                if end == -1:
                    break
                body = clean[brace + 1 : end]
                props: list[str] = []
                for chunk in body.split(";"):
                    chunk = chunk.strip()
                    if ":" in chunk:
                        prop = chunk.split(":", 1)[0].strip()
                        if prop:
                            props.append(prop)
                sels = split_selectors(header)
                if sels and props:
                    rules.append((media, sels, props))
                pos = end + 1
        return pos

    parse_block(0, "")
    return medias, rules


def build_reference_corpus() -> str:
    parts: list[str] = []
    for folder, pattern in ((WEB_DIR, "*.html"), (WEB_DIR, "*.js"), (ROOT / "tests", "*.py")):
        for path in sorted(folder.glob(pattern)):
            parts.append(path.read_text(encoding="utf-8", errors="ignore"))
    return "\n".join(parts)


def is_class_referenced(cls_name: str, corpus: str) -> bool:
    if cls_name in corpus:
        return True
    # Allow dynamically assembled class prefixes such as `preview-bg-${mode}` or `'preview-bg-' + mode`.
    if "-" in cls_name:
        prefix = cls_name.rsplit("-", 1)[0] + "-"
        if re.search(re.escape(prefix) + r"(?:['\"`\$\+]|[\s]*\+)", corpus):
            return True
    return False


def main() -> None:
    errors: list[str] = []

    # 1. `!important` ratchet check across overlay and base CSS files.
    base_imp = 0
    for path in sorted(WEB_DIR.glob("*.css")):
        raw = strip_comments(path.read_text(encoding="utf-8"))
        imp_count = len(re.findall(r"!\s*important\b", raw, flags=re.I))
        if path.name in IMPORTANT_BUDGETS:
            limit = IMPORTANT_BUDGETS[path.name]
            if imp_count > limit:
                errors.append(
                    f"{path.name}: !important count {imp_count} exceeds budget {limit} "
                    "(edit the original rule in place instead of adding !important)"
                )
        else:
            base_imp += imp_count
    if base_imp > BASE_IMPORTANT_BUDGET:
        errors.append(
            f"base CSS files: total !important count {base_imp} exceeds budget {BASE_IMPORTANT_BUDGET}"
        )

    # 2 & 3. Duplicate @media blocks and same-file duplicate (media, selector, property) rules.
    parsed_cache: dict[str, list[tuple[str, list[str], list[str]]]] = {}
    for fname in OVERLAY_FILES:
        text = (WEB_DIR / fname).read_text(encoding="utf-8")
        medias, rules = parse_rules(text)
        parsed_cache[fname] = rules

        dup_medias = {m: c for m, c in Counter(medias).items() if c > 1}
        for cond, count in sorted(dup_medias.items()):
            errors.append(
                f"{fname}: duplicate media block `{cond}` appears {count} times "
                "(merge into the existing @media block instead of appending a new one)"
            )

        # Flag duplicate overrides when a single-selector rule is later overridden on the same
        # property, or when the exact same selector group redefines the same property.
        seen_single: set[tuple[str, str, str]] = set()
        seen_group: set[tuple[str, tuple[str, ...], str]] = set()
        dup_decls: list[str] = []
        for media, sels, props in rules:
            group_key_sels = tuple(sorted(sels))
            for prop in props:
                gkey = (media, group_key_sels, prop)
                if gkey in seen_group:
                    scope = f"{media} -> " if media else ""
                    dup_decls.append(f"{scope}{', '.join(sels)} {{ {prop} }}")
                else:
                    seen_group.add(gkey)
                for sel in sels:
                    skey = (media, sel, prop)
                    if skey in seen_single:
                        scope = f"{media} -> " if media else ""
                        dup_decls.append(f"{scope}{sel} {{ {prop} }}")
                if len(sels) == 1:
                    seen_single.add((media, sels[0], prop))
        if dup_decls:
            sample = "; ".join(dup_decls[:5])
            extra = f" (+{len(dup_decls) - 5} more)" if len(dup_decls) > 5 else ""
            errors.append(
                f"{fname}: {len(dup_decls)} same-file duplicate property override(s): {sample}{extra} "
                "(update the existing rule in place instead of appending an override)"
            )

    # 4. Dead class check on refactored overlay stylesheets.
    corpus = build_reference_corpus()
    for fname in DEAD_CLASS_CHECK_FILES:
        classes: set[str] = set()
        for _, sels, _ in parsed_cache[fname]:
            for sel in sels:
                classes.update(re.findall(r"\.([A-Za-z_-][A-Za-z0-9_-]*)", sel))
        dead = sorted(c for c in classes if not is_class_referenced(c, corpus))
        if dead:
            errors.append(
                f"{fname}: {len(dead)} unreferenced class selector(s): {', '.join(dead[:10])}"
            )

    if errors:
        raise SystemExit("CSS hygiene check failed:\n- " + "\n- ".join(errors))

    print(
        "CSS hygiene check ok: "
        + ", ".join(
            f"{name}<=({IMPORTANT_BUDGETS[name]} !important)" for name in OVERLAY_FILES
        )
    )


if __name__ == "__main__":
    main()
