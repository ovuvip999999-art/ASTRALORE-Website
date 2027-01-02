import unittest
from layout_engine import generate_layouts


class LayoutEngineTests(unittest.TestCase):
    def test_returns_four_distinct_structural_archetypes(self):
        result = generate_layouts("Premium travel website with cinematic destinations and booking", seed="visual-proof")
        self.assertEqual(result["selected_count"], 4)
        self.assertEqual(result["unique_archetypes"], 4)

    def test_all_eight_have_different_hero_and_grid_grammar(self):
        result = generate_layouts("Create a portfolio website", count=8, seed="all")
        layouts = result["layouts"]
        self.assertEqual(len({x["hero"]["layout"] for x in layouts}), 8)
        self.assertEqual(len({x["page_grid"] for x in layouts}), 8)
        self.assertEqual(len({x["design_system"]["image_treatment"] for x in layouts}), 8)

    def test_commerce_prioritizes_storefront(self):
        result = generate_layouts("Build an ecommerce product store with catalog and pricing", seed="commerce")
        self.assertEqual(result["layouts"][0]["archetype"], "storefront")

    def test_saas_prioritizes_bento_or_split(self):
        result = generate_layouts("Build a SaaS analytics dashboard platform", seed="saas")
        self.assertIn(result["layouts"][0]["archetype"], {"bento", "split"})

    def test_seed_is_reproducible_and_affects_ties(self):
        prompt = "Build a generic website"
        self.assertEqual(generate_layouts(prompt, seed="same"), generate_layouts(prompt, seed="same"))
        self.assertNotEqual(generate_layouts(prompt, seed="one"), generate_layouts(prompt, seed="two"))

    def test_rejects_invalid_inputs(self):
        with self.assertRaises(ValueError):
            generate_layouts(" ")
        with self.assertRaises(ValueError):
            generate_layouts("A site", count=9)

    def test_each_layout_has_real_section_regions(self):
        for layout in generate_layouts("A travel discovery site")["layouts"]:
            self.assertEqual(len(layout["section_flow"]), 5)
            self.assertTrue(layout["hero"]["layout"])
            self.assertTrue(layout["page_grid"])


if __name__ == "__main__":
    unittest.main()
