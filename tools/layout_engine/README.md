# Python-assisted layout research engine

This is the first isolated stage of the Describe & Build generator rebuild.

The previous generator varied a shared page skeleton and then tried to score
the results. This engine starts with independent composition grammars. Each
archetype defines a different page grid, hero geometry, section flow, media
placement, typography scale, whitespace policy and image treatment.

## Run locally

Requires Python 3.10+ and no third-party packages.

    python tools/layout_engine/layout_engine.py "Premium travel website with cinematic destinations and booking"
    python -m unittest discover -s tools/layout_engine -p "test_*.py" -v

## Current archetypes

- Editorial journal
- Immersive cinematic
- Asymmetric gallery
- Modular bento
- Layered magazine
- Minimal whitespace
- Split-screen narrative
- Product storefront

## Contract and next integration stage

The CLI emits JSON with schema_version 1. The next stage is to write a
browser-side renderer that maps each blueprint to genuinely different semantic
HTML and CSS templates, then generate fixture pages and run Chromium screenshot
checks at desktop and mobile widths.

This Python module is development-time only. It is not imported by the public
website, does not run as a server, and introduces no paid service, API key,
cloud inference, or user-source upload. Do not claim production integration
until the browser renderer consumes this contract and screenshot checks pass.
