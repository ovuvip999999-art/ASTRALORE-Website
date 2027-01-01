# Python-assisted layout research and premium composition engine

The Python module is a development-time research and validation tool. It explores eight composition archetypes and emits a stable JSON blueprint contract. It is not a deployed server and is not required by the public site.

## Runtime generation

The production-facing static generator remains browser-compatible JavaScript and preserves its original premium design system:
- Category-aware page structures and original homepage content.
- Local SVG artwork, motion, navigation, footer, and generated app script.
- Eight semantic composition recipes: editorial, asymmetric, bento, sidebar, immersive, magazine, dashboard, and stacked.
- Each recipe applies to semantic page regions (hero, offerings, proof, process, conversion), not just colors or cosmetic labels.
- Dedicated responsive overrides collapse complex layouts safely on mobile.
- All recipes preserve the existing typography, color tokens, artwork and reduced-motion behavior.

Describe & Build generates eight variants and selects four for comparison. The native generator owns the final HTML/CSS output; Python does not replace the homepage or run in the browser.

## Run research and contract tests

Requires Python 3.10+ and no third-party packages.

    python tools/layout_engine/layout_engine.py "Premium travel website with cinematic destinations and booking" --seed ci
    python -m unittest discover -s tools/layout_engine -p "test_*.py" -v
    node --test tests/website-studio-generator.test.mjs
    node --test tests/website-studio-diversity.test.mjs

## Verification requirements

Source-level tests confirm the eight semantic recipes exist across multiple categories and that the premium runtime features remain in generated projects. They do not prove visual quality by themselves. The feature must still pass real Chromium desktop/mobile screenshot comparisons and manual preview review before it can be marked complete.

No paid APIs, compulsory BYOK, cloud inference, or production deployment are introduced by this engine.
