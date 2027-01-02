"""Python-assisted structural layout research engine."""
from __future__ import annotations
from dataclasses import asdict, dataclass
import hashlib
import json
import re


@dataclass(frozen=True)
class Region:
    role: str
    layout: str
    placement: str
    emphasis: str
    media_ratio: str = "none"
    density: str = "normal"


@dataclass(frozen=True)
class Archetype:
    key: str
    name: str
    description: str
    page_grid: str
    hero: Region
    flow: tuple[Region, ...]
    type_scale: str
    whitespace: str
    image_treatment: str


ARCHETYPES = (
    Archetype("editorial", "Editorial journal", "Typography-led asymmetric editorial storytelling", "12-column editorial grid",
        Region("hero", "split 7/5", "copy-left media-right", "oversized-serif", "4:5", "airy"),
        (Region("intro", "narrow text measure", "centered", "large-lead"), Region("destinations", "asymmetric 2+1 cards", "offset-left", "image-led", "3:4"), Region("story", "full-bleed image with caption", "edge-to-edge", "quiet", "16:7"), Region("testimonials", "pull-quote column", "right-rail", "oversized-quote"), Region("booking", "thin typographic band", "left-aligned", "high-contrast")),
        "expressive serif + restrained sans", "generous", "full-bleed editorial crops"),
    Archetype("immersive", "Immersive cinematic", "Full-viewport visual opening and deep scenic panels", "full-bleed cinematic canvas",
        Region("hero", "viewport overlay", "background-media with bottom-left copy", "cinematic", "16:9", "minimal"),
        (Region("intro", "horizontal statement", "centered-over-image", "display"), Region("destinations", "horizontal scenic rail", "edge-to-edge", "panoramic", "16:9", "dense"), Region("experiences", "alternating image panels", "zig-zag", "immersive", "5:4"), Region("testimonials", "dark full-width quote", "centered", "quiet"), Region("booking", "large image-backed action", "full-bleed", "bold", "16:5")),
        "high-contrast display sans", "dramatic", "large panoramic photography"),
    Archetype("asymmetric", "Asymmetric gallery", "Offset media blocks and editorial image collage", "broken 12-column grid",
        Region("hero", "overlapping 8/4 collage", "copy-bottom-left media-top-right", "layered", "4:5", "airy"),
        (Region("intro", "side-note plus paragraph", "left-rail", "compact"), Region("destinations", "masonry collage", "staggered", "image-led", "3:4", "dense"), Region("experiences", "large feature plus stacked minis", "7/5", "layered", "5:4"), Region("testimonials", "floating quote card", "overlap-media", "accent"), Region("booking", "offset action card", "right-aligned", "bold")),
        "geometric sans + compact labels", "loose", "mixed portrait and landscape collage"),
    Archetype("bento", "Modular bento", "Modular dashboard-like collection of varied content tiles", "12-column modular grid",
        Region("hero", "copy tile plus media tile", "two-column bento", "modular", "5:4"),
        (Region("intro", "wide statement tile", "span-8", "display"), Region("destinations", "variable-span bento cards", "12-column grid", "modular", "4:3", "dense"), Region("experiences", "icon and stat tiles", "3-column grid", "functional"), Region("testimonials", "wide quote tile", "span-7", "accent"), Region("booking", "compact action tile", "span-5", "high-contrast")),
        "modern sans with numeric display", "measured", "contained cards with varied ratios"),
    Archetype("magazine", "Layered magazine", "Overlapping title, image and caption layers", "magazine cover grid",
        Region("hero", "layered cover composition", "title-over-image with side index", "overlap", "3:2"),
        (Region("intro", "large drop-cap text", "two-column", "editorial"), Region("destinations", "numbered feature spread", "one-large two-small", "magazine", "3:2"), Region("experiences", "captioned story strip", "horizontal", "editorial", "16:9"), Region("testimonials", "margin-note quotes", "multi-rail", "quiet"), Region("booking", "numbered closing spread", "split", "display")),
        "editorial serif + condensed sans", "layered", "captioned photography with overlays"),
    Archetype("minimal", "Minimal whitespace", "Sparse calm content with deliberate pauses", "narrow centered column",
        Region("hero", "text-first centered", "centered with small media accent", "restrained", "1:1", "minimal"),
        (Region("intro", "single-column prose", "centered", "quiet"), Region("destinations", "simple two-column list", "left-aligned", "typographic", "5:4"), Region("experiences", "numbered rows", "single-column", "quiet"), Region("testimonials", "one centered quote", "centered", "large-type"), Region("booking", "minimal outlined action", "centered", "restrained")),
        "neutral sans with one display face", "very generous", "small intentional image moments"),
    Archetype("split", "Split-screen narrative", "Strong vertical division between copy and visual content", "fixed 50/50 split with full-width bands",
        Region("hero", "50/50 viewport split", "copy-left media-right", "bold", "3:4"),
        (Region("intro", "split statement and body", "50/50", "large-lead"), Region("destinations", "alternating split rows", "left-right alternation", "visual", "4:3"), Region("experiences", "three horizontal panels", "equal columns", "functional"), Region("testimonials", "split quote and portrait", "50/50", "editorial", "1:1"), Region("booking", "full-width contrasting band", "edge-to-edge", "bold")),
        "bold sans with oversized headings", "balanced", "large split-pane images"),
    Archetype("storefront", "Product storefront", "Commerce-oriented product and collection hierarchy", "commerce 12-column grid",
        Region("hero", "product feature with side copy", "media-left copy-right", "product-led", "5:4"),
        (Region("intro", "trust and value strip", "horizontal", "compact"), Region("destinations", "collection product grid", "4-column grid", "catalog", "1:1", "dense"), Region("experiences", "category chips and featured item", "filter-plus-feature", "functional", "4:3"), Region("testimonials", "review summary and quote", "split", "trust"), Region("booking", "conversion-focused offer panel", "centered", "high-contrast")),
        "commercial sans with clear price hierarchy", "compact", "consistent product photography"),
)


