"""Mechanical knowledge and dependency checks, not a semantic architecture audit."""
from pathlib import Path
import json
import re
import sys
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
SKILLS = {"o2mes-architecture", "mes-domain", "model-driven-engineering",
          "o2mes-product-design", "o2mes-verification"}


def check(root=ROOT):
    errors, warnings = [], []
    documents = [root / "AGENTS.md", root / "PROJECT-STATUS.md"]
    documents += sorted((root / "docs/decisions").rglob("*.md"))
    documents += sorted((root / ".pi/skills").rglob("SKILL.md"))
    names = []
    for path in documents:
        text = path.read_text()
        if path.name == "SKILL.md":
            match = re.match(r"^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---", text)
            if not match or match[1] != path.parent.name or len(match[2]) > 1024:
                errors.append(f"invalid skill metadata: {path.relative_to(root)}")
            else:
                names.append(match[1])
                if f".pi/skills/{match[1]}/SKILL.md" not in (root / "AGENTS.md").read_text():
                    errors.append(f"skill missing from AGENTS.md: {match[1]}")
        # Only local Markdown paths; anchors and remote pages need separate checks.
        without_code = re.sub(r"```.*?```", "", text, flags=re.S)
        for link in re.findall(r"\[[^\]]*\]\(([^)]+)\)", without_code):
            value = unquote(link.strip("<>").split("#", 1)[0])
            if not value or re.match(r"[a-zA-Z][a-zA-Z0-9+.-]*:", value):
                continue
            target = (path.parent / value).resolve()
            if not target.is_relative_to(root.resolve()) or not target.exists():
                errors.append(f"broken or external local link: {path.relative_to(root)} -> {value}")
    if set(names) != SKILLS or len(names) != len(SKILLS):
        errors.append("project must expose exactly the five indexed, uniquely named skills")
    index = (root / "docs/decisions/README.md").read_text()
    sections, heading = {}, ""
    for line in index.splitlines():
        if line.startswith("## "):
            heading = line[3:]
        sections.setdefault(heading, []).append(line)
    for path in (root / "docs/decisions").glob("*/*DR-*.md"):
        if path.name not in index:
            errors.append(f"decision absent from index: {path.name}")
        status = re.search(r"^状态[：:]\s*(生效|提议|已替代|未采纳)", path.read_text(), re.M)
        if not status:
            errors.append(f"decision has no recognized status: {path.name}")
        else:
            matching = "\n".join("\n".join(lines) for title, lines in sections.items() if status[1] in title)
            if path.name not in matching:
                errors.append(f"decision status differs from index section: {path.name} ({status[1]})")
    # Production code must not import test/example fixtures. Literal IDs are only hints.
    for path in (root / "web").glob("*.js"):
        text = path.read_text()
        if re.search(r"(?:from\s*|import\s*\(?|require\s*\()\s*['\"][^'\"]*(?:examples|tests)/", text):
            errors.append(f"production imports fixture: {path.relative_to(root)}")
        if re.search(r"(?:===|==)\s*['\"](?:lydia|precision|smt)['\"]", text, re.I):
            warnings.append(f"review sample-name branch: {path.relative_to(root)}")
    return {"passed": not errors, "errors": errors, "warnings": warnings,
            "skills": sorted(names), "documents": len(documents),
            "limits": "local links and explicit imports only; no authorization or business-semantics proof"}


if __name__ == "__main__":
    result = check()
    print(json.dumps(result, ensure_ascii=False, indent=2))
    sys.exit(0 if result["passed"] else 1)
