# Python-assisted layout research engine

This is the development-time research and contract layer for the Describe & Build structural layout system.

The Python engine explores eight distinct composition grammars. The browser renderer
uses the same stable archetype IDs to produce independent semantic HTML/CSS templates
inside the existing Describe & Build flow. Python is not required by the deployed site.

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

## Current integration

- Describe & Build generates the eight structural options using the browser renderer.
- Each architecture has its own hero markup, section composition and responsive CSS.
- Existing project content is carried into the generated homepage; existing CSS is retained for the other generated project files.
- Four options are selected for the user to compare.
- Unit tests cover the Python blueprint contract, all eight HTML/CSS templates, escaping, and Studio integration contracts.

## Next verification stage

Automated source-level tests do not prove that layouts look good in a real browser.
The next step is screenshot-based visual regression at desktop and mobile sizes,
followed by manual comparison of all four previews with representative prompts.

The Python module is development-time only. It is not imported by the public website,
does not run as a server, and introduces no paid service, API key, cloud inference,
or user-source upload. Do not describe visual diversity as fully verified until
Chromium screenshots and a manual preview comparison pass.