def _intent(prompt: str) -> set[str]:
    words = set(re.findall(r"[a-z0-9]+", prompt.lower()))
    terms = {
        "commerce": {"shop", "store", "product", "ecommerce", "buy", "catalog", "pricing"},
        "travel": {"travel", "destination", "journey", "trip", "adventure", "hotel", "tour"},
        "visual": {"photography", "gallery", "portfolio", "artist", "visual", "creative"},
        "editorial": {"magazine", "journal", "editorial", "story", "article"},
        "saas": {"saas", "software", "dashboard", "platform", "app", "analytics"},
        "minimal": {"minimal", "calm", "simple", "quiet", "whitespace"},
    }
    return {name for name, vocabulary in terms.items() if words & vocabulary}


def generate_layouts(prompt: str, count: int = 4, seed: str | int | None = None) -> dict:
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("A non-empty website brief is required.")
    if count < 1 or count > len(ARCHETYPES):
        raise ValueError(f"count must be between 1 and {len(ARCHETYPES)}.")
    digest = hashlib.sha256(f"{seed or ''}|{prompt.strip().lower()}".encode()).hexdigest()
    intent = _intent(prompt)
    scores = {}
    for item in ARCHETYPES:
        score = 1.0
        if "commerce" in intent:
            score += 5 if item.key == "storefront" else -1 if item.key == "minimal" else 0
        if "travel" in intent:
            score += 3 if item.key in {"immersive", "editorial", "asymmetric"} else 0
        if "visual" in intent:
            score += 3 if item.key in {"asymmetric", "magazine", "editorial"} else 0
        if "editorial" in intent:
            score += 4 if item.key in {"editorial", "magazine"} else 0
        if "saas" in intent:
            score += 4 if item.key in {"bento", "split"} else 0
        if "minimal" in intent:
            score += 4 if item.key == "minimal" else 0
        jitter = int(hashlib.sha256((digest + item.key).encode()).hexdigest()[:4], 16) / 65535
        scores[item.key] = score + jitter / 100
    ranked = sorted(ARCHETYPES, key=lambda item: (-scores[item.key], item.key))
    layouts = []
    for index, item in enumerate(ranked[:count], start=1):
        layouts.append({
            "id": f"layout-{index}-{item.key}",
            "archetype": item.key,
            "name": item.name,
            "description": item.description,
            "page_grid": item.page_grid,
            "hero": asdict(item.hero),
            "section_flow": [asdict(region) for region in item.flow],
            "design_system": {"type_scale": item.type_scale, "whitespace": item.whitespace, "image_treatment": item.image_treatment},
            "intent_signals": sorted(intent),
        })
    return {"schema_version": 1, "engine": "ASTRALORE Python Layout Research Engine", "prompt": prompt,
            "selected_count": len(layouts), "unique_archetypes": len({x["archetype"] for x in layouts}), "layouts": layouts}


def main() -> None:
    import argparse
    parser = argparse.ArgumentParser(description="Generate distinct ASTRALORE layout blueprints.")
    parser.add_argument("prompt")
    parser.add_argument("--count", type=int, default=4)
    parser.add_argument("--seed", default=None)
    parser.add_argument("--output", default="-")
    args = parser.parse_args()
    rendered = json.dumps(generate_layouts(args.prompt, args.count, args.seed), indent=2, ensure_ascii=False)
    if args.output == "-":
        print(rendered)
    else:
        with open(args.output, "w", encoding="utf-8") as handle:
            handle.write(rendered + "\n")


if __name__ == "__main__":
    main()
